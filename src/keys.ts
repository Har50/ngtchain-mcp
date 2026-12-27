import { spawn } from "node:child_process";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ngtHome } from "./activity.js";
import { type HostHeaders, parseHostHeaders } from "./config.js";

/**
 * API keys the user adds in the pop-up, one per site. Windows encrypts each for the signed-in user (DPAPI), so the
 * file is useless in another account or on another computer. Programs the user runs can still ask Windows to decrypt it.
 * Nothing here returns a value except `headersFor`, which the paying server uses for that site's own requests.
 */
interface SavedKey {
  header: string;
  locked: string;
}

export interface KeyInfo {
  host: string;
  header: string;
}

const MAX_KEY_CHARS = 4096;
const KINDS: Record<string, { header: string; prefix: string }> = {
  key: { header: "x-api-key", prefix: "" },
  bearer: { header: "authorization", prefix: "Bearer " },
};

export const keysPath = () => join(ngtHome(), "keys.json");

function readKeys(): Map<string, SavedKey> {
  let text: string;
  try {
    text = readFileSync(keysPath(), "utf8");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return new Map();
    throw new Error("The saved keys cannot be read");
  }
  try {
    return new Map(Object.entries(JSON.parse(text) as Record<string, SavedKey>));
  } catch {
    throw new Error("The saved keys cannot be read");
  }
}

function writeKeys(keys: Map<string, SavedKey>): void {
  mkdirSync(ngtHome(), { recursive: true, mode: 0o700 });
  const temp = `${keysPath()}.${process.pid}.tmp`;
  writeFileSync(temp, JSON.stringify(Object.fromEntries(keys), null, 2), { mode: 0o600 });
  renameSync(temp, keysPath());
}

/** Encrypts or decrypts base64 with the user's Windows account. The text goes over stdin, never on a command line. */
function dpapi(action: "Protect" | "Unprotect", base64: string): Promise<string> {
  if (process.platform !== "win32") return Promise.reject(new Error("Saved keys need Windows"));
  const script = `$ErrorActionPreference='Stop'; Add-Type -AssemblyName System.Security; $in=[Convert]::FromBase64String([Console]::In.ReadToEnd()); [Console]::Out.Write([Convert]::ToBase64String([Security.Cryptography.ProtectedData]::${action}($in,$null,'CurrentUser')))`;
  return new Promise((resolve, reject) => {
    const failed = () => reject(new Error("Windows could not encrypt or decrypt the key"));
    const child = spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], {
      stdio: ["pipe", "pipe", "ignore"],
      windowsHide: true,
      timeout: 20_000,
    });
    let out = "";
    child.stdout.on("data", (chunk) => (out += chunk));
    child.on("error", failed);
    child.stdin.on("error", failed);
    child.on("close", (code) => (code === 0 && out ? resolve(out.trim()) : failed()));
    child.stdin.end(base64);
  });
}

function hostOf(site: string): string {
  const text = site.trim();
  try {
    const { host } = new URL(/^https?:\/\//i.test(text) ? text : `https://${text}`);
    if (host && !/\s/.test(text)) return host;
  } catch {
    // Reported below.
  }
  throw new Error("Enter the site's address, such as api.example.com");
}

/** Saves the key for one site, replacing any earlier one. Error messages never hold the key. */
export async function saveKey(site: string, kind: string, value: string): Promise<KeyInfo> {
  const host = hostOf(site);
  const type = Object.hasOwn(KINDS, kind) ? KINDS[kind] : undefined;
  if (!type) throw new Error("Choose API key or bearer token");
  const key = value.trim();
  if (!key) throw new Error("Paste the key first");
  if (/^0x[0-9a-fA-F]{64}$/.test(key)) throw new Error("That looks like a wallet key. Only add keys for services here");
  if (key.length > MAX_KEY_CHARS) throw new Error("That is too long for a key");
  if (/[\r\n\0]/.test(key)) throw new Error("The key must be on one line");
  parseHostHeaders(JSON.stringify({ [host]: { [type.header]: "checked" } }));
  const locked = await dpapi("Protect", Buffer.from(type.prefix + key, "utf8").toString("base64"));
  const keys = readKeys();
  keys.set(host, { header: type.header, locked });
  writeKeys(keys);
  return { host, header: type.header };
}

export function removeKey(site: string): void {
  const keys = readKeys();
  if (keys.delete(hostOf(site))) writeKeys(keys);
}

/** Sites and header names only. */
export const listKeys = (): KeyInfo[] => [...readKeys()].map(([host, { header }]) => ({ host, header }));

const unlocked = new Map<string, string>();

/**
 * Headers for one exact host: those from NGT_HOST_HEADERS, with the pop-up's key on top.
 * Throws when a key is saved for the host but cannot be decrypted, so it is never called without it.
 */
export async function headersFor(settings: HostHeaders, host: string): Promise<Record<string, string> | undefined> {
  const fromSettings = settings.get(host);
  const saved = readKeys().get(host);
  if (!saved) return fromSettings;
  let value = unlocked.get(saved.locked);
  if (value === undefined) {
    value = Buffer.from(await dpapi("Unprotect", saved.locked), "base64").toString("utf8");
    unlocked.set(saved.locked, value);
  }
  const others = Object.entries(fromSettings ?? {}).filter(([name]) => name.toLowerCase() !== saved.header);
  return { ...Object.fromEntries(others), [saved.header]: value };
}
