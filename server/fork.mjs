// The local fork of Robinhood Chain mainnet (anvil on 127.0.0.1:8560). Everything that writes goes through here, and
// it refuses any RPC that is not the local fork. Every write is appended to data/journal.jsonl with its block time so
// the fork can be rebuilt on a newer mainnet block (refresh) and pick up Chainlink rounds published since: anvil_reset
// to the new block, then replay the journal in order with anvil_setTime rewinding the clock to each entry's time.
import fs from "node:fs";
import path from "node:path";
import { decodeFunctionData, encodeFunctionData, keccak256, parseTransaction, toHex, pad, numberToHex } from "viem";
import { ABI, BYTECODE, FEED_ABI } from "./abi.mjs";

export const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1")), "..");
export const DATA = process.env.CLAPPER_DATA || path.join(ROOT, "data"); // the end-to-end test uses its own folder
export const FORK_URL = process.env.FORK_URL || "http://127.0.0.1:8560";
export const MAINNET_PROXY = process.env.MAINNET_PROXY || "http://127.0.0.1:8561";
export const JOURNAL = path.join(DATA, "journal.jsonl");
export const DEPLOY_FILE = process.env.CLAPPER_DATA ? path.join(DATA, "fork.json") : path.join(ROOT, "config", "fork.json");
export const USDG = "0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168";
export const ROUTER = "0xCaf681a66D020601342297493863E78C959E5cb2";

// Fork-only actors: deterministic addresses that do not exist on mainnet (auto-impersonated by anvil).
const actor = (label) => ("0x" + keccak256(toHex("clapper.fork." + label)).slice(-40));
export const DEPLOYER = actor("deployer");
export const KEEPER = actor("keeper");
export const STAKERS = ["a", "b", "c", "d", "e"].map((l) => actor("staker." + l));

if (!/^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(FORK_URL)) throw new Error("FORK_URL must be a local anvil fork");
fs.mkdirSync(DATA, { recursive: true });

let id = 0;
export async function rpc(method, params = [], url = FORK_URL) {
  const r = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: ++id, method, params }) });
  const j = await r.json();
  if (j.error) {
    const e = new Error(j.error.message || "rpc error");
    e.code = j.error.code;
    e.data = j.error.data;
    throw e;
  }
  return j.result;
}

export const now = async () => Number((await rpc("eth_getBlockByNumber", ["latest", false])).timestamp);

