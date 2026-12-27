// Service keys added in the pop-up: encrypted on disk, never shown again by the page or a tool, and sent only to
// their own host. Windows only, like the pop-up. Settlement is in memory; no NGT moves.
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
import { startDashboard } from "../dist/dashboard.js";
import { headersFor, keysPath, listKeys, removeKey, saveKey } from "../dist/keys.js";

const options = { skip: process.platform !== "win32" && "Windows only" };
const serverPath = new URL("../dist/index.js", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1");
const SECRET = "s3cret-service-key-é";
const freshHome = () => (process.env.NGT_HOME = mkdtempSync(join(tmpdir(), "ngt-home-")));
const everything = () => readdirSync(process.env.NGT_HOME, { recursive: true, withFileTypes: true }).filter((f) => f.isFile()).map((f) => readFileSync(join(f.parentPath, f.name), "utf8")).join("\n");

test("a saved key is encrypted, listed without its value, and can be replaced and removed", options, async () => {
  freshHome();
  assert.deepEqual(await saveKey("https://API.example.com/v1/data?x=1", "key", ` ${SECRET} `), { host: "api.example.com", header: "x-api-key" });
  assert.ok(!everything().includes(SECRET));
  assert.ok(!everything().includes(Buffer.from(SECRET).toString("base64")));
  assert.deepEqual(listKeys(), [{ host: "api.example.com", header: "x-api-key" }]);
  assert.deepEqual(await headersFor(new Map(), "api.example.com"), { "x-api-key": SECRET });
  assert.equal(await headersFor(new Map(), "example.com"), undefined, "exact host only");
  await saveKey("api.example.com", "bearer", "abc");
  assert.deepEqual(listKeys(), [{ host: "api.example.com", header: "authorization" }], "one key per site");
  assert.deepEqual(await headersFor(new Map(), "api.example.com"), { authorization: "Bearer abc" });
  removeKey("api.example.com");
  assert.deepEqual(listKeys(), []);
});

test("the pop-up's key replaces the same header from the settings and keeps the others", options, async () => {
  freshHome();
  await saveKey("api.example.com", "key", "new");
  const settings = new Map([["api.example.com", { "X-API-Key": "old", "x-team": "blue" }]]);
  assert.deepEqual(await headersFor(settings, "api.example.com"), { "x-team": "blue", "x-api-key": "new" });
});

test("wallet keys, bad sites and unusable values are refused without repeating them", options, async () => {
  freshHome();
  const wallet = generatePrivateKey();
  for (const [site, kind, value] of [
    ["api.example.com", "key", wallet],
    ["not a site", "key", SECRET],
    ["", "key", SECRET],
    ["api.example.com", "key", "  "],
    ["api.example.com", "key", `a\nb${SECRET}`],
    ["api.example.com", "key", "x".repeat(5000)],
    ["api.example.com", "cookie", SECRET],
  ]) {
    await assert.rejects(saveKey(site, kind, value), (err) => !err.message.includes(SECRET) && !err.message.includes(wallet));
  }
  assert.deepEqual(listKeys(), []);
});

test("the page saves, lists and removes keys only for itself, and never returns a value", options, async () => {
  freshHome();
  const dashboard = await startDashboard();
  try {
    const token = /const TOKEN = "([0-9a-f]+)"/.exec(await (await fetch(`${dashboard.url}popup`)).text())[1];
    const origin = dashboard.url.slice(0, -1);
    const post = (path, body, headers = { "x-ngt-token": token, origin }) =>
      fetch(`${dashboard.url}${path}`, { method: "POST", headers, body: typeof body === "string" ? body : JSON.stringify(body) });
    const good = { site: "api.example.com", kind: "key", value: SECRET };
    assert.equal((await post("api/keys", good, { origin })).status, 403, "no token");
    assert.equal((await post("api/keys", good, { "x-ngt-token": token, origin: "https://evil.example" })).status, 403, "foreign Origin");
    assert.equal((await post("api/keys", "{half")).status, 400);
    assert.equal((await post("api/keys", { ...good, value: "x".repeat(50_000) })).status, 400);
    assert.deepEqual(listKeys(), []);
    const saved = await post("api/keys", good);
    assert.equal(saved.status, 200);
    const list = await fetch(`${dashboard.url}api/keys`, { headers: { "x-ngt-token": token } });
    const text = (await saved.text()) + (await list.text());
    assert.ok(text.includes("api.example.com") && !text.includes(SECRET));
    assert.equal((await fetch(`${dashboard.url}api/keys`)).status, 403);
    assert.equal((await post("api/keys/remove", { site: "api.example.com" })).status, 200);
    assert.deepEqual(listKeys(), []);
  } finally {
    dashboard.close();
  }
});

test("a running server uses a new key at once, for its own site only, and an unreadable key pays nothing", options, async () => {
  freshHome();
  const seen = [];
  const api = createServer((req, res) => (seen.push(req.headers["x-api-key"]), res.end("ok")));
  await new Promise((resolve) => api.listen(0, "127.0.0.1", resolve));
  const port = api.address().port;
  const client = new Client({ name: "keys-test", version: "1" });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [serverPath], env: { ...process.env, NGT_AGENT_PRIVATE_KEY: generatePrivateKey() }, stderr: "ignore" }));
  const call = (host) => client.callTool({ name: "pay_and_fetch", arguments: { url: `http://${host}/q` } });
  try {
    await call(`127.0.0.1:${port}`);
    await saveKey(`127.0.0.1:${port}`, "key", "plain-key");
    const result = await call(`127.0.0.1:${port}`);
    await call(`localhost:${port}`);
    assert.deepEqual(seen, [undefined, "plain-key", undefined]);
    assert.ok(!JSON.stringify(result).includes("plain-key"));
    const { tools } = await client.listTools();
    assert.ok(tools.every((t) => !/key/i.test(t.name)), "no tool can add or read a key");

    const broken = JSON.parse(readFileSync(keysPath(), "utf8"));
    broken[`127.0.0.1:${port}`].locked = "AAAA";
    writeFileSync(keysPath(), JSON.stringify(broken));
    const refused = await call(`127.0.0.1:${port}`);
    assert.equal(refused.isError, true);
    assert.match(refused.content[0].text, /nothing was paid.*pop-up/is);
    assert.equal(seen.length, 3, "not called without its key");
    assert.ok(!everything().includes("plain-key"));
  } finally {
    await client.close();
    api.close();
  }
});
