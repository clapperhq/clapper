// Read/write helpers over the same-origin /rpc (the local fork). ABI encoding via a small viem subset.
import { encodeFunctionData, decodeFunctionResult, decodeErrorResult } from "viem";

let abiCache;
export async function abis() {
  abiCache ||= fetch("/abi.json").then((r) => r.json());
  return abiCache;
}

let rid = 0;
export async function rpc(method, params = []) {
  const r = await fetch("/rpc", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: ++rid, method, params }) });
  const j = await r.json();
  if (j.error) throw Object.assign(new Error(j.error.message), { data: j.error.data });
  return j.result;
}

export async function read(to, abi, functionName, args = []) {
  abi = abi.filter((x) => x.name === functionName); // only hash the one signature
  await new Promise((r) => setTimeout(r, 0)); // encoding several calls in a row stays in separate short tasks
  const data = await rpc("eth_call", [{ to, data: encodeFunctionData({ abi, functionName, args }) }, "latest"]);
  return decodeFunctionResult({ abi, functionName, data });
}

export { encodeFunctionData };

let contractsCache;
export async function contracts() {
  contractsCache ||= fetch("/api/v1/contracts").then((r) => r.json()).then((j) => j.data);
  return contractsCache;
}

// Contract errors in plain words. Anything not listed shows its Solidity name.
const WORDS = {
  Locked: "Staking on this market is locked.", MarketClosed: "This market is already closed.", StakeTooSmall: "The minimum stake is 0.10 USDG.",
  TooEarly: "It is too early to settle this one.", NotFirstRound: "That is not the first round after settle time.",
  BadTimes: "Lock must come before settle, and settle must be 1 hour to 35 days from now.", BadParams: "Check the strike, move or range values.",
  StaleOpenPrice: "The feed has no fresh round to open from.", NotCurrentRound: "The feed just published a new round. Try again.",
  NothingToClaim: "Nothing to claim here.", AlreadyClaimed: "Already claimed.", NotAllowedFeed: "That feed is not on the allowlist.",
};
/** Dry-run a write with eth_call first, so a wallet is never asked to sign something the contract would reject. */
export async function simulate(from, to, abi, functionName, args) {
  const data = encodeFunctionData({ abi, functionName, args });
  try {
    await rpc("eth_call", [{ from, to, data }, "latest"]);
  } catch (e) {
    let name = "";
    try { name = decodeErrorResult({ abi, data: e.data }).errorName; } catch {}
    throw new Error(WORDS[name] || (name ? "The contract refused: " + name : e.message));
  }
  return data;
}
