// Keeper: creates the daily and weekly markets for the verified feeds and rings settle when a market is due.
// Runs on the local fork only. plan() is pure (tested in test/keeper.test.mjs); run() talks to the fork.
import { ABI } from "./abi.mjs";
import { FEEDS, bySymbol, feedReader, forkFeed } from "./feeds.mjs";
import { KEEPER, now as forkNow, write } from "./fork.mjs";
import { findFirstRoundAtOrAfter, findRoundAt, settleVerdict } from "./rounds.mjs";
import { HOUR, DAY, LOCK_BEFORE, nextDailySettle, nextCryptoClose, weekCloseAfter, niceStrike, toFeedUnits } from "./schedule.mjs";

export const STALE_WINDOW = 6 * HOUR;
export const WEEKLY_MOVE = { symbols: ["NVDA", "TSLA", "QQQ", "BTC"], bps: 200 };
export const DAILY_RANGE = { symbols: ["BTC", "LINK"], halfWidth: 0.02 };

/** Next Monday 00:00 UTC strictly after now + minLead (weekly crypto window). */
export function nextCryptoWeek(now, minLead = 0) {
  let t = nextCryptoClose(now, minLead);
  while (new Date(t * 1000).getUTCDay() !== 1) t += DAY;
  return t;
}

/**
 * Markets that should exist for the window around `now`, minus the ones already created (`existing` = list of
 * { feed, kindId, settleTime }). `prices` = symbol -> float. Returns specs for createMarket.
 */
export function plan(now, existing, prices, feeds = FEEDS.feeds) {
  const have = new Set(existing.map((m) => `${(m.feed.address || m.feed).toLowerCase()}:${m.kindId}:${m.settleTime}`));
  const out = [];
  const add = (spec) => {
    const k = `${spec.feed.toLowerCase()}:${spec.kind}:${spec.settleTime}`;
    if (!have.has(k)) { have.add(k); out.push(spec); }
  };
  for (const f of feeds) {
    const p = prices[f.symbol];
    // sparse feeds (first round after the close came > 6 h late in the cadence check) get no scheduled markets
    if (!(p > 0) || f.dailyEligible === false) continue;
    const settleTime = nextDailySettle(f.hours, now, LOCK_BEFORE + HOUR);
    const lockTime = settleTime - LOCK_BEFORE;
    add({ symbol: f.symbol, feed: f.address, kind: 0, a: toFeedUnits(niceStrike(p), f.decimals), b: 0n, lockTime, settleTime, why: "daily close" });
    if (DAILY_RANGE.symbols.includes(f.symbol)) {
      const lo = niceStrike(p * (1 - DAILY_RANGE.halfWidth), "down");
      const hi = niceStrike(p * (1 + DAILY_RANGE.halfWidth), "up");
      add({ symbol: f.symbol, feed: f.address, kind: 2, a: toFeedUnits(lo, f.decimals), b: toFeedUnits(hi, f.decimals), lockTime, settleTime, why: "daily range" });
    }
    if (WEEKLY_MOVE.symbols.includes(f.symbol)) {
      const wk = f.hours === "24/7" ? nextCryptoWeek(now, LOCK_BEFORE + HOUR) : weekCloseAfter(now, LOCK_BEFORE + HOUR);
      // weekly lock: one day before settle, so the move is called before the last session
      const wkLock = Math.max(now + HOUR, wk - DAY);
      add({ symbol: f.symbol, feed: f.address, kind: 1, a: null, b: BigInt(WEEKLY_MOVE.bps), lockTime: wkLock, settleTime: wk, why: "weekly move" });
    }
  }
  return out;
}

