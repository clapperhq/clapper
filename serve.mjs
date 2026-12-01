// Clapper site + API on 127.0.0.1:5360. Needs the fork from `npm run fork` (anvil :8560, mainnet proxy :8561).
//   /            static pages from web/ with clean URLs (/markets, /market/:id, /create, /portfolio, /rules, /status, /docs)
//   /rpc         same-origin JSON-RPC to the local fork (browsers cannot reach the official RH RPC on every network)
//   /api/v1/...  markets, feeds, stats, status, contracts, positions, SSE events
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { loadEnv } from "./server/env.mjs";
import { initRpc, rpc as mainnetRpc, rpcState, probe } from "./server/rpc.mjs";
import * as F from "./server/fork.mjs";
import { createPrices } from "./server/feeds.mjs";
import { createHistory } from "./server/history.mjs";
import { serveArt, withMarketHead } from "./server/og.mjs";
import { createIndexer } from "./server/indexer.mjs";
import { createKeeper } from "./server/keeper.mjs";
import { createApi, createSse } from "./server/api.mjs";
import { writeBrowserAbi } from "./server/abi.mjs";
import { createAuth } from "./server/auth.mjs";
import { createSite } from "./server/site.mjs";
import { createAdmin } from "./server/admin.mjs";
import { createProof } from "./server/proof.mjs";
import { createErrorLog, createMonitor } from "./server/monitor.mjs";
import { publicSite, render } from "./server/page.mjs";
import { createBoard } from "./server/board.mjs";
import { createAssistant, createModel } from "./server/assistant.mjs";
import { buildKnowledge } from "./server/knowledge.mjs";

loadEnv();

const PORT = +(process.env.PORT || 5360);
const WEB = path.join(F.ROOT, "web");
const startedAt = Math.floor(Date.now() / 1000);
const log = (m) => console.log(new Date().toISOString(), m);

// The keeper must never write into a fork that is still replaying its journal: the replay would shift every market id.
for (let i = 0; !fs.existsSync(path.join(F.DATA, "fork.pid")); i++) {
  if (i === 0) log("waiting for the fork to finish its replay");
  if (i > 900) { console.error("The fork is not ready. Run `npm run fork` first."); process.exit(1); }
  await new Promise((t) => setTimeout(t, 1000));
}
const dep = F.deployment();
if (!dep) { console.error("No fork deployment found. Run `npm run fork` first."); process.exit(1); }
writeBrowserAbi();
await initRpc();

const errors = createErrorLog(F.DATA);
const site = createSite(F.DATA), board = createBoard(F.DATA);
const TRUST_PROXY = process.env.CLAPPER_TRUST_PROXY === "1";
const auth = await createAuth({ password: process.env.CLAPPER_ADMIN_PASSWORD, trustProxy: TRUST_PROXY });
delete process.env.CLAPPER_ADMIN_PASSWORD; // not inherited by anything started from here
if (!auth.enabled) log("admin login is off: no CLAPPER_ADMIN_PASSWORD");

const API_KEY = process.env.ANTHROPIC_API_KEY;
delete process.env.ANTHROPIC_API_KEY;

const mainnet = { block: 0, gasWei: null, chainId: null, at: 0, error: "" };
async function pollMainnet() {
  try {
    const [b, g, c] = await Promise.all([mainnetRpc("eth_blockNumber"), mainnetRpc("eth_gasPrice"), mainnetRpc("eth_chainId")]);
    mainnet.block = Number(b); mainnet.gasWei = BigInt(g).toString(); mainnet.chainId = Number(c); mainnet.at = Math.floor(Date.now() / 1000); mainnet.error = ""; } catch (e) { mainnet.error = String(e.message).slice(0, 100); }
}
pollMainnet();
setInterval(pollMainnet, 15_000).unref();

const sse = createSse();
const prices = createPrices({ mainnetRpc: (m, p) => mainnetRpc(m, p) });
const history = createHistory({ mainnetRpc: (m, p) => mainnetRpc(m, p), log });
const indexer = createIndexer({ address: dep.ClapperMarkets.address, fromBlock: (F.readForkState().forkBlock || dep.ClapperMarkets.block - 5) + 1, onEvent: (e) => sse.publish(e) });
const keeper = createKeeper({
  markets: dep.ClapperMarkets.address, indexer, prices, mainnetRpc: (m, p) => mainnetRpc(m, p), log, onError: (e) => errors.add("keeper", e),
  refresh: async () => { const r = await F.refresh(log); indexer.reset(r.block + 1); },
});
await prices.poll();
await indexer.poll();
prices.start();
history.start();
indexer.start();
if (process.env.KEEPER !== "0") keeper.start();

