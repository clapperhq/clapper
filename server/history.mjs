// 24 h change and a short price line per feed, from the Chainlink rounds on mainnet (append-only, read once per 10 min).
import { feedReader, FEEDS } from "./feeds.mjs";
import { aggOf, findRoundAt, makeRound, phaseOf } from "./rounds.mjs";

export function createHistory({ mainnetRpc, points = 18, everyMs = 10 * 60e3, log = () => {} }) {
  const data = {}; // symbol -> { change24h, spark, from, rounds }
  let lastRun = 0, busy = false;

  async function one(f) {
    const feed = feedReader(f.address, mainnetRpc);
    const latest = await feed.latest();
    const then = await findRoundAt(feed, Math.floor(Date.now() / 1000) - 86400);
    if (!then) return;
    const phase = phaseOf(latest.roundId), a = aggOf(then.roundId), b = aggOf(latest.roundId);
    const n = Math.min(points, Number(b - a) + 1), px = (r) => Number(r.answer) / 10 ** f.decimals;
    const ids = Array.from({ length: n }, (_, i) => a + BigInt(Math.round((Number(b - a) * i) / Math.max(1, n - 1))));
    const rounds = (await Promise.all(ids.map((i) => feed.round(makeRound(phase, i))))).filter(Boolean);
    data[f.symbol] = { change24h: px(latest) / px(then) - 1, spark: rounds.map(px), from: then.updatedAt, rounds: Number(b - a) };
  }
  async function run() {
    if (busy) return;
    busy = true;
    const queue = [...FEEDS.feeds];
    await Promise.all([1, 2, 3].map(async () => {
      for (let f; (f = queue.shift()); ) await one(f).catch((e) => log(`history ${f.symbol}: ${e.message}`));
    }));
    lastRun = Math.floor(Date.now() / 1000);
    busy = false;
  }
  return { data, run, start() { run(); setInterval(run, everyMs).unref(); }, status: () => ({ lastRun, feeds: Object.keys(data).length }) };
}
