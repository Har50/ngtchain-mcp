// The budget is remembered across restarts, and a payment that may have gone through is counted.
// Sellers use an in-memory facilitator, so no tokens move. Build ../ngtchain-paywall first.
import "./isolate.mjs";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { generatePrivateKey } from "viem/accounts";
import { ngtPaywall } from "../../ngtchain-paywall/dist/index.js";
import { addSpend, removeSpend, reserve, spentLastDay } from "../dist/spend.js";

const serverPath = new URL("../dist/index.js", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1");
const TX = `0x${"ef".repeat(32)}`;
const HOUR = 3_600_000;

/** A seller at 0.002. `after` decides what happens once the money is taken. */
async function seller(t, after = (req, res) => res.writeHead(200, { "content-type": "application/json" }).end('{"quote":42}'), asset = "NGT") {
  const settled = [];
  const gate = ngtPaywall({
    payTo: "0x1111111111111111111111111111111111111111",
    accept: [{ asset, price: "0.002" }],
    facilitator: { settle: async (a) => (settled.push(a), { transaction: TX }) },
  });
  const server = createServer((req, res) => gate(req, res, () => after(req, res)));
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => (server.closeAllConnections(), server.close()));
  return { url: `http://127.0.0.1:${server.address().port}/quote`, settled };
}

/** Starts the MCP server like an app does. Same key = same wallet. */
async function app(t, key, extra = {}) {
  const env = { ...process.env, NGT_AGENT_PRIVATE_KEY: key, NGT_SESSION_BUDGET: "0.003", ...extra };
  const client = new Client({ name: "spend-test", version: "1" });
  const transport = new StdioClientTransport({ command: process.execPath, args: [serverPath], env, stderr: "ignore" });
  await client.connect(transport);
  t.after(() => client.close());
  const use = async (name, args = {}) => {
    const result = await client.callTool({ name, arguments: args });
    const text = result.content[0].text;
    return { error: result.isError === true, text, body: result.isError ? undefined : JSON.parse(text) };
  };
  return { pay: (url) => use("pay_and_fetch", { url }), left: async () => (await use("ngt_wallet_status")).body.sessionBudgetLeft, use, pid: transport.pid, close: () => client.close() };
}

test("a restart does not give the budget back, and another wallet has its own", async (t) => {
  const s = await seller(t);
  const key = generatePrivateKey();
  const first = await app(t, key);
  assert.equal((await first.pay(s.url)).body.budgetLeft, "0.001 NGT");
  await first.close();

  const again = await app(t, key);
  assert.equal(await again.left(), "0.001 NGT");
  const over = await again.pay(s.url);
  assert.equal(over.error, true);
  assert.match(over.text, /above the 0\.001 NGT cap.*Only 0\.001 NGT of the session budget is left/);
  assert.equal(s.settled.length, 1);

  assert.equal((await (await app(t, generatePrivateKey())).pay(s.url)).error, false);
});

