// The live pop-up: each paid call leaves a short-lived record of its real steps, with no secret in it, and the
// pop-up page and its data sit behind the same local-only checks as the dashboard. No NGT moves.
import "./isolate.mjs";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { generatePrivateKey } from "viem/accounts";
import { ngtPaywall } from "../../ngtchain-paywall/dist/index.js";
import { recordActivity, setPaused } from "../dist/activity.js";
import { startDashboard } from "../dist/dashboard.js";
import { callsToShow, liveFolder, performanceOf, readLive, runLive } from "../dist/live.js";
import { watchForCalls } from "../dist/popup.js";

const serverPath = new URL("../dist/index.js", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1");
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(check, what) {
  for (let i = 0; i < 100; i++) {
    const value = await check();
    if (value) return value;
    await wait(50);
  }
  assert.fail(`timed out: ${what}`);
}
const freshHome = () => (process.env.NGT_HOME = mkdtempSync(join(tmpdir(), "ngt-home-")));

/** A seller that holds its answer to a payment until `release` is called, so the steps can be seen. */
async function seller() {
  let release;
  const held = new Promise((resolve) => (release = resolve));
  const gate = ngtPaywall({
    payTo: "0x1111111111111111111111111111111111111111",
    price: "0.002",
    facilitator: { settle: async () => (await held, { transaction: `0x${"ab".repeat(32)}` }) },
  });
  const server = createServer((req, res) => {
    if (req.url.startsWith("/free")) return res.end("free page");
    gate(req, res, () => res.end("{}"));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { base: `http://127.0.0.1:${server.address().port}`, release, close: () => server.close() };
}

async function withServer(run, extraEnv = {}) {
  const client = new Client({ name: "cursor-vscode", version: "1" });
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: [serverPath],
      env: { ...process.env, NGT_AGENT_PRIVATE_KEY: generatePrivateKey(), ...extraEnv },
      stderr: "ignore",
    }),
  );
  try {
    return await run((args) => client.callTool({ name: "pay_and_fetch", arguments: args }));
  } finally {
    await client.close();
  }
}

test("a paid call is live while it pays, then shows as paid, with no secret in its record", async () => {
  freshHome();
  const api = await seller();
  try {
    await withServer(
      async (call) => {
        const pending = call({ url: `${api.base}/quote?apikey=query-secret` });
        const paying = await until(() => readLive().find((c) => c.step === "paying"), "paying");
        assert.equal(paying.app, "cursor-vscode");
        assert.equal(paying.outcome, undefined);
        api.release();
        assert.notEqual((await pending).isError, true);
        const [done] = readLive();
        assert.equal(done.id, paying.id, "the same call, updated");
        assert.equal(done.step, "done");
        assert.equal(done.outcome, "paid");
        assert.equal(done.signed, true);
        const raw = readdirSync(liveFolder()).map((f) => readFileSync(join(liveFolder(), f), "utf8")).join("");
        assert.doesNotMatch(raw, /secret|apikey|0x/i);
      },
      { NGT_HOST_HEADERS: JSON.stringify({ [new URL(api.base).host]: { "x-api-key": "header-secret" } }) },
    );
  } finally {
    api.release();
    api.close();
  }
});

test("free, over-limit and paused calls end with their outcome and never show as paying", async () => {
  freshHome();
  const api = await seller();
  try {
    await withServer(async (call) => {
      const outcomeOf = async (args) => {
        const before = new Set(readLive().map((c) => c.id));
        await call(args);
        return readLive().find((c) => !before.has(c.id));
      };
      const free = await outcomeOf({ url: `${api.base}/free` });
      assert.deepEqual([free.step, free.outcome, free.signed], ["done", "free", undefined]);
      const over = await outcomeOf({ url: `${api.base}/quote`, max_price_ngt: "0.001" });
      assert.deepEqual([over.outcome, over.overLimit, over.signed], ["refused", true, undefined]);
      setPaused(true);
      const paused = await outcomeOf({ url: `${api.base}/quote` });
      assert.deepEqual([paused.outcome, paused.signed], ["paused", undefined]);
    });
  } finally {
    setPaused(false);
    api.close();
  }
});

test("a live record that cannot be written does not stop the call", async () => {
  const home = freshHome();
  writeFileSync(join(home, "live"), "a file where the folder should be");
  assert.equal(await runLive({ app: "x", tool: "pay_and_fetch" }, async () => "data"), "data");
  await assert.rejects(runLive({ app: "x", tool: "pay_and_fetch" }, async () => Promise.reject(new Error("own error"))), /own error/);
  assert.deepEqual(readLive(), []);
});