const mainnetStatus = () => ({ ...mainnet, rpc: rpcState() });
const nowS = () => (process.env.CLOCK === "fork" ? indexer.blockTime() : Math.floor(Date.now() / 1000));
const proof = createProof({ indexer, prices, keeper, mainnetRpc: (m, p) => mainnetRpc(m, p), deployment: F.deployment, nowS, site });
const monitor = createMonitor({ dir: F.DATA, forkHead: async () => Number(await F.rpc("eth_blockNumber")), probe, keeper: keeper.status, errors });
monitor.start();
const admin = createAdmin({ auth, site, board, assistant: () => assistant.status(), dir: F.DATA, errors, monitor, proof, keeper, indexer, deployment: F.deployment, mainnetStatus, nowS, sampleNow: monitor.sample });
const api = createApi({ proof, monitor, site, board, indexer, prices, history, keeper, deployment: F.deployment, mainnetStatus, sse, startedAt });

// ------------------------------------------------------------------ assistant
const knowledge = buildKnowledge({ root: F.ROOT, out: path.join(F.DATA, "assistant-knowledge.md") });
const isoT = (t) => new Date(t * 1000).toISOString();
async function assistantFacts() {
  const n = await proof.numbers(), k = keeper.status(), s = site.get(), last = proof.lastSettlement();
  const open = indexer.markets().map((m) => indexer.publicMarket(m, nowS())).filter((m) => m.phase === "open").sort((a, b) => a.lockTime - b.lockTime);
  return JSON.stringify({
    now: new Date().toISOString(), network: proof.netLabel(), audit: s.auditUrl || "not audited", token: s.ca || "not launched, no contract address yet", launchAt: s.launchAt ? isoT(s.launchAt) : "not announced",
    links: { x: s.xHandle ? "https://x.com/" + s.xHandle : "opens at launch", telegram: s.telegram || "none", repository: s.repoUrl || "not public yet", pons: s.ponsUrl || "none", chart: s.chartUrl || "none" },
    numbers: Object.fromEntries(Object.entries(n).map(([key, v]) => [key, v.text])), contracts: { ClapperMarkets: dep.ClapperMarkets.address, ClapperFeeReserve: dep.ClapperFeeReserve.address, network: dep.network },
    keeper: { lastRun: k.lastRun ? isoT(k.lastRun) : "not yet", healthy: nowS() - k.lastRun < 300 }, mainnetRead: { block: mainnet.block, chainId: mainnet.chainId }, uptime24h: monitor.uptime().day.uptime,
    lastSettlement: last && { market: last.id, question: last.question, outcome: last.outcomeYes ? "YES" : "NO", round: last.round, tx: last.tx },
    closingNext: open.slice(0, 8).map((m) => ({ id: m.id, question: m.question, locks: isoT(m.lockTime), yesPoolUSDG: Number(m.yesPool) / 1e6, noPoolUSDG: Number(m.noPool) / 1e6 })), statusBoard: board.get(),
  });
}
const assistant = createAssistant({ model: createModel(API_KEY), knowledge, dir: F.DATA, clientOf: auth.client, onError: (m) => errors.add("assistant", m), facts: assistantFacts });
log(`assistant: ${API_KEY ? "on" : "off, no API key"}, knowledge ${Math.round(knowledge.length / 1024)} KB`);

