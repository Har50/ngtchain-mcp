export const POPUP_TITLE = "NGT Chain live";

/** The small live window. No external resources; log values are written as text, never as HTML. */
export function popupPage(nonce: string, token: string): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${POPUP_TITLE}</title>
<link rel="icon" type="image/png" sizes="512x512" href="/icon.png">
<style nonce="${nonce}">
  :root { --bg: #0b0f17; --line: #2a3140; --text: #eef1f6; --muted: #9aa4b5; --off: #7f8a9c; --violet: #a566f0; --mint: #00ffa3; --amber: #ffb45c; --red: #ff8a8a; }
  * { box-sizing: border-box; }
  body { margin: 0; padding: 10px 12px; background: var(--bg); color: var(--text); font: 13px/1.4 system-ui, sans-serif; user-select: none; }
  .row { display: flex; align-items: center; gap: 5px; }
  .between { justify-content: space-between; }
  .name { font-weight: 600; }
  .muted { color: var(--muted); font-size: 12px; }
  .hidden { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
  #live { font-size: 12px; color: var(--muted); }
  #live.on { color: var(--mint); }
  #live.paused { color: var(--amber); }
  #live i { width: 7px; height: 7px; border-radius: 50%; background: currentColor; }
  #value { font-size: 20px; font-weight: 600; }
  #reading { margin-top: 6px; min-height: 29px; }
  #graph { display: block; width: 100%; height: 84px; touch-action: none; cursor: ew-resize; }
  #area { fill: var(--violet); fill-opacity: .14; }
  #line { fill: none; stroke: var(--violet); stroke-width: 2; stroke-linejoin: round; }
  #cursor { stroke: var(--off); }
  #dot { fill: var(--violet); stroke: var(--bg); stroke-width: 2; }
  input[type=range] { width: 100%; margin: 2px 0 6px; accent-color: var(--violet); }
  button { flex: 1; min-height: 26px; padding: 2px 0; font: inherit; font-size: 12px; color: #c3cad6; background: transparent; border: 1px solid var(--line); border-radius: 6px; cursor: pointer; }
  button[aria-pressed=true] { background: #3a1a63; border-color: var(--violet); color: #fff; }
  button:focus-visible, input:focus-visible { outline: 2px solid #fff; outline-offset: 1px; }
  .gap { margin-top: 5px; }
  hr { border: 0; border-top: 1px solid var(--line); margin: 9px 0 6px; }
  #who, #host { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  #host { min-height: 17px; }
  #steps { list-style: none; margin: 4px 0 8px; padding: 0; min-height: 104px; }
  #steps li { padding: 3px 0; color: var(--off); }
  #steps li::before { content: "\\25CB"; display: inline-block; width: 20px; }
  #steps .done, #steps .now, #steps .bad, #steps .warn { color: var(--text); }
  #steps .done::before { content: "\\2713"; color: var(--mint); }
  #steps .now::before { content: "\\25CF"; color: var(--violet); }
  #steps .bad::before { content: "\\2715"; color: var(--red); }
  #steps .warn::before { content: "!"; font-weight: 700; color: var(--amber); }
  #actions button { min-height: 32px; }
  [hidden] { display: none !important; }
  #keys, #fund { display: flex; flex-direction: column; gap: 6px; }
  #keys label, #fund label { font-size: 12px; color: var(--muted); }
  #keys input, #keys select, #fund input { display: block; width: 100%; height: 30px; margin-top: 2px; padding: 0 8px; font: inherit; color: var(--text); background: #131a26; border: 1px solid var(--line); border-radius: 6px; }
  #secret { -webkit-text-security: disc; }
  #keys button, #fund button { flex: none; min-height: 30px; }
  .say { min-height: 34px; font-size: 12px; color: var(--mint); }
  .say.error { color: var(--red); }
  #wallet { user-select: text; word-break: break-all; }
  #saved { list-style: none; margin: 0; padding: 0; max-height: 96px; overflow-y: auto; }
  #saved li { display: flex; align-items: center; gap: 6px; padding: 3px 0; font-size: 12px; }
  #saved span { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  #saved button { min-height: 22px; padding: 0 8px; }
</style>
</head>
<body>
<h1 class="hidden">NGT Chain live</h1>
<div class="row between">
  <span class="row"><img src="/icon.png" width="22" height="22" alt=""><span class="name">NGT Chain</span></span>
  <span id="live" class="row"><i></i><span id="liveText">Ready</span></span>
</div>
<div id="main">
<div id="reading"><span id="value"></span> <span id="when" class="muted"></span></div>
<svg id="graph" viewBox="0 0 224 84" preserveAspectRatio="none" role="img" aria-label="Performance"><path id="area"/><path id="line"/><line id="cursor" y1="0" y2="84"/><circle id="dot" r="4.5"/></svg>
<label class="hidden" for="slide">Move through time</label>
<input id="slide" type="range" min="0" max="6" step="1">
<div class="row" id="ranges"><button data-key="day">Day</button><button data-key="week">Week</button><button data-key="month">Month</button></div>
<div class="row gap" id="metrics"><button data-key="calls">Calls</button><button data-key="worked">Worked</button><button data-key="ngt">NGT</button><button data-key="usdc">USDC</button></div>
<hr>
<div id="who"><span id="app" class="name"></span> <span id="doing" class="muted"></span></div>
<div id="host" class="muted"></div>
<ul id="steps" aria-live="polite"></ul>
<div class="row" id="actions"><button id="pause" type="button">Pause spending</button><button id="openFund" type="button">Add USDC</button><button id="openKeys" type="button">Keys</button></div>
</div>
<div id="keys" hidden>
  <div class="row between gap"><span class="name">Service keys</span><button id="closeKeys" type="button">&nbsp; Back &nbsp;</button></div>
  <label>Site<input id="site" type="text" placeholder="api.example.com" autocomplete="off" spellcheck="false"></label>
  <label>Type<select id="kind"><option value="key">API key</option><option value="bearer">Bearer token</option></select></label>
  <label>Key<input id="secret" type="text" autocomplete="off" spellcheck="false"></label>
  <button id="saveKey" type="button">Save and hide</button>
  <div id="message" class="say" aria-live="polite"></div>
  <ul id="saved"></ul>
  <div class="muted">Never paste your wallet key here.</div>
</div>
<div id="fund" hidden>
  <div class="row between gap"><span class="name">Add USDC</span><button id="closeFund" type="button">&nbsp; Back &nbsp;</button></div>
  <div class="muted">To your agent wallet on Base:</div>
  <div id="wallet" class="muted">...</div>
  <div>It holds <span id="held" class="name">...</span></div>
  <label>Amount in USDC<input id="amount" type="text" inputmode="decimal" placeholder="5" autocomplete="off"></label>
  <button id="sendFund" type="button">Continue in my wallet</button>
  <div id="fundMessage" class="say" aria-live="polite"></div>
  <div class="muted">Your browser opens, and you choose MetaMask or another wallet. Nothing moves until you approve it there. Your wallet pays a small network fee in ETH.</div>
</div>
<script nonce="${nonce}">
  const TOKEN = ${JSON.stringify(token)};
  const CLOSE_AFTER_MS = 12000;
  // Opened by the user: stays until they close it. Opened by a call: closes after it, unless the user clicks in it.
  let stay = location.hash === "#stay", failures = 0;
  const el = (id) => document.getElementById(id);
  const headers = { "x-ngt-token": TOKEN };
  let perf = null, range = "week", metric = "calls", index = 6, paused = false;
  let shown = null, quietSince = Date.now(), wasDone = "";

  const APPS = [[/cursor/i, "Cursor"], [/claude.?code/i, "Claude Code"], [/claude/i, "Claude"], [/gemini/i, "Gemini"], [/codex/i, "Codex"], [/code|copilot/i, "VS Code"]];
  const appName = (raw) => (APPS.find(([test]) => test.test(raw)) || [0, raw === "unknown" ? "An AI app" : String(raw).slice(0, 40)])[1];

  // Every line is something the call really did; "paying" is only reached once the wallet signed within the limits.
  function stepsOf(call) {
    const asked = [["done", "Payment required"], ["done", "Within your limit"]];
    if (call.step === "contacting") return [["now", "Contacting the seller"]];
    if (call.step === "paying") return [...asked, ["now", "Paying"], ["", "Data received"]];
    const nothingPaid = call.tool === "pay_and_fetch" ? [["done", "Nothing was paid"]] : [];
    switch (call.outcome) {
      case "paid": return [...asked, ["done", "Paid"], ["done", "Data received"]];
      case "free": return [["done", "No payment needed"], ["done", "Data received"]];
      case "paused": return [["bad", "Spending is paused"], ["done", "Nothing was paid"]];
      case "refused": return [["bad", call.overLimit ? "Over your limit" : "Call refused"], ...nothingPaid];
      case "unsure": return [...asked, ["warn", "Payment sent, no clear answer"], ["warn", "Check BaseScan before retrying"]];
      default: return [["bad", "The call failed"], ...nothingPaid];
    }
  }

  function drawCall(call) {
    el("app").textContent = call ? appName(call.app) : "";
    el("doing").textContent = call ? (call.step === "done" ? "used NGT Chain" : "is using NGT Chain") : "Waiting for the next call";
    el("host").textContent = call && call.host ? call.host : "";
    el("steps").replaceChildren(...(call ? stepsOf(call) : []).map(([state, text]) => {
      const li = document.createElement("li");
      li.className = state;
      li.textContent = text;
      return li;
    }));
  }

  function drawStatus(active) {
    el("live").className = "row " + (paused ? "paused" : active ? "on" : "");
    el("liveText").textContent = paused ? "Paused" : active ? "Live" : "Ready";
    el("pause").textContent = paused ? "Resume spending" : "Pause spending";
  }

  const number = (bucket) => (bucket[metric] === null ? null : Number(bucket[metric]) || 0);
  function reading(bucket) {
    if (metric === "calls") return bucket.calls + (bucket.calls === 1 ? " call" : " calls");
    if (metric === "worked") return bucket.worked === null ? "No calls" : bucket.worked + "% worked";
    return bucket[metric] + " " + metric.toUpperCase();
  }
  function whenText(i, count) {
    const back = count - 1 - i;
    if (range === "day") return back === 0 ? "this hour" : back + " h ago";
    return back === 0 ? "today" : back === 1 ? "yesterday" : back + " days ago";
  }

  // Drawn at the real width, so the dot stays round at any window size.
  let width = 224;
  function drawGraph() {
    if (!perf) return;
    width = el("graph").clientWidth || width;
    el("graph").setAttribute("viewBox", "0 0 " + width + " 84");
    const buckets = perf[range];
    const last = buckets.length - 1;
    index = Math.max(0, Math.min(last, index));
    const top = metric === "worked" ? 100 : Math.max(...buckets.map(number)) || 1;
    const x = (i) => 6 + (i * (width - 12)) / last;
    const y = (v) => 78 - (v / top) * 70;
    // Hours or days without calls have no share that worked, so the line skips them.
    const points = buckets.map((b, i) => [i, number(b)]).filter(([, v]) => v !== null);
    const path = points.map(([i, v], n) => (n ? "L" : "M") + x(i).toFixed(1) + " " + y(v).toFixed(1)).join("");
    el("line").setAttribute("d", path);
    el("area").setAttribute("d", points.length ? path + "L" + x(points[points.length - 1][0]) + " 84L" + x(points[0][0]) + " 84Z" : "");
    el("cursor").setAttribute("x1", x(index));
    el("cursor").setAttribute("x2", x(index));
    const value = number(buckets[index]);
    el("dot").setAttribute("r", value === null ? "0" : "4.5");
    el("dot").setAttribute("cx", x(index));
    el("dot").setAttribute("cy", y(value || 0));
    el("value").textContent = reading(buckets[index]);
    el("when").textContent = whenText(index, buckets.length);
    el("slide").max = last;
    el("slide").value = index;
    el("slide").setAttribute("aria-valuetext", reading(buckets[index]) + ", " + whenText(index, buckets.length));
    el("graph").setAttribute("aria-label", "This " + range + ": latest " + reading(buckets[last]));
    for (const b of el("ranges").children) b.setAttribute("aria-pressed", String(b.dataset.key === range));
    for (const b of el("metrics").children) b.setAttribute("aria-pressed", String(b.dataset.key === metric));
  }

  async function loadPerformance() {
    const res = await fetch("/api/performance", { headers });
    if (res.ok) { perf = await res.json(); drawGraph(); }
  }

  async function poll() {
    try {
      const res = await fetch("/api/live", { headers });
      failures = 0;
      if (res.ok) {
        const state = await res.json();
        paused = state.paused === true;
        const running = state.calls.find((c) => c.step !== "done");
        const next = running || state.calls[0];
        if (next) shown = next;
        else if (shown && shown.step !== "done") shown = null;
        if (running) quietSince = Date.now();
        if (shown && shown.step === "done" && shown.id !== wasDone) {
          wasDone = shown.id;
          quietSince = Date.now();
          await loadPerformance();
        }
        drawCall(shown);
        drawStatus(Boolean(running));
      }
    } catch {
      // One missed answer is not the end; several mean the pop-up command was stopped.
      if (++failures >= 5) window.close();
    }
    if (!stay && Date.now() - quietSince > CLOSE_AFTER_MS) window.close();
    setTimeout(poll, 400);
  }

  for (const type of ["pointerdown", "keydown"]) addEventListener(type, () => { stay = true; });
  addEventListener("pointermove", () => { quietSince = Date.now(); });

  el("ranges").addEventListener("click", (e) => {
    if (!e.target.dataset.key || !perf) return;
    range = e.target.dataset.key;
    index = perf[range].length - 1;
    drawGraph();
  });
  el("metrics").addEventListener("click", (e) => {
    if (!e.target.dataset.key) return;
    metric = e.target.dataset.key;
    drawGraph();
  });
  el("slide").addEventListener("input", (e) => { index = Number(e.target.value); drawGraph(); });
  function slideTo(e) {
    const box = el("graph").getBoundingClientRect();
    const last = perf ? perf[range].length - 1 : 0;
    index = Math.round(((e.clientX - box.left - 6) / (box.width - 12)) * last);
    drawGraph();
  }
  el("graph").addEventListener("pointerdown", (e) => { el("graph").setPointerCapture(e.pointerId); slideTo(e); });
  el("graph").addEventListener("pointermove", (e) => { if (e.buttons) slideTo(e); });
  el("pause").addEventListener("click", async () => {
    await fetch(paused ? "/api/resume" : "/api/pause", { method: "POST", headers });
  });

  function say(text, isError, where = "message") {
    el(where).className = isError ? "say error" : "say";
    el(where).textContent = text;
  }
  // The server only ever sends sites back, never a key.
  function drawKeys(keys) {
    el("saved").replaceChildren(...keys.map(({ host }) => {
      const li = document.createElement("li");
      const name = document.createElement("span");
      name.textContent = host + "  \u2022\u2022\u2022\u2022";
      name.title = host;
      const remove = document.createElement("button");
      remove.type = "button";
      remove.textContent = "Remove";
      remove.setAttribute("aria-label", "Remove the key for " + host);
      remove.addEventListener("click", () => sendKey("/api/keys/remove", { site: host }, "Removed."));
      li.append(name, remove);
      return li;
    }));
  }
  async function sendKey(path, body, done) {
    el("saveKey").disabled = true;
    say("Working...", false);
    try {
      const res = await fetch(path, { method: "POST", headers, body: JSON.stringify(body) });
      const reply = await res.json();
      if (res.ok) drawKeys(reply.keys);
      say(res.ok ? done : reply.error + ".", !res.ok);
      return res.ok;
    } catch {
      say("The key was not saved.", true);
      return false;
    } finally {
      el("saveKey").disabled = false;
    }
  }
  function showKeys(on) {
    el("keys").hidden = !on;
    el("main").hidden = on;
    el("secret").value = "";
    say("", false);
  }
  el("openKeys").addEventListener("click", async () => {
    showKeys(true);
    el("site").focus();
    const res = await fetch("/api/keys", { headers });
    if (res.ok) drawKeys((await res.json()).keys);
    else say("The saved keys cannot be read.", true);
  });
  el("closeKeys").addEventListener("click", () => { showKeys(false); el("openKeys").focus(); });
  el("saveKey").addEventListener("click", async () => {
    const value = el("secret").value;
    // Cleared before anything else, so the key is not left on the screen.
    el("secret").value = "";
    if (await sendKey("/api/keys", { site: el("site").value, kind: el("kind").value, value }, "Saved. It stays hidden from now on.")) el("site").value = "";
  });

  // Read again while the screen is open, so money that arrives shows up.
  async function loadFund() {
    if (el("fund").hidden) return;
    try {
      const res = await fetch("/api/fund", { headers });
      const reply = await res.json();
      el("sendFund").disabled = !res.ok;
      if (res.ok) {
        el("wallet").textContent = reply.wallet;
        if (reply.usdc !== null) el("held").textContent = reply.usdc + " USDC";
      } else say(reply.error + ".", true, "fundMessage");
    } catch {}
  }
  setInterval(loadFund, 15000);
  el("openFund").addEventListener("click", () => {
    el("main").hidden = true;
    el("fund").hidden = false;
    say("", false, "fundMessage");
    el("amount").focus();
    loadFund();
  });
  el("closeFund").addEventListener("click", () => {
    el("fund").hidden = true;
    el("main").hidden = false;
    drawGraph();
    el("openFund").focus();
  });
  el("sendFund").addEventListener("click", async () => {
    try {
      const res = await fetch("/api/fund", { method: "POST", headers, body: JSON.stringify({ amount: el("amount").value }) });
      const reply = await res.json();
      say(res.ok ? "Opened in your browser. Approve it in your wallet." : reply.error + ".", !res.ok, "fundMessage");
    } catch {
      say("The page could not be opened.", true, "fundMessage");
    }
  });

  addEventListener("resize", drawGraph);
  loadPerformance();
  poll();
</script>
</body>
</html>
`;
}