test("broken and forged records are skipped, and a call whose app was killed stops being live", () => {
  freshHome();
  mkdirSync(liveFolder(), { recursive: true });
  const now = Date.now();
  const put = (name, value) => writeFileSync(join(liveFolder(), name), typeof value === "string" ? value : JSON.stringify(value));
  put("a.json", "{half");
  put("b.json", { id: "b", app: "Cursor", tool: "pay_and_fetch", step: "nonsense", startedAt: now, updatedAt: now });
  put("c.json", { id: "c", app: "Cursor", tool: "pay_and_fetch", step: "paying", startedAt: now - 600_000, updatedAt: now - 600_000 });
  put("d.json", { id: "d", app: "Cursor", tool: "pay_and_fetch", step: "contacting", startedAt: now, updatedAt: now });
  assert.deepEqual(readLive(now).map((c) => c.id), ["d"]);
});

test("a server from before the pop-up still shows its finished calls, once", () => {
  freshHome();
  recordActivity({ app: "Cursor", tool: "pay_and_fetch", host: "api.example.com", path: "/q", outcome: "paid", amount: "0.002" });
  const calls = callsToShow();
  assert.equal(calls.length, 1);
  assert.equal(calls[0].outcome, "paid");
  assert.equal(calls[0].step, "done");
  assert.deepEqual(callsToShow(Date.now() + 60_000), [], "old calls do not bring the pop-up back");
});

test("performance counts calls, the share that worked and spending per token", () => {
  const now = new Date(2026, 10, 12, 14, 20);
  const at = (day, hour) => new Date(2026, 10, day, hour, 5).toISOString();
  const entries = [
    { time: at(12, 14), outcome: "paid", amount: "0.1" },
    { time: at(12, 14), outcome: "paid", amount: "0.2" },
    { time: at(12, 14), outcome: "paid", amount: "0.01", asset: "USDC" },
    { time: at(12, 14), outcome: "failed" },
    { time: at(12, 14), outcome: "refused" },
    { time: at(11, 9), outcome: "free" },
    { time: at(1, 9), outcome: "unsure", amount: "5" },
    { time: "not a time", outcome: "paid", amount: "1" },
  ];
  const p = performanceOf(entries, now);
  assert.deepEqual([p.day.length, p.week.length, p.month.length], [24, 7, 30]);
  const { start, ...hour } = p.day.at(-1);
  assert.deepEqual(hour, { calls: 5, worked: 75, ngt: "0.3", usdc: "0.01" }, "a refusal is a limit doing its job, not a failure");
  assert.equal(p.day.at(-2).worked, null, "no calls is not 0%");
  assert.deepEqual([p.week.at(-1).calls, p.week.at(-2).calls], [5, 1]);
  assert.equal(p.month.reduce((sum, b) => sum + b.calls, 0), 7);
  assert.equal(p.month.find((b) => new Date(b.start).getDate() === 1).ngt, "0", "an unsure payment is not counted as spent");
});

test("the pop-up page and data have the dashboard's local-only checks", async () => {
  freshHome();
  const dashboard = await startDashboard();
  try {
    const page = await fetch(`${dashboard.url}popup`);
    const body = await page.text();
    assert.match(page.headers.get("content-security-policy"), /default-src 'none'.*frame-ancestors 'none'/);
    assert.doesNotMatch(body, /innerHTML|outerHTML|insertAdjacentHTML|document\.write/);
    assert.doesNotMatch(body, /\son[a-z]+\s*=|\.on[a-z]+\s*=|\sstyle\s*=/i);
    const icon = await fetch(`${dashboard.url}icon.png`);
    assert.equal(icon.headers.get("content-type"), "image/png");
    assert.equal(Buffer.from(await icon.arrayBuffer()).toString("latin1", 1, 4), "PNG");
    assert.match(body, /<link rel="icon"[^>]*href="\/icon\.png">/);
    const token = /const TOKEN = "([0-9a-f]+)"/.exec(body)[1];
    assert.equal((await fetch(`${dashboard.url}api/live`)).status, 403);
    assert.equal((await fetch(`${dashboard.url}api/performance`)).status, 403);
    const headers = { "x-ngt-token": token };
    assert.deepEqual(await (await fetch(`${dashboard.url}api/live`, { headers })).json(), { paused: false, calls: [] });
    assert.equal((await (await fetch(`${dashboard.url}api/performance`, { headers })).json()).week.length, 7);
  } finally {
    dashboard.close();
  }
});

test("the window opens for a new call, once, and not for calls from before it started", async () => {
  freshHome();
  await runLive({ app: "Cursor", tool: "pay_and_fetch" }, async () => {});
  let opened = 0;
  const seen = new Set();
  const watcher = watchForCalls({ open: () => opened++, seen, lastPoll: () => 0, everyMs: 20 });
  try {
    await wait(100);
    assert.equal(opened, 0);
    await runLive({ app: "Cursor", tool: "pay_and_fetch" }, () => wait(150));
    assert.equal(opened, 1, "not again while the window is loading");
  } finally {
    watcher.stop();
  }
});
