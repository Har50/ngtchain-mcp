import { AsyncLocalStorage } from "node:async_hooks";
import { randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { formatUnits, parseUnits } from "viem";
import { type ActivityEntry, type Outcome, ngtHome, readActivity } from "./activity.js";

/**
 * What a paid call is doing right now, for the pop-up. One small file per call, so apps never write to the same one.
 * "paying" starts when the wallet signs: the seller has asked for payment and the price is within the caps.
 */
export interface LiveCall {
  id: string;
  app: string;
  tool: string;
  host?: string;
  step: "contacting" | "paying" | "done";
  /** Set once a payment was signed. */
  signed?: boolean;
  outcome?: Outcome;
  /** The price or the budget was over the user's limit. */
  overLimit?: boolean;
  startedAt: number;
  updatedAt: number;
}

/** A call with no news for this long belongs to an app that was closed. */
const STALE_MS = 3 * 60_000;
/** How long a finished call can still bring up the pop-up. */
const SHOW_DONE_MS = 15_000;
const STEPS = new Set(["contacting", "paying", "done"]);

export const liveFolder = () => join(ngtHome(), "live");

/** Never throws: showing a call must not break or block it. */
function save(call: LiveCall): void {
  try {
    mkdirSync(liveFolder(), { recursive: true, mode: 0o700 });
    writeFileSync(join(liveFolder(), `${call.id}.json`), JSON.stringify(call), { mode: 0o600 });
  } catch {
    // The pop-up misses this step.
  }
}

function removeOld(now: number): void {
  try {
    for (const name of readdirSync(liveFolder())) {
      const at = /^(\d{13})-[0-9a-f]{16}\.json$/.exec(name);
      if (at && now - Number(at[1]) > 2 * STALE_MS) rmSync(join(liveFolder(), name), { force: true });
    }
  } catch {
    // Tried again on the next call.
  }
}

const current = new AsyncLocalStorage<LiveCall>();

function update(change: Partial<LiveCall>): void {
  const call = current.getStore();
  if (!call) return;
  Object.assign(call, change, { updatedAt: Date.now() });
  save(call);
}

/** Runs one tool call as a live call; `livePaying` and `liveDone` inside it update its record. */
export async function runLive<R>(about: Pick<LiveCall, "app" | "tool" | "host">, run: () => Promise<R>): Promise<R> {
  const now = Date.now();
  const call: LiveCall = { id: `${now}-${randomBytes(8).toString("hex")}`, ...about, step: "contacting", startedAt: now, updatedAt: now };
  removeOld(now);
  save(call);
  return current.run(call, async () => {
    try {
      return await run();
    } finally {
      if (call.step !== "done") update({ step: "done", outcome: call.signed ? "unsure" : "failed" });
    }
  });
}

export const livePaying = () => update({ step: "paying", signed: true });

export const liveDone = (outcome: Outcome, reason = "") =>
  update({ step: "done", outcome, ...(outcome === "refused" && /cap\b|budget used up/.test(reason) ? { overLimit: true } : {}) });

/** Newest first, without calls whose app was closed. */
export function readLive(now = Date.now()): LiveCall[] {
  let names: string[];
  try {
    names = readdirSync(liveFolder());
  } catch {
    return [];
  }
  const calls: LiveCall[] = [];
  for (const name of names) {
    if (!name.endsWith(".json")) continue;
    try {
      const call = JSON.parse(readFileSync(join(liveFolder(), name), "utf8")) as LiveCall;
      if (typeof call?.id === "string" && STEPS.has(call.step) && now - call.updatedAt < STALE_MS) calls.push(call);
    } catch {
      // Half written, or not ours.
    }
  }
  return calls.sort((a, b) => b.startedAt - a.startedAt);
}

/** Running and just-finished calls. Servers without live records only log results, so those are shown from the log. */
export function callsToShow(now = Date.now()): LiveCall[] {
  const recent = readLive(now).filter((call) => call.step !== "done" || now - call.updatedAt < SHOW_DONE_MS);
  if (recent.length > 0) return recent;
  const [last] = readActivity(1);
  const at = last ? new Date(last.time).getTime() : Number.NaN;
  if (!(Math.abs(now - at) < SHOW_DONE_MS)) return [];
  const { app, tool, host, outcome } = last;
  // The same call may have just dropped out of the live records; do not show it twice.
  if (readLive(now).some((call) => call.tool === tool && Math.abs(call.updatedAt - at) < 2000)) return [];
  const signed = outcome === "paid" || outcome === "unsure";
  return [{ id: `log-${last.time}`, app, tool, host, step: "done", outcome, ...(signed ? { signed } : {}), startedAt: at, updatedAt: at }];
}

export interface PerformanceBucket {
  start: string;
  calls: number;
  /** Percent of calls that got their data; null without any. Refused and paused calls are the limits working, so they are left out. */
  worked: number | null;
  ngt: string;
  usdc: string;
}

export interface Performance {
  day: PerformanceBucket[];
  week: PerformanceBucket[];
  month: PerformanceBucket[];
}

/** Calls per local hour (24) and per local day (7 and 30), oldest first; the last one is still running. */
export function performanceOf(entries: ActivityEntry[], now = new Date()): Performance {
  const bucketsFrom = (starts: Date[]): PerformanceBucket[] =>
    starts.map((start, i) => {
      const end = starts[i + 1]?.getTime() ?? now.getTime() + 1;
      const inside = entries.filter((e) => {
        const at = new Date(e.time).getTime();
        return at >= start.getTime() && at < end;
      });
      const count = (...outcomes: Outcome[]) => inside.filter((e) => outcomes.includes(e.outcome)).length;
      const worked = count("paid", "free");
      const tried = worked + count("failed", "unsure");
      const spent = (asset: "NGT" | "USDC", decimals: number) => {
        let total = 0n;
        for (const e of inside) {
          if (e.outcome !== "paid" || !e.amount || (e.asset ?? "NGT") !== asset) continue;
          try {
            total += parseUnits(e.amount, decimals);
          } catch {
            // A hand-edited amount is left out.
          }
        }
        return formatUnits(total, decimals);
      };
      return {
        start: start.toISOString(),
        calls: inside.length,
        worked: tried > 0 ? Math.round((worked / tried) * 100) : null,
        ngt: spent("NGT", 18),
        usdc: spent("USDC", 6),
      };
    });
  const hour = new Date(now);
  hour.setMinutes(0, 0, 0);
  const hours = Array.from({ length: 24 }, (_, i) => new Date(hour.getTime() - (23 - i) * 3_600_000));
  const days = (count: number) =>
    Array.from({ length: count }, (_, i) => new Date(now.getFullYear(), now.getMonth(), now.getDate() - (count - 1 - i)));
  return { day: bucketsFrom(hours), week: bucketsFrom(days(7)), month: bucketsFrom(days(30)) };
}