export function createKeeper({ markets, indexer, prices, mainnetRpc, refresh, onError = () => {}, log = console.log }) {
  const state = { lastRun: 0, lastError: "", created: 0, settled: 0, voided: 0, lastRefresh: 0, lastActions: [] };
  let busy = false;

  const act = (msg) => {
    state.lastActions.unshift({ t: Math.floor(Date.now() / 1000), msg });
    state.lastActions.length = Math.min(state.lastActions.length, 30);
    log("keeper: " + msg);
  };

  async function createDue(now) {
    const priceMap = Object.fromEntries(Object.entries(prices.live).map(([k, v]) => [k, v.price]));
    const specs = plan(now, indexer.markets(), priceMap);
    for (const s of specs) {
      try {
        let a = s.a;
        if (s.kind === 1) {
          const r = await findRoundAt(forkFeed(s.feed), now);
          if (!r) continue;
          a = r.roundId;
        }
        await write(KEEPER, markets, ABI.markets, "createMarket", [s.feed, s.kind, a, s.b, BigInt(s.lockTime), BigInt(s.settleTime)], `create ${s.symbol} ${s.why}`);
        state.created++;
        act(`created ${s.symbol} ${s.why} settling ${new Date(s.settleTime * 1000).toISOString()}`);
      } catch (e) {
        state.lastError = `create ${s.symbol}: ${String(e.message).slice(0, 120)}`;
        onError(state.lastError);
      }
    }
  }

  async function ringDue(now) {
    let needRefresh = false;
    for (const m of indexer.markets()) {
      if (m.chainState !== "OPEN") continue;
      const oneSided = BigInt(m.yesPool) === 0n || BigInt(m.noPool) === 0n;
      try {
        if (now >= m.lockTime && oneSided) {
          await write(KEEPER, markets, ABI.markets, "settle", [BigInt(m.id), 0n], `void one-sided #${m.id}`);
          state.voided++;
          act(`#${m.id} one-sided at lock: voided, stakes refundable`);
          continue;
        }
        if (now < m.settleTime) continue;
        const found = await findFirstRoundAtOrAfter(forkFeed(m.feed.address), m.settleTime);
        const v = settleVerdict(found || {}, m.settleTime, STALE_WINDOW);
        if (v.action === "settle" || v.action === "void") {
          await write(KEEPER, markets, ABI.markets, "settle", [BigInt(m.id), found.round.roundId], `ring #${m.id}`);
          if (v.action === "settle") state.settled++; else state.voided++;
          act(`settled #${m.id} with round ${found.round.roundId} (${v.action})`);
        } else if (now > m.settleTime + STALE_WINDOW) {
          // the fork may simply be behind mainnet; only void when mainnet also has no round
          const onMain = await findFirstRoundAtOrAfter(feedReader(m.feed.address, mainnetRpc), m.settleTime);
          if (onMain) needRefresh = true;
          else {
            await write(KEEPER, markets, ABI.markets, "voidStale", [BigInt(m.id)], `voidStale #${m.id}`);
            state.voided++;
            act(`#${m.id} no round within 6 h: voided`);
          }
        } else {
          const onMain = await findFirstRoundAtOrAfter(feedReader(m.feed.address, mainnetRpc), m.settleTime);
          if (onMain) needRefresh = true;
        }
      } catch (e) {
        state.lastError = `ring #${m.id}: ${String(e.message).slice(0, 120)}`;
        onError(state.lastError);
      }
    }
    return needRefresh;
  }

  async function run() {
    if (busy) return false;
    busy = true;
    state.lastError = ""; // errors shown on /status belong to the latest run
    try {
      await indexer.poll();
      let now = await forkNow();
      const wall = Math.floor(Date.now() / 1000);
      if (wall > now + 5) { // keep the fork clock on wall time between transactions
        const { rpc } = await import("./fork.mjs");
        await rpc("anvil_setTime", [wall]);
        await rpc("evm_mine", []);
        now = wall;
      }
      const needRefresh = await ringDue(now);
      if (needRefresh && refresh && Date.now() / 1000 - state.lastRefresh > 600) {
        state.lastRefresh = Math.floor(Date.now() / 1000);
        act("a due market's round is on mainnet but not on the fork: refreshing the fork");
        await refresh();
        await indexer.poll();
        await ringDue(Math.floor(Date.now() / 1000));
      }
      await indexer.poll();
      await createDue(Math.floor(Date.now() / 1000));
      await indexer.poll();
      state.lastRun = Math.floor(Date.now() / 1000);
    } catch (e) {
      state.lastError = String(e.message || e).slice(0, 160);
      onError(state.lastError);
    } finally {
      busy = false;
    }
  }

  return { run, start(ms = 60_000) { setTimeout(run, 3000); setInterval(run, ms).unref(); }, status: () => state };
}

export { bySymbol };
