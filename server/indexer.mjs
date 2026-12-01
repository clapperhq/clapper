// Reads ClapperMarkets events from the fork and keeps every market, its stake history and the settle record in
// memory. Emits each new event to listeners (the SSE stream). Rebuilds from the deploy block after a fork refresh.
import { decodeEventLog, encodeFunctionData, decodeFunctionResult } from "viem";
import { ABI } from "./abi.mjs";
import { rpc } from "./fork.mjs";
import { byAddress } from "./feeds.mjs";
import { odds } from "./payout.mjs";
import { fmtUtc } from "./schedule.mjs";

export const KINDS = ["ABOVE", "MOVE_UP", "RANGE"];
const STATES = ["OPEN", "SETTLED", "VOID"];
const VOID_REASONS = ["", "one-sided pool", "stale feed", "bad answer"];

const fmtPrice = (v, dec) => {
  const n = Number(BigInt(v)) / 10 ** dec;
  return n >= 1000 ? n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : n.toFixed(n >= 1 ? 2 : 4);
};

export function describe(m) {
  const f = byAddress[m.feed.toLowerCase()] || { symbol: "?", decimals: 8 };
  const d = f.decimals;
  const when = fmtUtc(m.settleTime);
  if (m.kind === 0) return { title: `${f.symbol} above ${fmtPrice(m.a, d)}`, question: `${f.symbol} at or above ${fmtPrice(m.a, d)} at ${when}?`, rule: `YES if the first Chainlink round at or after ${when} reads >= ${fmtPrice(m.a, d)}` };
  if (m.kind === 1) {
    const pct = (Number(m.b) / 100).toFixed(2).replace(/\.00$/, "");
    const thr = (BigInt(m.a) * (10000n + BigInt(m.b))) / 10000n;
    return { title: `${f.symbol} up ${pct}%`, question: `${f.symbol} up ${pct}% from ${fmtPrice(m.a, d)} by ${when}?`, rule: `YES if the settle round reads >= ${fmtPrice(thr, d)} (open ${fmtPrice(m.a, d)} + ${pct}%)` };
  }
  return { title: `${f.symbol} in ${fmtPrice(m.a, d)} to ${fmtPrice(m.b, d)}`, question: `${f.symbol} between ${fmtPrice(m.a, d)} and ${fmtPrice(m.b, d)} at ${when}?`, rule: `YES if ${fmtPrice(m.a, d)} <= settle price < ${fmtPrice(m.b, d)}` };
}

