// HTTP API v1. Every response is JSON with { ok, data } or { ok:false, error }. Numbers that can exceed 2^53 (USDG
// units, feed answers, round ids) are strings.
import { ABI, ERC20_ABI } from "./abi.mjs";
import { FEEDS, byAddress } from "./feeds.mjs";
import * as F from "./fork.mjs";
import { forkFeed } from "./feeds.mjs";
import { findFirstRoundAtOrAfter, findRoundAt, settleVerdict } from "./rounds.mjs";

const ok = (res, data, status = 200) => send(res, status, { ok: true, data });
const fail = (res, status, error) => send(res, status, { ok: false, error });
function send(res, status, body) {
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "access-control-allow-origin": "*" });
  res.end(JSON.stringify(body, null, 1));
}

const isAddr = (a) => /^0x[0-9a-fA-F]{40}$/.test(a || "");

export function createApi({ indexer, prices, history, keeper, deployment, mainnetStatus, sse, startedAt, proof, monitor, site, board }) {
  // The fork runs on wall time. CLOCK=fork (end-to-end test, which rewinds the chain) judges phases by the last block.
  const nowS = () => (process.env.CLOCK === "fork" ? indexer.blockTime() : Math.floor(Date.now() / 1000));
  const faucetSeen = new Map();

  function listMarkets(q) {
    let list = indexer.markets().map((m) => indexer.publicMarket(m, nowS()));
    if (q.get("asset")) list = list.filter((m) => m.feed.asset === q.get("asset"));
    if (q.get("kind")) list = list.filter((m) => m.kind === q.get("kind").toUpperCase());
    if (q.get("state")) {
      const s = q.get("state");
      list = list.filter((m) => (s === "live" ? ["open", "locked", "due"].includes(m.phase) : m.phase === s));
    }
    if (q.get("symbol")) list = list.filter((m) => m.feed.symbol === q.get("symbol").toUpperCase());
    const feat = new Set(site.get().featured);
    return list.map(({ history, ...m }) => ({ ...m, historyPoints: history.length, featured: feat.has(m.id) }));
  }

  async function stats() {
    const ms = indexer.markets().map((m) => indexer.publicMarket(m, nowS()));
    const open = ms.filter((m) => m.phase === "open").length;
    const live = ms.filter((m) => ["open", "locked", "due"].includes(m.phase));
    const staked = live.reduce((s, m) => s + BigInt(m.yesPool) + BigInt(m.noPool), 0n);
    const allStaked = ms.reduce((s, m) => s + BigInt(m.yesPool) + BigInt(m.noPool), 0n);
    return {
      openMarkets: open, liveMarkets: live.length, usdgStakedLive: staked.toString(), usdgStakedAllTime: allStaked.toString(),
      settled: ms.filter((m) => m.phase === "settled").length, voided: ms.filter((m) => m.phase === "void").length,
      feedsLive: Object.values(prices.live).filter((p) => Math.floor(Date.now() / 1000) - p.updatedAt < 26 * 3600).length, feedsVerified: FEEDS.feeds.length,
      now: nowS(), settlementAsset: "USDG", chainId: 4663, source: "local fork of Robinhood Chain mainnet",
    };
  }

  /** The counters above plus the contract totals and the source of each number. */
  async function fullStats() {
    const [s, c, sources, b] = await Promise.all([stats(), proof.chain(), proof.numbers(), proof.burns()]);
    return {
      ...s, label: proof.netLabel(), funds: "test USDG written to fork accounts, no real deposits", block: c.block, markets: Number(c.count), settled: Number(c.settled), voided: Number(c.voided),
      stakes: indexer.events().filter((e) => e.event === "Staked").length, accounts: proof.accounts(), usdgStakedTotal: c.staked.toString(), feesUsdg: c.fees.toString(), reserveUsdg: c.bal.toString(),
      burns: { count: b.length, usdg: c.burnedUsdg.toString(), token: c.burnedToken.toString() }, lastSettlement: proof.lastSettlement(), sources,
    };
  }

  async function reserveInfo(dep) {
    const r = dep.ClapperFeeReserve.address;
    const [bal, token, burned] = await Promise.all([
      F.call(F.USDG, ERC20_ABI, "balanceOf", [r]), F.call(r, ABI.reserve, "token"), F.call(r, ABI.reserve, "totalUsdgBurned"),
    ]);
    return { address: r, usdgBalance: bal.toString(), tokenSet: !/^0x0+$/.test(token), token, totalUsdgBurned: burned.toString() };
  }

  return async function handle(req, res, url, origin) {
    const p = url.pathname.replace(/\/+$/, "");
    try {
      if (p === "/api/v1/markets") return ok(res, listMarkets(url.searchParams));
      const mm = p.match(/^\/api\/v1\/markets\/(\d+)$/);
      if (mm) {
        const m = indexer.market(mm[1]);
        if (!m) return fail(res, 404, "market not found");
        const v = indexer.publicMarket(m, nowS());
        const f = byAddress[m.feed.address.toLowerCase()];
        return ok(res, { ...v, feedCadence: f?.cadence || null, dailyEligible: f?.dailyEligible ?? null, contract: deployment().ClapperMarkets.address });
      }
      const sr = p.match(/^\/api\/v1\/markets\/(\d+)\/settle-round$/);
      if (sr) {
        const m = indexer.market(sr[1]);
        if (!m) return fail(res, 404, "market not found");
        const forkNow = await F.now();
        const oneSided = BigInt(m.yesPool) === 0n || BigInt(m.noPool) === 0n;
        if (m.chainState !== "OPEN") return ok(res, { action: "done", state: m.chainState });
        if (forkNow >= m.lockTime && oneSided) return ok(res, { action: "void", reason: "one-sided pool", roundId: "0" });
        if (forkNow < m.settleTime) return ok(res, { action: "wait", settleTime: m.settleTime, now: forkNow });
        const found = await findFirstRoundAtOrAfter(forkFeed(m.feed.address), m.settleTime);
        const v = settleVerdict(found || {}, m.settleTime);
        if (!found) return ok(res, { action: forkNow > m.settleTime + 6 * 3600 ? "voidStale" : "wait", reason: "no round at or after settle time on the fork yet", now: forkNow });
        return ok(res, { ...v, roundId: found.round.roundId.toString(), answer: found.round.answer.toString(), updatedAt: found.round.updatedAt, prevUpdatedAt: found.prev?.updatedAt ?? null });
      }
      const rr = p.match(/^\/api\/v1\/rounds\/(0x[0-9a-fA-F]{40})$/);
      if (rr) {
        if (!byAddress[rr[1].toLowerCase()]) return fail(res, 404, "not a verified feed");
        const at = Number(url.searchParams.get("at") || (await F.now()));
        const mode = url.searchParams.get("mode") || "at";
        const f = forkFeed(rr[1]);
        const shape = (r) => r && { roundId: r.roundId.toString(), answer: r.answer.toString(), updatedAt: r.updatedAt };
        if (mode === "first") { const x = await findFirstRoundAtOrAfter(f, at); return ok(res, x ? { round: shape(x.round), prev: shape(x.prev), at } : { round: null, at }); }
        return ok(res, { round: shape(await findRoundAt(f, at)), at, source: "local fork" });
      }
      if (p === "/api/v1/feeds") {
        return ok(res, FEEDS.feeds.map((f) => ({
          symbol: f.symbol, asset: f.asset, description: f.description, address: f.address, decimals: f.decimals, hours: f.hours,
          explorer: f.explorer, dailyEligible: f.dailyEligible ?? null, cadence: f.cadence || null,
          verified: { at: FEEDS.verifiedAt, block: FEEDS.block, ...f.check },
          live: prices.live[f.symbol] ? { ...prices.live[f.symbol], change24h: history?.data[f.symbol]?.change24h ?? null, spark: history?.data[f.symbol]?.spark || [], sparkFrom: history?.data[f.symbol]?.from ?? null } : null,
        })));
      }
      if (p === "/api/v1/activity") {
        const n = Math.min(100, Math.max(1, Number(url.searchParams.get("limit")) || 40)), kind = (url.searchParams.get("event") || "").toLowerCase();
        const all = indexer.events().filter((e) => !kind || e.event.toLowerCase() === kind);
        return ok(res, all.slice(-n).reverse().map((e) => {
          const m = indexer.market(e.args.id), v = m && indexer.publicMarket(m, nowS());
          return { ...e, market: v && { id: v.id, title: v.title, question: v.question, kind: v.kind, feed: v.feed, phase: v.phase, outcomeYes: v.outcomeYes, voidReason: v.voidReason, settlePrice: v.settlePrice, settleRound: v.settleRound, settleTx: v.settleTx, yesPool: v.yesPool, noPool: v.noPool } };
        }));
      }
      if (p === "/api/v1/stats") return ok(res, await fullStats());
      if (p === "/api/v1/sources") return ok(res, await proof.numbers());
      if (p === "/api/v1/proof") return ok(res, await proof.proof(origin));
      if (p === "/api/v1/burns") { const [c, list] = await Promise.all([proof.chain(), proof.burns()]); return ok(res, { count: list.length, usdg: c.burnedUsdg.toString(), token: c.burnedToken.toString(), tokenSet: !/^0x0+$/.test(c.token), list }); }
      if (p === "/api/v1/tests") return ok(res, proof.tests());
      if (p === "/api/v1/uptime") return ok(res, monitor.uptime());
      if (p === "/api/v1/board") return ok(res, board.get());
      if (p === "/api/v1/network") {
        const n = mainnetStatus(), now = Math.floor(Date.now() / 1000);
        return ok(res, { chainId: n.chainId, block: n.block, gasWei: n.gasWei, updatedAt: n.at, ageSec: n.at ? now - n.at : null, live: !!n.at && now - n.at < 90, source: n.rpc.using === "mirror" ? "robinhood-rpc.publicnode.com" : "rpc.mainnet.chain.robinhood.com", forkBlock: indexer.status().lastBlock, error: n.error || null });
      }
      if (p === "/api/v1/site") { const { securityContact, ...pub } = site.get(); return ok(res, pub); }
      const tx = p.match(/^\/api\/v1\/tx\/(0x[0-9a-fA-F]{64})$/);
      if (tx) { const t = await proof.tx(tx[1]); return t ? ok(res, t) : fail(res, 404, "no such transaction on the fork"); }
      const mp = p.match(/^\/api\/v1\/markets\/(\d+)\/proof$/);
      if (mp) { const s = await proof.settlement(mp[1]); return s ? ok(res, s) : fail(res, 404, "market not found"); }
      if (p === "/api/v1/status") {
        const dep = deployment();
        const [forkBlock, forkTime] = await Promise.all([F.rpc("eth_blockNumber"), F.now()]);
        const feedAges = Object.fromEntries(Object.entries(prices.live).map(([k, v]) => [k, { ageSec: nowS() - v.updatedAt, updatedAt: v.updatedAt, roundId: v.roundId }]));
        return ok(res, {
          serverTime: nowS(), uptimeSec: nowS() - startedAt,
          fork: { block: Number(forkBlock), time: forkTime, ...F.readForkState(), rpc: "same-origin /rpc" },
          mainnet: mainnetStatus(),
          contracts: { ClapperMarkets: dep.ClapperMarkets.address, ClapperFeeReserve: dep.ClapperFeeReserve.address, network: dep.network },
          reserve: await reserveInfo(dep),
          label: proof.netLabel(),
          keeper: { ...keeper.status(), address: dep.keeper, everySec: 60, healthy: nowS() - keeper.status().lastRun < 300 },
          lastSettlement: proof.lastSettlement(),
          uptime: monitor.uptime(),
          rpc: monitor.last()?.rpc || null,
          indexer: indexer.status(),
          prices: prices.status(),
          feeds: feedAges,
          stats: await stats(),
          sseClients: sse.count(),
        });
      }
      if (p === "/api/v1/contracts") {
        const dep = deployment();
        return ok(res, { ...dep, reserve: await reserveInfo(dep), mainnet: null, note: "mainnet address appears at deploy" });
      }
      const pm = p.match(/^\/api\/v1\/positions\/(0x[0-9a-fA-F]{40})$/);
      if (pm) {
        const user = pm[1].toLowerCase();
        const dep = deployment();
        const out = [];
        for (const m of indexer.markets()) {
          const mine = m.history.filter((h) => h.user.toLowerCase() === user);
          if (!mine.length) continue;
          const [yes, no, claimed] = await F.call(dep.ClapperMarkets.address, ABI.markets, "positions", [BigInt(m.id), pm[1]]);
          const claimable = await F.call(dep.ClapperMarkets.address, ABI.markets, "claimable", [BigInt(m.id), pm[1]]);
          const v = indexer.publicMarket(m, nowS());
          out.push({ id: m.id, title: v.title, question: v.question, kind: v.kind, feed: v.feed, phase: v.phase, outcomeYes: v.outcomeYes, voidReason: v.voidReason, lockTime: v.lockTime, settleTime: v.settleTime, settlePrice: v.settlePrice, payoutPool: v.payoutPool, yes: yes.toString(), no: no.toString(), claimed, claimable: claimable.toString(), odds: v.odds, yesPool: v.yesPool, noPool: v.noPool });
        }
        return ok(res, out);
      }
      if (p === "/api/v1/fork/faucet" && req.method === "POST") {
        const body = await readJson(req);
        if (!isAddr(body.address)) return fail(res, 400, "address required");
        const last = faucetSeen.get(body.address.toLowerCase()) || 0;
        if (Date.now() - last < 60_000) return fail(res, 429, "one faucet call per address per minute");
        faucetSeen.set(body.address.toLowerCase(), Date.now());
        await F.faucet(body.address, 1_000_000_000n, 10n ** 17n);
        return ok(res, { address: body.address, usdg: "1000000000", eth: "100000000000000000", note: "local fork only: 1,000 USDG + 0.1 ETH written to the fork state" });
      }
      if (p === "/api/v1/events") return sse.attach(req, res);
      if (p === "/api/v1" || p === "/api") {
        return ok(res, { endpoints: ["GET /api/v1/markets", "GET /api/v1/markets/:id", "GET /api/v1/markets/:id/settle-round", "GET /api/v1/rounds/:feed?at=&mode=at|first", "GET /api/v1/feeds", "GET /api/v1/activity?limit=&event=", "GET /api/v1/stats", "GET /api/v1/sources", "GET /api/v1/proof", "GET /api/v1/markets/:id/proof", "GET /api/v1/tx/:hash", "GET /api/v1/burns", "GET /api/v1/uptime", "GET /api/v1/tests", "GET /api/v1/site", "GET /api/v1/network", "GET /api/v1/board", "GET /api/v1/status", "GET /api/v1/contracts", "GET /api/v1/positions/:address", "POST /api/v1/fork/faucet", "GET /api/v1/events (SSE)"] });
      }
      return fail(res, 404, "unknown endpoint");
    } catch (e) {
      return fail(res, 500, String(e.message || e).slice(0, 200));
    }
  };
}

function readJson(req) {
  return new Promise((resolve) => {
    let s = "";
    req.on("data", (d) => { s += d; if (s.length > 10_000) req.destroy(); });
    req.on("end", () => { try { resolve(JSON.parse(s || "{}")); } catch { resolve({}); } });
  });
}

/** Server-sent events: stake / settle / void / claim / market as they land on the fork. */
export function createSse() {
  const clients = new Set();
  setInterval(() => { for (const c of clients) c.write(": ping\n\n"); }, 15_000).unref();
  return {
    count: () => clients.size,
    attach(req, res) {
      res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-store", connection: "keep-alive", "access-control-allow-origin": "*" });
      res.write(`event: hello\ndata: ${JSON.stringify({ t: Math.floor(Date.now() / 1000) })}\n\n`);
      clients.add(res);
      req.on("close", () => clients.delete(res));
    },
    publish(e) {
      const name = { Staked: "stake", Settled: "settle", Voided: "void", Claimed: "claim", MarketCreated: "market" }[e.event] || "event";
      const line = `event: ${name}\ndata: ${JSON.stringify(e)}\n\n`;
      for (const c of clients) c.write(line);
    },
  };
}
