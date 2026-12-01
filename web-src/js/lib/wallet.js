// Wallet: EIP-6963 discovery (first announced wallet wins), window.ethereum fallback, chain 4663 switch/add pointing
// at the same-origin /rpc, send + wait for receipt. State is shared through `wallet` and a "wallet" window event.
import { $, toast, short } from "./site.js";

export const CHAIN_ID = 4663;
export const wallet = { provider: null, account: null, chainId: null };
const found = [];
window.addEventListener("eip6963:announceProvider", (e) => found.push(e.detail));
window.dispatchEvent(new Event("eip6963:requestProvider"));

function pick() {
  return found[0]?.provider || window.ethereum || null;
}

function emit() {
  const b = $("#connect");
  if (b) b.textContent = wallet.account ? short(wallet.account) : "Connect";
  window.dispatchEvent(new CustomEvent("wallet", { detail: { ...wallet } }));
}

export async function connect() {
  const p = pick();
  if (!p) throw new Error("No wallet found. Install a browser wallet or open this page in your wallet's browser.");
  const [a] = await p.request({ method: "eth_requestAccounts" });
  wallet.provider = p;
  wallet.account = a;
  wallet.chainId = parseInt(await p.request({ method: "eth_chainId" }), 16);
  p.on?.("accountsChanged", (x) => { wallet.account = x[0] || null; emit(); });
  p.on?.("chainChanged", (c) => { wallet.chainId = parseInt(c, 16); emit(); });
  emit();
  return a;
}

export async function ensureChain() {
  if (wallet.chainId === CHAIN_ID) return;
  const hex = "0x" + CHAIN_ID.toString(16);
  try {
    await wallet.provider.request({ method: "wallet_switchEthereumChain", params: [{ chainId: hex }] });
  } catch (e) {
    if (e.code !== 4902 && !/Unrecognized|not added/i.test(e.message)) throw e;
    await wallet.provider.request({ method: "wallet_addEthereumChain", params: [{ chainId: hex, chainName: "Robinhood Chain (Clapper local fork)", nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 }, rpcUrls: [location.origin + "/rpc"] }] });
  }
  wallet.chainId = CHAIN_ID;
}

/** Clapper is not on mainnet yet. Refuse to send unless the wallet's own RPC sees the Clapper contracts, so a wallet
 * that points chain 4663 at the live network can never send a real transaction from this build. */
async function ensureFork() {
  const c = await fetch("/api/v1/contracts").then((r) => r.json());
  const code = await wallet.provider.request({ method: "eth_getCode", params: [c.data.ClapperMarkets.address, "latest"] });
  if (!code || code === "0x") throw new Error("Your wallet points chain 4663 at the live network. Set its RPC to " + location.origin + "/rpc to use the local fork.");
}

async function receipt(hash) {
  for (let i = 0; i < 240; i++) {
    const r = await fetch("/rpc", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_getTransactionReceipt", params: [hash] }) }).then((x) => x.json());
    if (r.result) return r.result;
    await new Promise((t) => setTimeout(t, 500));
  }
  throw new Error("No receipt yet. Check the transaction in your wallet.");
}

/** Send a transaction from the connected wallet; resolves with the receipt, throws if it reverted. */
export async function sendTx(to, data, label) {
  if (!wallet.account) await connect();
  await ensureChain();
  await ensureFork();
  toast(`${label}: confirm in your wallet`);
  const hash = await wallet.provider.request({ method: "eth_sendTransaction", params: [{ from: wallet.account, to, data }] });
  toast(`${label}: sent, waiting for the block`);
  const r = await receipt(hash);
  if (r.status !== "0x1") throw new Error(`${label} reverted on chain`);
  toast(`${label}: done`);
  return r;
}

export function initConnect() {
  const b = $("#connect");
  b?.addEventListener("click", () => connect().catch((e) => toast(e.message, true)));
  // reconnect silently if the wallet already authorised this site
  const p = pick();
  p?.request({ method: "eth_accounts" }).then(async (a) => {
    if (!a?.[0]) return;
    wallet.provider = p;
    wallet.account = a[0];
    wallet.chainId = parseInt(await p.request({ method: "eth_chainId" }), 16);
    emit();
  }).catch(() => {});
}