for (const [name, after] of [
  ["answers with an error", (req, res) => res.writeHead(500).end("broken")],
  ["hangs up", (req) => req.socket.destroy()],
  ["asks for payment again", (req, res) => res.writeHead(402).end("{}")],
  ["cuts the answer short", (req, res) => (res.writeHead(200, { "content-length": "100" }), res.write("{"), setTimeout(() => req.socket.destroy(), 20))],
]) {
  test(`the payment counts when the seller takes the money and then ${name}`, async (t) => {
    const s = await seller(t, after);
    const key = generatePrivateKey();
    const a = await app(t, key);
    const failed = await a.pay(s.url);
    assert.equal(s.settled.length, 1);
    assert.equal(failed.error, true);
    assert.match(failed.text, /0\.002 NGT.*may have gone through.*counts against the budget/);
    assert.doesNotMatch(failed.text, /[Nn]othing was paid/);
    assert.equal(await a.left(), "0.001 NGT");
    assert.equal((await a.pay(s.url)).error, true);
    assert.equal(s.settled.length, 1, "not paid a second time");
    await a.close();
    assert.equal(await (await app(t, key)).left(), "0.001 NGT");

    const log = readFileSync(join(process.env.NGT_HOME, "activity.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l));
    const entry = log.find((e) => e.host === new URL(s.url).host);
    assert.equal(entry.outcome, "unsure");
    assert.equal(entry.amount, "0.002");
    assert.equal(entry.asset, "NGT");
  });
}

test("a USDC payment that may have gone through counts against the USDC budget only", async (t) => {
  const s = await seller(t, (req, res) => res.writeHead(500).end("broken"), "USDC");
  const a = await app(t, generatePrivateKey(), { NGT_USDC_MAX_PRICE: "0.01", NGT_USDC_SESSION_BUDGET: "0.005" });
  assert.match((await a.pay(s.url)).text, /0\.002 USDC.*may have gone through/);
  const { sessionBudgetLeft, usdc } = (await a.use("ngt_wallet_status")).body;
  assert.equal(usdc.sessionBudgetLeft, "0.003 USDC");
  assert.equal(sessionBudgetLeft, "0.003 NGT");
});

test("nothing is counted when nothing was signed", async (t) => {
  const s = await seller(t);
  const down = createServer((req, res) => res.writeHead(503).end("down"));
  const free = createServer((req, res) => res.writeHead(200, { "content-type": "application/json" }).end("{}"));
  for (const server of [down, free]) {
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    t.after(() => (server.closeAllConnections(), server.close()));
  }
  const a = await app(t, generatePrivateKey());
  const cheap = await a.use("pay_and_fetch", { url: s.url, max_price_ngt: "0.001" });
  assert.match(cheap.text, /Nothing was paid/);
  assert.match((await a.pay(`http://127.0.0.1:${down.address().port}/`)).text, /Nothing was paid/);
  assert.equal((await a.pay(`http://127.0.0.1:${free.address().port}/`)).error, false);
  assert.equal(await a.left(), "0.003 NGT");
});

test("two apps on one wallet cannot spend the budget twice, even at the same time", async (t) => {
  const s = await seller(t);
  const key = generatePrivateKey();
  const apps = await Promise.all([app(t, key), app(t, key)]);
  await Promise.all(apps.flatMap((a) => Array.from({ length: 5 }, () => a.pay(s.url))));
  assert.ok(s.settled.length <= 1, `paid ${s.settled.length} times`);
  if (s.settled.length === 0) assert.equal((await apps[0].pay(s.url)).error, false, "a clash holds no budget");
  assert.equal(await apps[1].left(), "0.001 NGT");
});

test("an app killed in the middle of a payment still counts it", async (t) => {
  let taken;
  const paid = new Promise((resolve) => (taken = resolve));
  const s = await seller(t, () => taken()); // never answers
  const key = generatePrivateKey();
  const a = await app(t, key);
  a.pay(s.url).catch(() => {});
  await paid;
  process.kill(a.pid, "SIGKILL");
  const left = Number((await (await app(t, key)).left()).split(" ")[0]);
  assert.ok(left <= 0.001, `left ${left}`);
});

test("nothing is paid when the spending record cannot be saved", async (t) => {
  const s = await seller(t);
  const file = join(mkdtempSync(join(tmpdir(), "ngt-broken-")), "a-file");
  writeFileSync(file, "");
  const a = await app(t, generatePrivateKey(), { NGT_HOME: file });
  const refused = await a.pay(s.url);
  assert.equal(refused.error, true);
  assert.match(refused.text, /spending record.*nothing was paid/i);
  assert.equal(s.settled.length, 0);
});

test("the saved record covers exactly the last 24 hours and keeps wallets and tokens apart", () => {
  const wallet = "0xAbC0000000000000000000000000000000000001";
  const now = Date.now();
  addSpend(wallet, "NGT", 5n, now - 24 * HOUR);
  addSpend(wallet, "NGT", 7n, now - 24 * HOUR + 1);
  addSpend(wallet, "USDC", 11n, now);
  const held = addSpend(wallet, "NGT", 100n, now);
  assert.deepEqual(spentLastDay(wallet, now), { NGT: 107n, USDC: 11n });
  removeSpend(held);
  assert.deepEqual(spentLastDay(wallet.toLowerCase(), now), { NGT: 7n, USDC: 11n });
  assert.deepEqual(spentLastDay("0xabc0000000000000000000000000000000000002", now), { NGT: 0n, USDC: 0n });
  addSpend(wallet, "NGT", 3n, now + HOUR);
  assert.equal(spentLastDay(wallet, now).NGT, 10n, "a clock moved back does not hide a payment");
});

test("a hold that would pass the budget is given up and leaves nothing counted", () => {
  const wallet = "0xabc0000000000000000000000000000000000004";
  const budget = { NGT: 10n, USDC: 10n };
  assert.equal(reserve(wallet, { NGT: 6n, USDC: 0n }, budget).length, 1, "the first app holds 6 of 10");
  assert.equal(reserve(wallet, { NGT: 6n, USDC: 0n }, budget), null, "the second app read the budget before that");
  assert.equal(reserve(wallet, { NGT: 1n, USDC: 11n }, budget), null, "USDC over: the NGT hold is given up too");
  assert.deepEqual(spentLastDay(wallet), { NGT: 6n, USDC: 0n });
  assert.equal(reserve(wallet, { NGT: 4n, USDC: 10n }, budget).length, 2, "exactly the rest fits");
});

test("old records are deleted and other files in the folder are left alone", () => {
  const wallet = "0xabc0000000000000000000000000000000000003";
  const now = Date.now();
  addSpend(wallet, "NGT", 5n, now - 72 * HOUR);
  addSpend(wallet, "NGT", 6n, now);
  const folder = join(process.env.NGT_HOME, "spend", wallet);
  writeFileSync(join(folder, "notes.txt"), "mine");
  assert.equal(spentLastDay(wallet, now).NGT, 6n);
  assert.equal(readdirSync(folder).length, 2);
  assert.ok(readdirSync(folder).includes("notes.txt"));
});