// ------------------------------------------------------------------ /rpc
// An explicit list: anvil also answers eth_sendUnsignedTransaction and friends, which would let anyone act as any account.
const RPC_ALLOW = /^(eth_(blockNumber|call|chainId|estimateGas|createAccessList|feeHistory|gasPrice|maxPriorityFeePerGas|blobBaseFee|getBalance|getBlockByHash|getBlockByNumber|getBlockReceipts|getBlockTransactionCountByHash|getBlockTransactionCountByNumber|getCode|getLogs|getProof|getStorageAt|getTransactionByHash|getTransactionByBlockHashAndIndex|getTransactionByBlockNumberAndIndex|getTransactionCount|getTransactionReceipt|sendRawTransaction|syncing)|net_version|web3_clientVersion)$/;
async function handleRpc(req, res) {
  let body = "";
  for await (const d of req) { body += d; if (body.length > 512_000) return res.writeHead(413).end(); }
  let msg;
  try { msg = JSON.parse(body); } catch { return res.writeHead(400).end("bad json"); }
  const batch = Array.isArray(msg) ? msg : [msg];
  for (const m of batch) {
    if (!RPC_ALLOW.test(m?.method || "")) {
      res.writeHead(200, { "content-type": "application/json" });
      return res.end(JSON.stringify({ jsonrpc: "2.0", id: m?.id ?? null, error: { code: -32601, message: `method ${m?.method} not available on /rpc` } }));
    }
  }
  const ts = await F.now().catch(() => 0);
  const r = await fetch(F.FORK_URL, { method: "POST", headers: { "content-type": "application/json" }, body }).then((x) => x.text()).catch((e) => JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32603, message: "fork unreachable: " + e.message } }));
  // journal user writes so a fork refresh replays them
  for (const m of batch) {
    if (m.method === "eth_sendRawTransaction") F.journal({ op: "raw", ts, raw: m.params[0] });
  }
  res.writeHead(200, { "content-type": "application/json" });
  res.end(r);
}

// ------------------------------------------------------------------ static
const TYPES = { ".html": "text/html; charset=utf-8", ".css": "text/css", ".js": "text/javascript", ".mjs": "text/javascript", ".json": "application/json", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".webp": "image/webp", ".woff2": "font/woff2", ".txt": "text/plain", ".ico": "image/x-icon", ".avif": "image/avif", ".sol": "text/plain; charset=utf-8", ".md": "text/plain; charset=utf-8", ".tgz": "application/gzip" };
const PAGES = { "/": "index.html", "/overview": "overview.html", "/markets": "markets.html", "/activity": "activity.html", "/docs/cli": "cli.html", "/create": "create.html", "/portfolio": "portfolio.html", "/rules": "rules.html", "/status": "status.html", "/docs": "docs.html", "/verify": "verify.html" };
const HIDDEN = /^(admin|admin-login)\.html$/; // served only through /admin and /admin/login
const originOf = (req) => { const h = req.headers.host || ""; return /^[\w.\-]+(:\d+)?$/.test(h) ? `${TRUST_PROXY && req.headers["x-forwarded-proto"] === "https" ? "https" : "http"}://${h}` : ""; };
let nums = {}, numsAt = 0;
/** Live numbers for the HTML. Refreshed in the background, so only the first page waits. */
async function numbers() {
  if (Date.now() - numsAt > 3000) {
    numsAt = Date.now();
    const p = proof.numbers().then((n) => (nums = n)).catch((e) => errors.add("numbers", e.message));
    if (!Object.keys(nums).length) await p;
  }
  return nums;
}
const send = (res, type, text) => { res.writeHead(200, { "content-type": type, "cache-control": "no-cache", "access-control-allow-origin": "*" }); res.end(text); return true; };
function wellKnown(req, res, url) {
  const o = originOf(req), dep = F.deployment(), s = site.get();
  if (url.pathname === "/.well-known/clapper.json") return send(res, TYPES[".json"], JSON.stringify({
    name: "Clapper", chainId: 4663, label: proof.netLabel(), contracts: { ClapperMarkets: dep.ClapperMarkets.address, ClapperFeeReserve: dep.ClapperFeeReserve.address }, token: s.ca || null,
    stats: `${o}/api/v1/stats`, markets: `${o}/api/v1/markets`, proof: `${o}/api/v1/proof`, status: `${o}/api/v1/status`, abi: `${o}/abi.json`, verify: `${o}/verify`, docs: `${o}/docs`, license: `${o}/LICENSE.txt`, repository: s.repoUrl || null, security: `${o}/.well-known/security.txt`,
  }, null, 1));
  if (url.pathname === "/.well-known/security.txt" || url.pathname === "/security.txt") {
    const contact = s.securityContact || s.repoUrl || (s.xHandle ? "https://x.com/" + s.xHandle : `${o}/docs#security`);
    return send(res, TYPES[".txt"], `Contact: ${contact}\nExpires: ${new Date(Date.now() + 180 * 864e5).toISOString().slice(0, 10)}T00:00:00.000Z\nPreferred-Languages: en\nCanonical: ${o}/.well-known/security.txt\nPolicy: ${o}/docs#security\n`);
  }
  if (url.pathname === "/site.json") return send(res, TYPES[".json"], JSON.stringify(publicSite(s, { fork: /fork/.test(dep.network) })));
  if (url.pathname === "/robots.txt") return send(res, TYPES[".txt"], "User-agent: *\nDisallow: /admin\nDisallow: /api/admin\n");
  return false;
}
async function serveStatic(req, res, url) {
  let page = null;
  const go = (to) => { res.writeHead(303, { location: to, "cache-control": "no-store" }); res.end(); };
  if (/^\/admin\/?$/.test(url.pathname)) { if (!auth.session(req)) return go("/admin/login"); page = "admin.html"; }
  if (/^\/admin\/login\/?$/.test(url.pathname)) { if (auth.session(req)) return go("/admin"); page = "admin-login.html"; }
  let rel = page || PAGES[url.pathname.replace(/\/+$/, "") || "/"];
  if (!rel && /^\/market\/\d+\/?$/.test(url.pathname)) rel = "market.html";
  if (!rel) { try { rel = decodeURIComponent(url.pathname).replace(/^\/+/, ""); } catch { return res.writeHead(400).end("bad path"); } }
  const file = path.normalize(path.join(WEB, rel));
  if ((!page && HIDDEN.test(path.relative(WEB, file).toLowerCase())) || !file.startsWith(WEB + path.sep) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
    res.writeHead(404, { "content-type": TYPES[".html"] });
    return res.end(render(fs.readFileSync(path.join(WEB, "404.html"), "utf8"), site.get(), await numbers(), { origin: originOf(req), fork: /fork/.test(dep.network) }));
  }
  const ext = path.extname(file);
  const headers = { "content-type": TYPES[ext] || "application/octet-stream", "x-content-type-options": "nosniff" };
  headers["cache-control"] = ext === ".html" || ext === ".json" ? "no-cache" : /\/(vendor)\//.test(file.replace(/\\/g, "/")) ? "public, max-age=31536000, immutable" : "public, max-age=300";
  if (ext === ".html") headers["content-security-policy"] = "default-src 'self'; script-src 'self' https://cdn.jsdelivr.net; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; font-src 'self'; frame-ancestors 'none'; base-uri 'self'";
  if (page) Object.assign(headers, { "cache-control": "no-store", "x-robots-tag": "noindex, nofollow", "referrer-policy": "no-referrer" });
  let data = fs.readFileSync(file);
  if (ext === ".html") data = Buffer.from(render(data.toString(), site.get(), await numbers(), { origin: originOf(req), fork: /fork/.test(dep.network), board: board.get() }));
  const shown = rel === "market.html" && indexer.market(url.pathname.match(/\d+/)?.[0]);
  if (shown) data = Buffer.from(withMarketHead(data.toString(), shown, site.get().siteUrl));
  if (/\.(html|css|js|mjs|json|svg|txt|sol|md)$/.test(ext) && /\bgzip\b/.test(req.headers["accept-encoding"] || "")) {
    data = zlib.gzipSync(data);
    headers["content-encoding"] = "gzip";
    headers.vary = "accept-encoding";
  }
  res.writeHead(200, headers);
  res.end(data);
}