// ------------------------------------------------------------------ journal
let replaying = false;
export function journal(entry) {
  if (replaying) return;
  fs.appendFileSync(JOURNAL, JSON.stringify(entry) + "\n");
}
export function readJournal() {
  if (!fs.existsSync(JOURNAL)) return [];
  return fs.readFileSync(JOURNAL, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
}

// ------------------------------------------------------------------ writes
async function waitReceipt(hash) {
  for (let i = 0; i < 200; i++) {
    const r = await rpc("eth_getTransactionReceipt", [hash]);
    if (r) return r;
    await new Promise((t) => setTimeout(t, 50));
  }
  throw new Error("no receipt for " + hash);
}

/** Send from a fork actor (auto-impersonated). Returns the receipt; throws on revert. */
export async function send(from, to, data, { value = 0n, label = "" } = {}) {
  const ts = await now();
  const tx = { from, to: to || undefined, data, value: numberToHex(value), gas: numberToHex(8_000_000n) };
  const hash = await rpc("eth_sendTransaction", [tx]);
  const rc = await waitReceipt(hash);
  journal({ op: "send", ts, tx, label });
  if (rc.status !== "0x1") throw new Error(`fork tx reverted: ${label || data.slice(0, 10)}`);
  return rc;
}

export const call = async (to, abi, functionName, args = []) => {
  const { decodeFunctionResult } = await import("viem");
  const data = await rpc("eth_call", [{ to, data: encodeFunctionData({ abi, functionName, args }) }, "latest"]);
  return decodeFunctionResult({ abi, functionName, data });
};

export async function write(from, to, abi, functionName, args, label) {
  return send(from, to, encodeFunctionData({ abi, functionName, args }), { label: label || functionName });
}

/** Move the fork clock (forward or back). Journaled so replays keep the same order of time. */
export async function setTime(ts) {
  await rpc("anvil_setTime", [ts]);
  await rpc("evm_mine", []);
  journal({ op: "time", ts });
}

/** Fork faucet: ETH for gas + USDG written straight into the token's balance slot. Fork only. */
let balanceSlot = null;
export async function findUsdgSlot() {
  if (balanceSlot !== null) return balanceSlot;
  const probe = "0x00000000000000000000000000000000c1a99e01";
  const { parseAbi, decodeFunctionResult } = await import("viem");
  const erc = parseAbi(["function balanceOf(address) view returns (uint256)"]);
  for (let slot = 0; slot < 256; slot++) {
    const key = keccak256(("0x" + pad(probe).slice(2) + pad(numberToHex(slot)).slice(2)));
    const before = await rpc("eth_getStorageAt", [USDG, key, "latest"]);
    await rpc("anvil_setStorageAt", [USDG, key, pad(numberToHex(123456789n))]);
    const bal = decodeFunctionResult({ abi: erc, functionName: "balanceOf", data: await rpc("eth_call", [{ to: USDG, data: encodeFunctionData({ abi: erc, functionName: "balanceOf", args: [probe] }) }, "latest"]) });
    await rpc("anvil_setStorageAt", [USDG, key, before]);
    if (bal === 123456789n) return (balanceSlot = slot);
  }
  throw new Error("USDG balance slot not found");
}

export async function faucet(to, usdg = 1_000_000_000n, eth = 10n ** 18n) {
  const slot = await findUsdgSlot();
  const key = keccak256(("0x" + pad(to).slice(2) + pad(numberToHex(slot)).slice(2)));
  const cur = BigInt(await rpc("eth_getStorageAt", [USDG, key, "latest"]));
  await rpc("anvil_setStorageAt", [USDG, key, pad(numberToHex(cur + usdg))]);
  await rpc("anvil_setBalance", [to, numberToHex(eth)]);
  journal({ op: "faucet", ts: await now(), to, usdg: usdg.toString(), eth: eth.toString() });
}

// ------------------------------------------------------------------ deploy
export async function deploy(feeds) {
  await rpc("anvil_setBalance", [DEPLOYER, numberToHex(10n ** 20n)]);
  await rpc("anvil_setBalance", [KEEPER, numberToHex(10n ** 20n)]);
  journal({ op: "fund", ts: await now(), who: [DEPLOYER, KEEPER] });
  const { encodeDeployData } = await import("viem");
  const r1 = await send(DEPLOYER, null, encodeDeployData({ abi: ABI.reserve, bytecode: BYTECODE.reserve, args: [USDG, ROUTER] }), { label: "deploy ClapperFeeReserve" });
  const r2 = await send(DEPLOYER, null, encodeDeployData({ abi: ABI.markets, bytecode: BYTECODE.markets, args: [USDG, r1.contractAddress, feeds] }), { label: "deploy ClapperMarkets" });
  const out = {
    network: "local fork of Robinhood Chain mainnet (anvil)", chainId: 4663, rpc: FORK_URL,
    deployer: DEPLOYER, keeper: KEEPER,
    ClapperFeeReserve: { address: r1.contractAddress, tx: r1.transactionHash, block: Number(BigInt(r1.blockNumber)) },
    ClapperMarkets: { address: r2.contractAddress, tx: r2.transactionHash, block: Number(BigInt(r2.blockNumber)) },
    usdg: USDG, router: ROUTER, feeds, deployedAt: await now(),
  };
  fs.writeFileSync(DEPLOY_FILE, JSON.stringify(out, null, 2));
  return out;
}

export function deployment() {
  return fs.existsSync(DEPLOY_FILE) ? JSON.parse(fs.readFileSync(DEPLOY_FILE, "utf8")) : null;
}

export const FORK_STATE = path.join(DATA, "fork-state.json");
export function writeForkState(o) { fs.writeFileSync(FORK_STATE, JSON.stringify({ ...readForkState(), ...o }, null, 2)); }
export function readForkState() { return fs.existsSync(FORK_STATE) ? JSON.parse(fs.readFileSync(FORK_STATE, "utf8")) : {}; }

/** A MOVE_UP create names the round that was current on the OLD fork. The new fork can hold a later round published
 * before that moment, which the contract rejects (and every later market id would shift). Replay it one second before
 * that later round, so the same round, open price and id come back. */
async function replayTime(e) {
  let to = e.tx?.to, data = e.tx?.data;
  if (e.op === "raw") ({ to, data } = parseTransaction(e.raw));
  if (!to || to.toLowerCase() !== deployment()?.ClapperMarkets.address.toLowerCase()) return e.ts;
  const { functionName, args } = decodeFunctionData({ abi: ABI.markets, data });
  if (functionName !== "createMarket" || Number(args[1]) !== 1) return e.ts;
  try {
    const next = await call(args[0], FEED_ABI, "getRoundData", [args[2] + 1n]);
    const at = Number(next[3]);
    return at && at <= e.ts + 5 ? at - 1 : e.ts;
  } catch { return e.ts; }
}

// ------------------------------------------------------------------ refresh (re-fork + replay)
/** Re-fork at the newest mainnet block and replay the journal. Returns { block, entries }. */
export async function refresh(log = () => {}) {
  const entries = readJournal();
  const block = Number(await rpc("eth_blockNumber", [], MAINNET_PROXY));
  await rpc("anvil_reset", [{ forking: { jsonRpcUrl: MAINNET_PROXY, blockNumber: block } }]);
  const wall = Math.floor(Date.now() / 1000);
  replaying = true;
  try {
    for (const e of entries) {
      const at = e.op === "send" || e.op === "raw" ? await replayTime(e).catch(() => e.ts) : e.ts;
      if (at) await rpc("anvil_setTime", [at]);
      if (e.op === "fund") for (const w of e.who) await rpc("anvil_setBalance", [w, numberToHex(10n ** 20n)]);
      else if (e.op === "faucet") await faucet(e.to, BigInt(e.usdg), BigInt(e.eth));
      else if (e.op === "time") await rpc("evm_mine", []);
      else if (e.op === "send") {
        await rpc("anvil_setNextBlockBaseFeePerGas", ["0x0"]);
        const hash = await rpc("eth_sendTransaction", [{ ...e.tx, gasPrice: undefined, maxFeePerGas: undefined, maxPriorityFeePerGas: undefined }]);
        const rc = await waitReceipt(hash);
        if (rc.status !== "0x1") log(`replay: ${e.label || "tx"} reverted on the new fork`);
      } else if (e.op === "raw") {
        try { await waitReceipt(await rpc("eth_sendRawTransaction", [e.raw])); } catch (err) { log(`replay raw failed: ${err.message}`); }
      }
    }
  } finally {
    replaying = false;
  }
  await rpc("anvil_setTime", [Math.max(wall, (await now()) + 1)]);
  await rpc("evm_mine", []);
  writeForkState({ forkBlock: block, refreshedAt: wall, replayed: entries.length });
  log(`refreshed fork at mainnet block ${block}, replayed ${entries.length} journal entries`);
  return { block, entries: entries.length };
}
