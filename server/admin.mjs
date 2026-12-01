// /api/admin: login, settings and operations. Every route but session and login needs the session cookie; every POST
// needs the CSRF token. Nothing here can touch staked USDG: the contract has no function for that, and creating or
// voiding a market calls the same public functions any account can call.
import fs from "node:fs";
import path from "node:path";
import { decodeErrorResult, encodeFunctionData } from "viem";
import { ABI } from "./abi.mjs";
import { FEEDS, bySymbol, forkFeed } from "./feeds.mjs";
import * as F from "./fork.mjs";
import { findRoundAt } from "./rounds.mjs";
import { toFeedUnits } from "./schedule.mjs";
import { clean } from "./site.mjs";

const KINDS = { ABOVE: 0, MOVE_UP: 1, RANGE: 2 };
class Bad extends Error { constructor(status, msg) { super(msg); this.status = status; } }

/** What an admin may do with a market right now, with the contract's reason when it may not. Pure, tested. */
export function voidability(m, now) {
  if (m.chainState !== "OPEN") return { can: false, why: m.chainState === "VOID" ? "already void" : "already settled" };
  const empty = BigInt(m.yesPool) === 0n || BigInt(m.noPool) === 0n;
  if (!empty) return { can: false, why: "both sides hold stakes, only a Chainlink round or a dead feed can end it" };
  if (now < m.lockTime) return { can: false, why: "the contract allows a void from lock time, not before" };
  return { can: true, why: "one side is empty at lock, stakes are refunded" };
}

/** createMarket arguments from the form. Pure, tested. MOVE_UP gets its open round later. */
export function marketArgs(b, now) {
  const f = Object.hasOwn(bySymbol, b.symbol || "") ? bySymbol[b.symbol] : null;
  if (!f) throw new Bad(400, "pick a feed from the list");
  if (!Object.hasOwn(KINDS, b.kind || "")) throw new Bad(400, "pick a kind");
  const lock = Number(b.lockTime), settle = Number(b.settleTime);
  if (!Number.isInteger(lock) || !Number.isInteger(settle)) throw new Bad(400, "lock and settle need a date and time (UTC)");
  if (lock <= now || lock >= settle) throw new Bad(400, "lock must be ahead of now and before settle");
  if (settle < now + 3600 || settle > now + 35 * 86400) throw new Bad(400, "settle must be 1 hour to 35 days from now");
  const num = (v, name) => { const n = Number(v); if (!(n > 0) || n > 1e9) throw new Bad(400, `${name}: a price above 0`); return toFeedUnits(n, f.decimals); };
  let a = 0n, c = 0n;
  if (b.kind === "ABOVE") a = num(b.strike, "strike");
  else if (b.kind === "RANGE") { a = num(b.low, "low"); c = num(b.high, "high"); if (c <= a) throw new Bad(400, "high must be above low"); }
  else { const bps = Math.round(Number(b.movePct) * 100); if (!(bps >= 1 && bps <= 5000)) throw new Bad(400, "move: 0.01% to 50%"); c = BigInt(bps); }
  return { feed: f.address, kind: KINDS[b.kind], a, b: c, lock: BigInt(lock), settle: BigInt(settle), symbol: f.symbol };
}

