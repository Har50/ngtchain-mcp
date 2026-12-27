// Add USDC in the pop-up: opens a page for the user's own wallet, always to the agent wallet. Nothing is sent here.
import "./isolate.mjs";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { agentWallet, recordActivity, rememberAgentWallet } from "../dist/activity.js";
import { startDashboard } from "../dist/dashboard.js";
import { transferData } from "../dist/fund.js";

const AGENT = "0x8Ce5EE9DCD6b961dd271995c469311a20eb23E41";
const OTHER = "0x1111111111111111111111111111111111111111";
const freshHome = () => (process.env.NGT_HOME = mkdtempSync(join(tmpdir(), "ngt-home-")));

async function open(options = {}) {
  const opened = [];
  const dashboard = await startDashboard({ openPage: (url) => opened.push(url), usdcBalanceOf: async () => 985_000n, ...options });
  const token = /const TOKEN = "([0-9a-f]+)"/.exec(await (await fetch(`${dashboard.url}popup`)).text())[1];
  const call = (method, body, headers = {}) =>
    fetch(`${dashboard.url}api/fund`, {
      method,
      headers: { "x-ngt-token": token, origin: dashboard.url.slice(0, -1), ...headers },
      body: body && JSON.stringify(body),
    });
  return { dashboard, opened, call };
}

test("shows the agent wallet and opens a page that can only pay it", async () => {
  freshHome();
  rememberAgentWallet(AGENT);
  const { dashboard, opened, call } = await open();
  try {
    assert.deepEqual(await (await call("GET")).json(), { wallet: AGENT, usdc: "0.985" });
    // A recipient in the request is ignored.
    assert.equal((await call("POST", { amount: " 5 ", wallet: OTHER, to: OTHER })).status, 200);
    assert.equal(opened.length, 1);
    assert.match(opened[0], /^http:\/\/127\.0\.0\.1:\d+\/$/);
    const page = await (await fetch(opened[0])).text();
    assert.ok(page.includes(transferData(AGENT, 5_000_000n)));
    assert.ok(!page.includes(OTHER));
    // A second request replaces the first page, so an old amount cannot be sent by mistake.
    assert.equal((await call("POST", { amount: "2" })).status, 200);
    await assert.rejects(fetch(opened[0], { headers: { connection: "close" } }));
  } finally {
    dashboard.close();
  }
});

test("refuses bad amounts, other sites and a missing token", async () => {
  freshHome();
  rememberAgentWallet(AGENT);
  const { dashboard, opened, call } = await open();
  try {
    for (const amount of ["", "0", "-1", "abc", "1.1234567", "100.000001", "500", null]) {
      const res = await call("POST", { amount });
      assert.equal(res.status, 400, String(amount));
      assert.ok((await res.json()).error);
    }
    assert.equal((await call("POST", { amount: "5" }, { origin: "https://evil.example" })).status, 403);
    assert.equal((await call("POST", { amount: "5" }, { "x-ngt-token": "wrong" })).status, 403);
    assert.equal(opened.length, 0);
    assert.equal((await call("POST", { amount: "100" })).status, 200);
  } finally {
    dashboard.close();
  }
});

test("without a known wallet it says so, and a failed balance read is not shown as zero", async () => {
  freshHome();
  const { dashboard, opened, call } = await open({ usdcBalanceOf: async () => { throw new Error("busy"); } });
  try {
    assert.equal((await call("GET")).status, 404);
    assert.match((await (await call("POST", { amount: "5" })).json()).error, /No agent wallet/);
    assert.equal(opened.length, 0);
    recordActivity({ app: "a", tool: "pay_and_fetch", outcome: "paid", wallet: AGENT });
    assert.deepEqual(await (await call("GET")).json(), { wallet: AGENT, usdc: null });
    writeFileSync(join(process.env.NGT_HOME, "agent-wallet"), "not an address");
    assert.equal(agentWallet(), AGENT);
  } finally {
    dashboard.close();
  }
});

test("the server saves only its public address, and has no tool for adding USDC", async () => {
  const home = freshHome();
  const key = generatePrivateKey();
  const client = new Client({ name: "test", version: "1" });
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: [new URL("../dist/index.js", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1")],
      env: { ...process.env, NGT_HOME: home, NGT_AGENT_PRIVATE_KEY: key },
    }),
  );
  try {
    assert.equal(readFileSync(join(home, "agent-wallet"), "utf8"), privateKeyToAccount(key).address);
    const { tools } = await client.listTools();
    assert.deepEqual(tools.map((t) => t.name).sort(), ["fetch_ngt_stream", "fund_agent_wallet", "ngt_wallet_status", "pay_and_fetch"]);
    assert.ok(!JSON.stringify(tools.find((t) => t.name === "fund_agent_wallet").inputSchema).includes("usdc"));
  } finally {
    await client.close();
  }
});