export function createIndexer({ address, fromBlock, onEvent = () => {} }) {
  const markets = new Map(); // id -> market view
  const events = []; // all decoded events, oldest first
  let next = fromBlock;
  let busy = false;
  let lastBlockTime = 0, lastBlock = 0, lastPoll = 0, lastError = "";

  async function readMarket(id) {
    const data = await rpc("eth_call", [{ to: address, data: encodeFunctionData({ abi: ABI.markets, functionName: "getMarket", args: [BigInt(id)] }) }, "latest"]);
    return decodeFunctionResult({ abi: ABI.markets, functionName: "getMarket", data });
  }

  function view(id, m, prev) {
    const f = byAddress[m.feed.toLowerCase()] || {};
    const base = prev || { id, history: [], stakes: 0, stakers: new Set(), createdTx: null, settleTx: null, createdBlock: null };
    return {
      ...base,
      id,
      feed: { symbol: f.symbol, asset: f.asset, address: m.feed, decimals: f.decimals, hours: f.hours, explorer: f.explorer },
      kind: KINDS[m.kind], kindId: Number(m.kind),
      ...describe({ feed: m.feed, kind: Number(m.kind), a: m.a, b: m.b, settleTime: Number(m.settleTime) }),
      a: m.a.toString(), b: m.b.toString(),
      createdAt: Number(m.createdAt), lockTime: Number(m.lockTime), settleTime: Number(m.settleTime),
      creator: m.creator, openRound: m.openRound.toString(),
      chainState: STATES[m.state], outcomeYes: m.outcomeYes, voidReason: VOID_REASONS[m.voidReason] || "",
      yesPool: m.yesPool.toString(), noPool: m.noPool.toString(), payoutPool: m.payoutPool.toString(), paidOut: m.paidOut.toString(),
      settlePrice: m.settlePrice.toString(), settleRound: m.settleRound.toString(), settleUpdatedAt: Number(m.settleUpdatedAt),
    };
  }

  async function poll() {
    if (busy) return;
    busy = true;
    try {
      const head = Number(await rpc("eth_blockNumber"));
      lastBlock = head;
      lastBlockTime = Number((await rpc("eth_getBlockByNumber", ["latest", false])).timestamp);
      lastPoll = Math.floor(Date.now() / 1000);
      if (head < next) return;
      const logs = await rpc("eth_getLogs", [{ address, fromBlock: "0x" + next.toString(16), toBlock: "0x" + head.toString(16) }]);
      const touched = new Set();
      const added = [];
      const blockTimes = new Map();
      for (const log of logs) {
        let ev;
        try { ev = decodeEventLog({ abi: ABI.markets, data: log.data, topics: log.topics }); } catch { continue; }
        const bn = Number(BigInt(log.blockNumber));
        if (!blockTimes.has(bn)) blockTimes.set(bn, Number((await rpc("eth_getBlockByNumber", [log.blockNumber, false])).timestamp));
        const args = Object.fromEntries(Object.entries(ev.args).map(([k, v]) => [k, typeof v === "bigint" ? v.toString() : v]));
        const e = { event: ev.eventName, args, block: bn, time: blockTimes.get(bn), tx: log.transactionHash };
        events.push(e);
        added.push(e);
        touched.add(Number(args.id));
        const prev = markets.get(Number(args.id));
        if (prev && e.event === "Staked") {
          prev.history.push({ t: e.time, yesPool: args.yesPool, noPool: args.noPool, yes: args.yes, amount: args.amount, user: args.user, tx: e.tx });
          prev.stakes++;
          prev.stakers.add(args.user.toLowerCase());
        }
        e._pending = !prev;
      }
      for (const id of touched) {
        const m = await readMarket(id);
        const prev = markets.get(id);
        const v = view(id, m, prev);
        markets.set(id, v);
        for (const e of events.filter((x) => Number(x.args.id) === id && x._pending)) {
          e._pending = false;
          if (e.event === "MarketCreated") { v.createdTx = e.tx; v.createdBlock = e.block; }
          if (e.event === "Staked") { v.history.push({ t: e.time, yesPool: e.args.yesPool, noPool: e.args.noPool, yes: e.args.yes, amount: e.args.amount, user: e.args.user, tx: e.tx }); v.stakes++; v.stakers.add(e.args.user.toLowerCase()); }
        }
        const settled = events.findLast((x) => Number(x.args.id) === id && (x.event === "Settled" || x.event === "Voided"));
        if (settled) { v.settleTx = settled.tx; v.settledAtBlockTime = settled.time; v.settler = settled.args.settler; v.fee = settled.args.fee || "0"; }
      }
      next = head + 1;
      for (const e of added) onEvent(clean(e));
      lastPoll = Math.floor(Date.now() / 1000);
      lastError = "";
    } catch (e) {
      lastError = String(e.message || e).slice(0, 160);
    } finally {
      busy = false;
    }
  }

  const clean = (e) => ({ event: e.event, args: e.args, block: e.block, time: e.time, tx: e.tx });

  /** Public view with a time-derived phase. */
  function publicMarket(v, nowTs) {
    let phase = v.chainState.toLowerCase();
    if (phase === "open") phase = nowTs >= v.settleTime ? "due" : nowTs >= v.lockTime ? "locked" : "open";
    const { stakers, ...rest } = v;
    return { ...rest, stakers: stakers.size, phase, odds: odds(v.yesPool, v.noPool), label: "fork" };
  }

  return {
    poll,
    reset(block) { markets.clear(); events.length = 0; next = block; },
    start(ms = 1500) { poll(); setInterval(poll, ms).unref(); },
    markets: () => [...markets.values()],
    market: (id) => markets.get(Number(id)),
    events: () => events.map(clean),
    publicMarket,
    blockTime: () => lastBlockTime,
    status: () => ({ lastBlock, lastPoll, lastError, markets: markets.size, events: events.length }),
  };
}