export function createAdmin({ auth, site, board, assistant = () => null, dir, errors, monitor, proof, keeper, indexer, deployment, mainnetStatus, nowS, sampleNow }) {
  const auditFile = path.join(dir, "admin.jsonl");
  const audit = (action, detail = "") => { try { fs.appendFileSync(auditFile, JSON.stringify({ t: Math.floor(Date.now() / 1000), action, detail }) + "\n"); } catch {} };
  const auditList = () => { try { return fs.readFileSync(auditFile, "utf8").trim().split("\n").slice(-20).reverse().map((l) => JSON.parse(l)); } catch { return []; } };
  const MK = () => deployment().ClapperMarkets.address;

  async function write(fn, args, label) {
    const data = encodeFunctionData({ abi: ABI.markets, functionName: fn, args });
    try { await F.rpc("eth_call", [{ from: F.KEEPER, to: MK(), data }, "latest"]); } catch (e) {
      let name = "";
      try { name = decodeErrorResult({ abi: ABI.markets, data: e.data }).errorName; } catch {}
      throw new Bad(409, name ? `the contract refused: ${name}()` : "the contract refused: " + String(e.message).slice(0, 120));
    }
    const rc = await F.write(F.KEEPER, MK(), ABI.markets, fn, args, label);
    await indexer.poll();
    return rc.transactionHash;
  }

  function marketRows() {
    const now = nowS(), feat = new Set(site.get().featured);
    return indexer.markets().map((m) => {
      const v = indexer.publicMarket(m, now);
      return { id: v.id, title: v.title, question: v.question, symbol: v.feed.symbol, feedAddress: v.feed.address, kind: v.kind, phase: v.phase, lockTime: v.lockTime, settleTime: v.settleTime, yesPool: v.yesPool, noPool: v.noPool, stakes: v.stakes, settleTx: v.settleTx, createdTx: v.createdTx, voidReason: v.voidReason, outcomeYes: v.outcomeYes, featured: feat.has(v.id), void: voidability(v, now) };
    }).sort((a, b) => b.id - a.id);
  }

  async function overview() {
    const now = nowS(), open = indexer.markets().filter((m) => m.chainState === "OPEN" && m.lockTime > now).sort((a, b) => a.lockTime - b.lockTime);
    const [c, burns] = await Promise.all([proof.chain(), proof.burns()]), dep = deployment(), mon = monitor.last();
    return {
      now, label: proof.netLabel(),
      keeper: { ...keeper.status(), address: dep.keeper, everySec: 60, nextLock: open[0] ? { time: open[0].lockTime, markets: open.filter((m) => m.lockTime === open[0].lockTime).length, id: open[0].id } : null },
      fork: { ...F.readForkState(), block: c.block, indexed: indexer.status().lastBlock }, rpc: { active: mainnetStatus().rpc.using, switchedAt: mainnetStatus().rpc.switchedAt, lastError: mainnetStatus().rpc.lastError, mainnetBlock: mainnetStatus().block, readAt: mainnetStatus().at, probe: mon?.rpc || null, probedAt: mon?.t || null },
      numbers: await proof.numbers(),
      reserve: { address: dep.ClapperFeeReserve.address, usdg: c.bal.toString(), fees: c.fees.toString(), usdgBurned: c.burnedUsdg.toString(), tokenBurned: c.burnedToken.toString(), token: /^0x0+$/.test(c.token) ? null : c.token, burns },
      uptime: monitor.uptime(), last: proof.lastSettlement(), errors: errors.list(40), audit: auditList(),
      feeds: FEEDS.feeds.map((f) => f.symbol), settings: site.get(), board: board.get(), assistant: assistant(),
    };
  }

  const routes = {
    "GET overview": overview,
    "GET settings": () => site.get(),
    "GET markets": marketRows,
    "GET errors": () => errors.list(200),
    "POST settings": (b) => {
      let s;
      try { clean(b); s = site.save(b); } catch (e) { throw new Bad(400, e.message); }
      audit("settings", Object.keys(b).join(", "));
      return s;
    },
    "GET board": () => board.get(),
    "POST board": (b) => {
      let v;
      try { v = board.save(b); } catch (e) { throw new Bad(400, e.message); }
      audit("status board");
      return v;
    },
    "POST keeper/run": async () => {
      const before = keeper.status().lastRun;
      const ran = await keeper.run();
      if (ran === false) throw new Bad(409, "the keeper is already running");
      audit("keeper run");
      const k = keeper.status();
      if (k.lastError) errors.add("keeper", k.lastError);
      return { ...k, ran: k.lastRun >= before };
    },
    "POST rpc/probe": async () => { await sampleNow(); return monitor.last(); },
    "POST markets": async (b) => {
      const t = await F.now(), s = marketArgs(b, Math.max(t, process.env.CLOCK === "fork" ? 0 : Math.floor(Date.now() / 1000)));
      if (s.kind === KINDS.MOVE_UP) {
        const r = await findRoundAt(forkFeed(s.feed), t);
        if (!r) throw new Bad(409, "the feed has no current round on the fork");
        s.a = r.roundId;
      }
      const tx = await write("createMarket", [s.feed, s.kind, s.a, s.b, s.lock, s.settle], `admin create ${s.symbol}`);
      const id = Math.max(...indexer.markets().map((m) => m.id));
      audit("create market", `#${id} ${s.symbol}`);
      return { id, tx };
    },
  };
  async function market(id, what, b) {
    const m = indexer.market(id);
    if (!m) throw new Bad(404, "market not found");
    if (what === "feature") {
      const list = site.get().featured.filter((x) => x !== m.id);
      if (b.on === true) list.push(m.id);
      try { site.save({ featured: list }); } catch (e) { throw new Bad(400, e.message); }
      audit(b.on === true ? "feature" : "unfeature", "#" + m.id);
      return { id: m.id, featured: b.on === true };
    }
    const v = voidability(m, await F.now());
    if (!v.can) throw new Bad(409, v.why);
    const tx = await write("settle", [BigInt(m.id), 0n], `admin void #${m.id}`);
    audit("void market", "#" + m.id);
    return { id: m.id, tx };
  }

  return async function handle(req, res, url) {
    const set = [], setCookie = (c) => set.push(c);
    const reply = (status, body, extra = {}) => {
      res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "x-robots-tag": "noindex", "x-content-type-options": "nosniff", ...(set.length ? { "set-cookie": set } : {}), ...extra });
      res.end(JSON.stringify(body));
    };
    const p = url.pathname.replace(/^\/api\/admin\/?/, "").replace(/\/+$/, "");
    const s = auth.session(req);
    try {
      if (req.method === "GET" && p === "session") {
        return reply(200, { ok: true, data: s ? { authed: true, csrf: s.csrf } : { authed: false, csrf: auth.pre(req, setCookie), lockedFor: auth.lockedFor(req), enabled: auth.enabled } });
      }
      if (req.method !== "GET" && req.method !== "POST") return reply(405, { ok: false, error: "method not allowed" });
      if (p === "login" && req.method === "POST") {
        const b = await body(req);
        const r = await auth.login(req, b.password, setCookie);
        if (r.status === 200) audit("login");
        else if (r.status === 401 || r.status === 429) audit("failed login");
        return r.status === 200 ? reply(200, { ok: true, data: { csrf: r.csrf } }) : reply(r.status, { ok: false, error: r.error, left: r.left, retry: r.retry }, r.retry ? { "retry-after": String(r.retry) } : {});
      }
      if (!s) return reply(401, { ok: false, error: "log in first" });
      if (req.method === "POST" && !auth.csrfOk(req, s)) return reply(403, { ok: false, error: "missing or wrong CSRF token" });
      if (p === "logout" && req.method === "POST") { auth.logout(req, setCookie); return reply(200, { ok: true, data: {} }); }
      const b = req.method === "POST" ? await body(req) : null;
      const one = req.method === "POST" && p.match(/^markets\/(\d{1,9})\/(feature|void)$/);
      const fn = one ? () => market(one[1], one[2], b) : Object.hasOwn(routes, `${req.method} ${p}`) ? routes[`${req.method} ${p}`] : null;
      if (!fn) return reply(404, { ok: false, error: "unknown admin endpoint" });
      return reply(200, { ok: true, data: await fn(b) });
    } catch (e) {
      if (!e.status) errors.add("admin", e.message);
      return reply(e.status || 500, { ok: false, error: String(e.message || e).slice(0, 200) });
    }
  };
}

async function body(req) {
  if (!/^application\/json\b/.test(req.headers["content-type"] || "")) throw new Bad(415, "send JSON");
  let s = "";
  for await (const d of req) { s += d; if (s.length > 16_000) throw new Bad(413, "too large"); }
  let j;
  try { j = JSON.parse(s || "{}"); } catch { throw new Bad(400, "bad JSON"); }
  if (!j || typeof j !== "object" || Array.isArray(j)) throw new Bad(400, "send a JSON object");
  return j;
}
