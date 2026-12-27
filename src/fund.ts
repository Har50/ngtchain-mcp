import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { ASSETS, NGT_CONTRACT_ADDRESS } from "@ngtchain/client";
import { createPublicClient, encodeFunctionData, erc20Abi, formatUnits, http } from "viem";
import { base } from "viem/chains";

const BASE_CHAIN_ID = "0x2105";
/** Offered to a wallet that does not know Base yet. */
const BASE_NETWORK = {
  chainId: BASE_CHAIN_ID,
  chainName: "Base",
  nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
  rpcUrls: ["https://mainnet.base.org"],
  blockExplorerUrls: ["https://basescan.org"],
};

export type FundAsset = "NGT" | "USDC";
const TOKENS: Record<FundAsset, { address: `0x${string}`; decimals: number }> = {
  NGT: { address: NGT_CONTRACT_ADDRESS, decimals: 18 },
  USDC: { address: ASSETS["eip155:8453"].USDC.address, decimals: 6 },
};

/** Calldata for a token transfer(to, amount). Built here so the page cannot change the recipient or amount. */
export function transferData(to: `0x${string}`, amount: bigint): `0x${string}` {
  return encodeFunctionData({ abi: erc20Abi, functionName: "transfer", args: [to, amount] });
}

/** A page with no external resources; its only job is to hand one prepared transfer to the browser wallet. */
export function fundingPage(to: `0x${string}`, amount: bigint, nonce: string, asset: FundAsset = "NGT"): string {
  const token = TOKENS[asset];
  const tx = { to: token.address, data: transferData(to, amount), value: "0x0" };
  const shown = `${formatUnits(amount, token.decimals)} ${asset}`;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Fund your agent wallet</title>
<style nonce="${nonce}">
  body { font-family: system-ui, sans-serif; background: #0f172a; color: #e2e8f0; display: grid; place-items: center; min-height: 100vh; margin: 0; }
  main { background: #1e293b; padding: 2rem; border-radius: 8px; max-width: 28rem; }
  code { display: block; background: #020617; padding: .5rem; margin: .75rem 0; word-break: break-all; }
  button { width: 100%; margin-bottom: .5rem; padding: .9rem; border: 0; border-radius: 6px; background: #2563eb; color: #fff; font-weight: 600; cursor: pointer; }
  button:disabled { background: #475569; cursor: default; }
  #status { margin-top: 1rem; color: #94a3b8; }
  a { color: #93c5fd; }
</style>
</head>
<body>
<main>
  <h2>Fund your agent wallet</h2>
  <p>Send <strong>${shown}</strong> on Base to your agent wallet:</p>
  <code>${to}</code>
  <div id="wallets"><button id="send">Send ${shown} with my browser wallet</button></div>
  <p id="status">Or send it from any wallet. Nothing moves until you confirm in your wallet.</p>
</main>
<script nonce="${nonce}">
  const TX = ${JSON.stringify(tx)};
  const SHOWN = ${JSON.stringify(shown)};
  const NETWORK = ${JSON.stringify(BASE_NETWORK)};
  const BASE = NETWORK.chainId;
  const wallets = document.getElementById("wallets");
  const status = document.getElementById("status");
  const enable = (on) => { for (const b of wallets.children) b.disabled = !on; };
  document.getElementById("send").onclick = () => send(window.ethereum);

  // Installed wallets announce themselves (EIP-6963), so the user picks one instead of whichever answers first.
  const found = new Map();
  let busy = false;
  addEventListener("eip6963:announceProvider", ({ detail }) => {
    if (busy || !detail || !detail.info || !detail.provider || found.has(detail.info.uuid)) return;
    found.set(detail.info.uuid, detail.provider);
    const choice = document.createElement("button");
    choice.textContent = "Send " + SHOWN + " with " + String(detail.info.name).slice(0, 40);
    choice.onclick = () => send(detail.provider);
    if (found.size === 1) wallets.replaceChildren(choice);
    else wallets.append(choice);
  });
  dispatchEvent(new Event("eip6963:requestProvider"));

  async function toBase(eth) {
    try {
      await eth.request({ method: "wallet_switchEthereumChain", params: [{ chainId: BASE }] });
    } catch (err) {
      // 4902: this wallet has not been told about Base yet.
      if (!err || err.code !== 4902) throw err;
      await eth.request({ method: "wallet_addEthereumChain", params: [NETWORK] });
    }
  }

  async function send(eth) {
    if (!eth) { status.textContent = "No browser wallet found. Send it to the address above from any wallet."; return; }
    busy = true;
    enable(false);
    try {
      const [from] = await eth.request({ method: "eth_requestAccounts" });
      if ((await eth.request({ method: "eth_chainId" })) !== BASE) {
        status.textContent = "Switching your wallet to Base...";
        await toBase(eth);
        if ((await eth.request({ method: "eth_chainId" })) !== BASE) throw new Error("your wallet is not on Base");
      }
      status.textContent = "Confirm the transfer in your wallet.";
      const hash = await eth.request({ method: "eth_sendTransaction", params: [{ ...TX, from }] });
      const link = document.createElement("a");
      link.href = "https://basescan.org/tx/" + hash;
      link.target = "_blank";
      link.rel = "noopener";
      link.textContent = "View on Basescan";
      status.replaceChildren("Sent. You can close this page. ", link);
    } catch (err) {
      status.textContent = "Not sent: " + (err && err.message ? err.message : String(err));
      busy = false;
      enable(true);
    }
  }
</script>
</body>
</html>
`;
}

/** Serves the funding page on 127.0.0.1 at a free port. */
export async function startFundingServer(
  to: `0x${string}`,
  amount: bigint,
  asset: FundAsset = "NGT",
): Promise<{ url: string; close: () => void }> {
  const nonce = randomBytes(16).toString("base64");
  const page = fundingPage(to, amount, nonce, asset);
  const server = createServer((req, res) => {
    if (req.method !== "GET" || req.url !== "/") {
      res.writeHead(404).end();
      return;
    }
    res.writeHead(200, {
      "content-type": "text/html; charset=utf-8",
      "content-security-policy": `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
    });
    res.end(page);
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const { port } = server.address() as AddressInfo;
  return { url: `http://127.0.0.1:${port}/`, close: () => server.close() };
}

export function openBrowser(url: string): void {
  const [command, args] =
    process.platform === "win32"
      ? ["cmd", ["/c", "start", "", url]]
      : process.platform === "darwin"
        ? ["open", [url]]
        : ["xdg-open", [url]];
  try {
    const child = spawn(command, args, { stdio: "ignore", detached: true, windowsHide: true });
    child.on("error", () => {});
    child.unref();
  } catch {
    // The URL is printed too, so a missing opener is not fatal.
  }
}

const client = createPublicClient({ chain: base, transport: http(process.env.BASE_RPC_URL) });

export function ngtBalance(address: `0x${string}`): Promise<bigint> {
  return client.readContract({ address: NGT_CONTRACT_ADDRESS, abi: erc20Abi, functionName: "balanceOf", args: [address] });
}

/** USDC on Base, in its 6-decimal base units. */
export function usdcBalance(address: `0x${string}`): Promise<bigint> {
  return client.readContract({ address: ASSETS["eip155:8453"].USDC.address, abi: erc20Abi, functionName: "balanceOf", args: [address] });
}

/** Polls until the balance reaches `target`; resolves null if `stop` settles first or after 15 minutes. */
export async function waitForBalance(address: `0x${string}`, target: bigint, stop: Promise<unknown>): Promise<bigint | null> {
  let stopped = false;
  stop.then(
    () => (stopped = true),
    () => (stopped = true),
  );
  const deadline = Date.now() + 15 * 60_000;
  while (!stopped && Date.now() < deadline) {
    try {
      const balance = await ngtBalance(address);
      if (balance >= target) return balance;
    } catch {
      // Public RPCs rate-limit; try again on the next tick.
    }
    await Promise.race([new Promise((r) => setTimeout(r, 4000)), stop.catch(() => {})]);
  }
  return null;
}
