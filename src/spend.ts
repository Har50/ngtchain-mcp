import { randomBytes } from "node:crypto";
import { mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ngtHome } from "./activity.js";

/**
 * What each wallet spent in the last 24 hours, kept on disk so a restart does not give the budget back.
 * One empty file per amount, with the facts in its name: every app on the machine can add its own at the same
 * time without a lock, and an app that is killed leaves its amount counted.
 */
export type Spent = { NGT: bigint; USDC: bigint };

export const DAY_MS = 24 * 60 * 60_000;
const RECORD = /^(\d{13})-(NGT|USDC)-(\d{1,78})-[0-9a-f]{16}$/;

const folderOf = (wallet: string) => join(ngtHome(), "spend", wallet.toLowerCase());

/** Saves one amount in base units and returns its file. Throws when it cannot be saved. */
export function addSpend(wallet: string, asset: keyof Spent, amount: bigint, now = Date.now()): string {
  const folder = folderOf(wallet);
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  const file = join(folder, `${now}-${asset}-${amount}-${randomBytes(8).toString("hex")}`);
  writeFileSync(file, "", { flag: "wx", mode: 0o600 });
  return file;
}

/** Takes back an amount that was not spent. If that fails it stays counted, which is the safe side. */
export function removeSpend(file: string): void {
  try {
    rmSync(file, { force: true });
  } catch {
    // Leaves the budget after 24 hours.
  }
}

/** Throws when the record cannot be read, so an unreadable record never looks like an unspent budget. */
export function spentLastDay(wallet: string, now = Date.now()): Spent {
  const folder = folderOf(wallet);
  const spent: Spent = { NGT: 0n, USDC: 0n };
  let names: string[];
  try {
    names = readdirSync(folder);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return spent;
    throw err;
  }
  for (const name of names) {
    const record = RECORD.exec(name);
    if (!record) continue;
    const age = now - Number(record[1]);
    if (age < DAY_MS) spent[record[2] as keyof Spent] += BigInt(record[3]);
    else if (age > 2 * DAY_MS) removeSpend(join(folder, name));
  }
  return spent;
}

/**
 * Holds both caps before a payment and returns their files, or null when the wallet's total would pass a budget.
 * Saved first and added up after, so when two apps reserve at once, at least one of them sees the other.
 * Throws when the holds cannot be saved.
 */
export function reserve(wallet: string, caps: Spent, budgets: Spent): string[] | null {
  const held: string[] = [];
  let fits = false;
  try {
    const assets = (["NGT", "USDC"] as const).filter((asset) => caps[asset] > 0n);
    for (const asset of assets) held.push(addSpend(wallet, asset, caps[asset]));
    const total = spentLastDay(wallet);
    fits = assets.every((asset) => total[asset] <= budgets[asset]);
  } finally {
    if (!fits) held.forEach(removeSpend);
  }
  return fits ? held : null;
}