// ------------------------------------------------------------------ rate limit (per IP, simple window)
const hits = new Map();
function limited(ip) {
  const now = Date.now();
  const h = hits.get(ip) || { n: 0, t: now };
  if (now - h.t > 10_000) { h.n = 0; h.t = now; }
  h.n++;
  hits.set(ip, h);
  return h.n > 600;
}

http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://127.0.0.1");
  if (limited(req.socket.remoteAddress)) return res.writeHead(429).end("slow down");
  try {
    if (url.pathname === "/rpc" && req.method === "POST") return await handleRpc(req, res);
    if (/^\/api\/admin(\/|$)/.test(url.pathname)) return await admin(req, res, url);
    if (url.pathname === "/api/assistant") return await assistant.handle(req, res);
    if (url.pathname.startsWith("/api")) return await api(req, res, url, originOf(req));
    if (req.method === "GET" && wellKnown(req, res, url)) return;
    if (req.method === "GET" && serveArt(res, url, indexer)) return;
    if (req.method !== "GET" && req.method !== "HEAD") return res.writeHead(405).end();
    return await serveStatic(req, res, url);
  } catch (e) {
    log("error " + e.message);
    errors.add("server", e.message);
    if (!res.headersSent) res.writeHead(500).end("server error");
  }
}).listen(PORT, "127.0.0.1", () => log(`Clapper on http://127.0.0.1:${PORT} (fork ${F.FORK_URL}, markets ${dep.ClapperMarkets.address})`));
