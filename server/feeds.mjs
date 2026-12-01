// The verified feed list (config/feeds.json), readers for a feed on the fork or on mainnet, and the live mainnet price
// poller behind the price tape and /api/v1/feeds.
import fs from "node:fs";
import path from "node:path";
import { encodeFunctionData, decodeFunctionResult } from "viem";
import { FEED_ABI } from "./abi.mjs";
import { ROOT, rpc as forkRpc } from "./fork.mjs";

export const FEEDS = JSON.parse(fs.readFileSync(path.join(ROOT, "config", "feeds.json"), "utf8"));
export const bySymbol = Object.fromEntries(FEEDS.feeds.map((f) => [f.symbol, f]));
export const byAddress = Object.fromEntries(FEEDS.feeds.map((f) => [f.address.toLowerCase(), f]));

/** A feed reader over any JSON-RPC function (fork or mainnet), in the shape rounds.mjs expects. */
export function feedReader(address, rpcFn) {
  const call = async (functionName, args = []) => decodeFunctionResult({
    abi: FEED_ABI, functionName,
    data: await rpcFn("eth_call", [{ to: address, data: encodeFunctionData({ abi: FEED_ABI, functionName, args }) }, "latest"]),
  });
  const shape = ([roundId, answer, , updatedAt]) => ({ roundId: BigInt(roundId), answer: BigInt(answer), updatedAt: Number(updatedAt) });
  return {
    latest: async () => shape(await call("latestRoundData")),
    round: async (rid) => {
      try {
        const r = shape(await call("getRoundData", [rid]));
        return r.updatedAt === 0 ? null : r;
      } catch {
        return null;
      }
    },
    prevPhaseLatest: async (phase) => {
      const agg = (await call("phaseAggregators", [phase]));
      if (/^0x0+$/.test(agg)) return null;
      return feedReader(agg, rpcFn).latest();
    },
  };
}

export const forkFeed = (address) => feedReader(address, (m, p) => forkRpc(m, p));

/** Polls latestRoundData for every verified feed on mainnet. */
export function createPrices({ mainnetRpc, intervalMs = 30_000 }) {
  const live = {}; // symbol -> { price, roundId, updatedAt, readAt }
  let lastError = "", lastPoll = 0;
  async function poll() {
    for (const f of FEEDS.feeds) {
      try {
        const r = await feedReader(f.address, mainnetRpc).latest();
        live[f.symbol] = { price: Number(r.answer) / 10 ** f.decimals, answer: r.answer.toString(), roundId: r.roundId.toString(), updatedAt: r.updatedAt, readAt: Math.floor(Date.now() / 1000) };
      } catch (e) {
        lastError = `${f.symbol}: ${String(e.message).slice(0, 100)}`;
      }
    }
    lastPoll = Math.floor(Date.now() / 1000);
  }
  return {
    live,
    poll,
    start() { poll(); setInterval(poll, intervalMs).unref(); },
    status: () => ({ lastPoll, lastError, count: Object.keys(live).length }),
  };
}
