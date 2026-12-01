// The SDK. Reads come from the Clapper API, writes go through a raw signed transaction to the same server's /rpc.
import { parseUsdg, quote as quoteMath } from "./math.js";

export const DEFAULT_URL = "http://127.0.0.1:5360";
const CHAIN_ID = 4663;
const fn = (name, inputs, outputs = [], stateMutability = "nonpayable") => ({ type: "function", name, stateMutability, inputs: inputs.map((type) => ({ type, name: "" })), outputs: outputs.map((type) => ({ type, name: "" })) });
const ERRORS = ["Locked", "MarketClosed", "StakeTooSmall", "NothingToClaim", "AlreadyClaimed"].map((name) => ({ type: "error", name, inputs: [] }));
const ABI = [fn("stake", ["uint256", "bool", "uint256"]), fn("claim", ["uint256"]), fn("approve", ["address", "uint256"], ["bool"]), fn("allowance", ["address", "address"], ["uint256"], "view")];

/** createClapper({ url, privateKey }). privateKey is only needed to send a stake or a claim. */
export function createClapper({ url = DEFAULT_URL, privateKey } = {}) {
  const base = url.replace(/\/+$/, "");
  async function get(path) {
    let r;
    try { r = await fetch(base + "/api/v1" + path); } catch { throw new Error(`no answer from ${base}. Start the site or set CLAPPER_URL.`); }
    const j = await r.json().catch(() => { throw new Error(`${base} did not answer with JSON`); });
    if (!j.ok) throw new Error(j.error || "request failed");
    return j.data;
  }
  let rid = 0;
  async function rpc(method, params = []) {
    const r = await fetch(base + "/rpc", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: ++rid, method, params }) });
    const j = await r.json();
    if (j.error) throw Object.assign(new Error(j.error.message), { data: j.error.data });
    return j.result;
  }
  async function account() {
    if (!privateKey) throw new Error("set CLAPPER_PRIVATE_KEY to sign. Use a throwaway key.");
    const { privateKeyToAccount } = await import("viem/accounts");
    return privateKeyToAccount(privateKey.startsWith("0x") ? privateKey : "0x" + privateKey);
  }
  async function write(acc, to, functionName, args) {
    const { encodeFunctionData, decodeErrorResult } = await import("viem");
    const data = encodeFunctionData({ abi: ABI, functionName, args });
    let gas;
    try { gas = BigInt(await rpc("eth_estimateGas", [{ from: acc.address, to, data }])); } catch (e) {
      let name = "";
      try { name = decodeErrorResult({ abi: ERRORS, data: e.data }).errorName; } catch { /* not one of ours */ }
      throw new Error(name ? `the contract refused: ${name}` : e.message);
    }
    const [nonce, price, chain] = await Promise.all([rpc("eth_getTransactionCount", [acc.address, "pending"]), rpc("eth_gasPrice"), rpc("eth_chainId")]);
    if (Number(chain) !== CHAIN_ID) throw new Error(`expected chain ${CHAIN_ID}, got ${Number(chain)}`);
    const raw = await acc.signTransaction({ chainId: CHAIN_ID, type: "eip1559", to, data, nonce: Number(nonce), gas: (gas * 13n) / 10n, maxFeePerGas: BigInt(price) * 2n, maxPriorityFeePerGas: 0n });
    const hash = await rpc("eth_sendRawTransaction", [raw]);
    for (let i = 0; i < 120; i++) {
      const rc = await rpc("eth_getTransactionReceipt", [hash]);
      if (rc && rc.status !== "0x1") throw new Error(`${functionName} reverted: ${hash}`);
      if (rc) return hash;
      await new Promise((t) => setTimeout(t, 500));
    }
    throw new Error(`no receipt for ${hash} after 60 s`);
  }
  /** Nothing is signed unless the Clapper contracts exist on the chain behind this URL. */
  async function target() {
    const c = await get("/contracts");
    const code = await rpc("eth_getCode", [c.ClapperMarkets.address, "latest"]);
    if (!code || code === "0x") throw new Error("the Clapper contracts are not on the chain behind this URL");
    return c;
  }

  const client = {
    url: base,
    get,
    markets: ({ open = false, symbol, kind, asset } = {}) => get("/markets?" + new URLSearchParams(Object.entries({ state: open ? "open" : "", symbol, kind, asset }).filter(([, v]) => v))),
    async market(id) {
      if (!/^\d+$/.test(String(id))) throw new Error(`not a market id: ${id}`);
      return get(`/markets/${id}`);
    },
    feeds: () => get("/feeds"),
    status: () => get("/status"),
    activity: (limit = 20) => get(`/activity?limit=${limit}`),
    async portfolio(address) {
      if (!/^0x[0-9a-fA-F]{40}$/.test(address || "")) throw new Error(`not an address: ${address}`);
      return get(`/positions/${address}`);
    },
    /** amount is a string like "12.5", or 6-decimal units as a bigint. */
    async quote(id, yes, amount) {
      const units = typeof amount === "bigint" ? amount : parseUsdg(amount), market = await client.market(id);
      return { market, yes, amount: units, ...quoteMath(market, yes, units) };
    },
    /** Dry run unless send is true. */
    async stake(id, yes, amount, { send = false } = {}) {
      const q = await client.quote(id, yes, amount);
      if (q.market.phase !== "open") throw new Error(`market #${id} is ${q.market.phase}, staking is over`);
      if (q.amount < 100000n) throw new Error("the minimum stake is 0.10 USDG");
      if (!send) return { ...q, sent: false };
      const acc = await account(), c = await target(), mk = c.ClapperMarkets.address;
      const { encodeFunctionData } = await import("viem");
      const cur = await rpc("eth_call", [{ to: c.usdg, data: encodeFunctionData({ abi: ABI, functionName: "allowance", args: [acc.address, mk] }) }, "latest"]);
      const approveTx = BigInt(cur) < q.amount ? await write(acc, c.usdg, "approve", [mk, q.amount]) : null;
      return { ...q, sent: true, from: acc.address, approveTx, tx: await write(acc, mk, "stake", [BigInt(id), yes, q.amount]) };
    },
    /** Dry run unless send is true. */
    async claim(id, { send = false, address } = {}) {
      const who = address || (await account()).address;
      const pos = (await client.portfolio(who)).find((p) => p.id === Number(id));
      if (!pos) throw new Error(`${who} has no stake on market #${id}`);
      if (pos.claimed) throw new Error(`market #${id} is already claimed`);
      if (pos.claimable === "0") throw new Error(`nothing to claim on market #${id} (${pos.phase})`);
      if (!send) return { ...pos, sent: false };
      const acc = await account(), c = await target();
      return { ...pos, sent: true, tx: await write(acc, c.ClapperMarkets.address, "claim", [BigInt(id)]) };
    },
    /** Async iterator over the event stream: { type, event, args, ... }. Ends when the signal aborts. */
    async *events({ signal } = {}) {
      const r = await fetch(base + "/api/v1/events", { signal });
      const dec = new TextDecoder();
      let buf = "";
      for await (const chunk of r.body) {
        buf += dec.decode(chunk, { stream: true });
        for (let k; (k = buf.indexOf("\n\n")) >= 0; ) {
          const part = buf.slice(0, k);
          buf = buf.slice(k + 2);
          const type = /^event: (.+)$/m.exec(part)?.[1], data = /^data: (.+)$/m.exec(part)?.[1];
          if (type && data) yield { type, ...JSON.parse(data) };
        }
      }
    },
  };
  return client;
}
