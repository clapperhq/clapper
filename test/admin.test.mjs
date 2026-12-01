// Admin login, CSRF, lockout, settings, status cards and the admin API, without the running stack.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { createAuth } from "../server/auth.mjs";
import { clean, createSite, DEFAULTS } from "../server/site.mjs";
import { cleanBoard, createBoard, DEFAULT_BOARD } from "../server/board.mjs";
import { createAdmin, marketArgs, voidability } from "../server/admin.mjs";
import { summarize, createErrorLog } from "../server/monitor.mjs";
import { parts, publicSite, render } from "../server/page.mjs";

const PW = "a long test password";
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "clapper-"));
const auths = async (o = {}) => { const c = { t: 1e12 }; return { c, a: await createAuth({ password: PW, now: () => c.t, ...o }) }; };
/** A tiny browser: keeps cookies, knows its address. */
function client(a, ip = "10.0.0.1", headers = {}) {
  const jar = {};
  const set = (c) => { const [kv] = c.split(";"), i = kv.indexOf("="); jar[kv.slice(0, i)] = kv.slice(i + 1); client.last = c; };
  const req = (h = {}) => ({ headers: { host: "x", cookie: Object.entries(jar).map(([k, v]) => `${k}=${v}`).join("; "), ...headers, ...h }, socket: { remoteAddress: ip } });
  return { jar, set, req, login: (pw, token) => { const t = token ?? a.pre(req(), set); return a.login(req({ "x-csrf-token": t }), pw, set); } };
}

test("right password opens a session; the cookie is httpOnly and SameSite=Strict", async () => {
  const { a } = await auths(), b = client(a), cookies = [];
  const t = a.pre(b.req(), b.set);
  const r = await a.login(b.req({ "x-csrf-token": t }), PW, (c) => { cookies.push(c); b.set(c); });
  assert.equal(r.status, 200);
  const c = cookies.find((x) => x.startsWith("clapper_admin="));
  assert.match(c, /HttpOnly/); assert.match(c, /SameSite=Strict/); assert.match(c, /Path=\//);
  assert.ok(a.session(b.req()));
});
test("wrong password counts down, the fifth locks for 15 minutes, even for the right password", async () => {
  const { a, c } = await auths(), b = client(a);
  for (const left of [4, 3, 2, 1]) { const r = await b.login("nope"); assert.equal(r.status, 401); assert.equal(r.left, left); }
  assert.equal((await b.login("nope")).status, 429);
  assert.equal((await b.login(PW)).status, 429);
  c.t += 15 * 60e3 - 1000; assert.equal((await b.login(PW)).status, 429);
  c.t += 2000; assert.equal((await b.login(PW)).status, 200);
});
test("parallel guesses cannot pass the limit; another address is not locked", async () => {
  const { a } = await auths(), b = client(a);
  a.pre(b.req(), b.set);
  const rs = await Promise.all(Array.from({ length: 12 }, () => b.login("nope")));
  assert.ok(rs.filter((r) => r.status === 401).length <= 4); assert.ok(rs.every((r) => r.status !== 200));
  assert.equal((await client(a, "10.0.0.2").login(PW)).status, 200);
});
test("a forged X-Forwarded-For does not get around the lock", async () => {
  const { a } = await auths();
  for (let i = 0; i < 5; i++) await client(a, "10.0.0.9", { "x-forwarded-for": "1.1.1." + i }).login("nope");
  assert.equal((await client(a, "10.0.0.9", { "x-forwarded-for": "9.9.9.9" }).login(PW)).status, 429);
});
test("login needs its own CSRF token and the same origin", async () => {
  const { a } = await auths(), b = client(a);
  assert.equal((await b.login(PW, "wrong")).status, 403);
  const t = a.pre(b.req(), b.set);
  assert.equal((await a.login(b.req({ "x-csrf-token": t, origin: "https://evil.test" }), PW, b.set)).status, 403);
  assert.equal((await a.login(b.req({ "x-csrf-token": t, origin: "http://x" }), PW, b.set)).status, 200);
});
test("sessions end by logout, by idle time and by age; a made-up cookie is nothing", async () => {
  const { a, c } = await auths(), b = client(a);
  await b.login(PW); a.logout(b.req(), b.set); assert.equal(a.session(b.req()), null);
  await b.login(PW); c.t += 2 * 3600e3 + 1; assert.equal(a.session(b.req()), null);
  await b.login(PW); for (let i = 0; i < 8; i++) { c.t += 3600e3; a.session(b.req()); } c.t += 1000; assert.equal(a.session(b.req()), null);
  b.jar.clapper_admin = "made-up"; assert.equal(a.session(b.req()), null);
});
test("a short or missing password switches login off", async () => {
  for (const password of [undefined, "", "short"]) { const a = await createAuth({ password }); assert.equal(a.enabled, false); assert.equal((await client(a).login("")).status, 503); }
});

test("settings: good values are kept, bad ones name the field", () => {
  assert.equal(clean({ xHandle: "@clapper" }).xHandle, "clapper");
  assert.equal(clean({ ca: "" }).ca, "");
  assert.equal(clean({ launchAt: "" }).launchAt, null);
  for (const [k, v, re] of [["ca", "0x12", /Contract address/], ["ca", "0x" + "0".repeat(40), /Contract/], ["xHandle", "a b", /X handle/], ["ponsUrl", "javascript:alert(1)", /Pons/], ["chartUrl", "http://x.com", /Chart/], ["telegram", "https://evil.test/x", /Telegram/], ["bannerText", "x".repeat(161), /Banner/], ["honestyNote", "x".repeat(81), /Honesty/], ["auditUrl", "ftp://x", /Audit/], ["launchAt", 5, /Launch/], ["featured", [-1], /Featured/], ["nope", 1, /unknown/], ["__proto__x", 1, /unknown/]]) assert.throws(() => clean({ [k]: v }), re, k);
});
test("settings survive a restart; a banner needs text; a broken file falls back to defaults", () => {
  const d = tmp(), s = createSite(d);
  assert.throws(() => s.save({ bannerOn: true }), /Banner/);
  s.save({ xHandle: "clapper", bannerText: "Hello", bannerOn: true });
  assert.equal(createSite(d).get().bannerText, "Hello");
  fs.writeFileSync(path.join(d, "site.json"), '{"ca":"<script>"}');
  assert.equal(createSite(d).get().ca, "");
});
test("status cards: lines and links are checked, saved and reloaded", () => {
  const d = tmp(), b = createBoard(d), next = { built: [{ t: "One", href: "/docs" }], notBuilt: [], notDone: [{ t: "Audit", href: "" }] };
  assert.deepEqual(b.get(), DEFAULT_BOARD);
  b.save(next); assert.deepEqual(createBoard(d).get(), next);
  for (const href of ["javascript:alert(1)", "//evil.test", "http://x.com", "/\\evil"]) assert.throws(() => cleanBoard({ ...next, built: [{ t: "x", href }] }), /link/);
  assert.throws(() => cleanBoard({ ...next, built: Array(9).fill({ t: "x", href: "" }) }), /at most 8/);
  assert.throws(() => cleanBoard({ ...next, extra: [] }), /unknown/);
});
test("pages: empty CA is a Coming soon pill, text is escaped, honesty facts cannot be reworded", () => {
  const s = createSite(tmp()).get();
  assert.match(parts(s).bar, /Coming soon/);
  assert.match(parts(s).honesty, /Running on a mainnet fork until launch.*not audited.*source/);
  const p = parts({ ...s, ca: "0x" + "ab".repeat(20), bannerOn: true, bannerText: "<img src=x>", honestyNote: "<b>" });
  assert.ok(!/Coming soon/.test(p.bar)); assert.ok(p.bar.includes("ab".repeat(20)));
  assert.ok(!p.banner.includes("<img")); assert.ok(!p.honesty.includes("<b>"));
  assert.equal(parts({ ...s, honestyOn: false }).honesty, "");
  assert.equal(render('<b data-num="a">.</b><!--site:board-->', s, { a: { text: "7<" } }, {}), '<b data-num="a">7&lt;</b>');
});
test("X and GitHub: a set value is a link in hero, nav and footer, an empty one a Soon chip and no link", () => {
  const s = createSite(tmp()).get(), on = parts(s), off = parts({ ...s, xHandle: "", repoUrl: "" });
  assert.match(on.socials, /href="https:\/\/x\.com\/clappermarkets"[^>]*aria-label="Clapper on X[^>]*>.*href="https:\/\/github\.com\/clappermarkets\/clapper"[^>]*aria-label="Clapper source on GitHub"/);
  assert.ok(!/<a/.test(off.socials)); assert.equal(off.socials.match(/Soon/g).length, 2); assert.match(off.elsewhere, /X: soon/);
  assert.match(render("<!--site:socials-->", s, {}), /^<span class="ds" data-site="socials"><a class="icb"/);
  assert.equal(clean({ xHandle: "", repoUrl: "" }).repoUrl, ""); assert.throws(() => clean({ repoUrl: "https://evil.test/x" }), /Repository/);
  const d = tmp(); createSite(d).save({ xHandle: "", repoUrl: "" }); assert.equal(createSite(d).get().xHandle, "");
});
test("CA box: Coming soon, then Copy, Explorer, Buy on Pons and Chart; a missing link is never dead", () => {
  const s = createSite(tmp()).get(), ca = "0x" + "ab".repeat(20);
  assert.equal(s.ca, ""); assert.ok(!/data-copy|Explorer|Chart|Buy/.test(parts({ ...s, ponsUrl: "https://a.test/", chartUrl: "https://b.test/" }).bar));
  const b = parts({ ...s, ca, ponsUrl: "https://a.test/" }).bar;
  assert.ok(b.includes(`data-copy="${ca}"`) && b.includes(`/token/${ca}"`)); assert.match(b, /<a [^>]*a\.test[^>]*>Buy on Pons<\/a>/); assert.match(b, /Chart: soon/);
});
test("site.json: public values only, rev moves with every change and matches the page", () => {
  const s = createSite(tmp()).get(), a = publicSite({ ...s, securityContact: "mailto:x@y.test" }), b = publicSite({ ...s, ca: "0x" + "ab".repeat(20) });
  assert.notEqual(a.rev, b.rev); assert.ok(!JSON.stringify(a).includes("y.test"));
  assert.ok(render("<!--site:rev-->", s, {}).includes(a.rev));
  assert.equal(clean({ siteUrl: "https://clappermarkets.com/" }).siteUrl, "https://clappermarkets.com"); assert.throws(() => clean({ siteUrl: "https://a.test/b" }), /Site URL/);
});
test("uptime: gaps after the first sample count as down, time before it is unknown", () => {
  const now = 1_800_000_000, s = Array.from({ length: 30 }, (_, i) => ({ t: now - 3600 + i * 60, ok: true }));
  const u = summarize(s, now, 24, 48);
  assert.equal(u.expected, 60); assert.equal(u.ok, 30); assert.equal(u.uptime, 0.5);
  assert.equal(u.buckets[0].up, null); assert.equal(u.buckets.at(-2).up, 1); assert.equal(u.buckets.at(-1).up, 0);
  assert.equal(summarize([], now).uptime, null);
});
test("error log counts repeats and survives a restart", () => {
  const d = tmp(), e = createErrorLog(d);
  e.add("rpc", "down"); e.add("rpc", "down"); e.add("keeper", "x");
  assert.equal(createErrorLog(d).list().length, 2);
  assert.equal(createErrorLog(d).list().find((x) => x.source === "rpc").n, 2);
});

test("an admin may void only what the contract allows anyone to void", () => {
  const m = { chainState: "OPEN", yesPool: "5", noPool: "0", lockTime: 100 };
  assert.equal(voidability(m, 100).can, true);
  assert.match(voidability(m, 99).why, /not before/);
  assert.match(voidability({ ...m, noPool: "1" }, 200).why, /both sides/);
  assert.match(voidability({ ...m, chainState: "SETTLED" }, 200).why, /settled/);
});
test("the create form is checked before anything is sent", () => {
  const now = 1_800_000_000, ok = { symbol: "BTC", kind: "ABOVE", strike: "60000", lockTime: now + 3600, settleTime: now + 7200 };
  assert.equal(marketArgs(ok, now).a, 6_000_000_000_000n);
  for (const bad of [{ symbol: "DOGE" }, { symbol: "constructor" }, { kind: "x" }, { strike: "-1" }, { strike: "abc" }, { lockTime: now }, { settleTime: now + 3600 }, { settleTime: now + 36 * 86400 }, { kind: "RANGE", low: "2", high: "1" }, { kind: "MOVE_UP", movePct: "51" }]) assert.throws(() => marketArgs({ ...ok, ...bad }, now), JSON.stringify(bad));
});

// ------------------------------------------------------------------ the HTTP surface
async function panel() {
  const d = tmp(), auth = await createAuth({ password: PW }), site = createSite(d), board = createBoard(d);
  let runs = 0;
  const h = createAdmin({ auth, site, board, dir: d, errors: createErrorLog(d), monitor: { last: () => null }, proof: {}, keeper: { status: () => ({ lastRun: 1, lastError: "" }), run: async () => { runs++; } }, indexer: { market: (id) => (id === "7" ? { id: 7, chainState: "OPEN", yesPool: "1", noPool: "1", lockTime: 1 } : null), markets: () => [] }, deployment: () => ({}), mainnetStatus: () => ({}), nowS: () => 2, sampleNow: async () => {} });
  const srv = http.createServer((q, s) => h(q, s, new URL(q.url, "http://x")));
  await new Promise((ok) => srv.listen(0, "127.0.0.1", ok));
  const base = `http://127.0.0.1:${srv.address().port}/api/admin/`, jar = {};
  const call = async (p, body, h2 = {}) => {
    const r = await fetch(base + p, { method: body === undefined ? "GET" : "POST", body: body === undefined ? undefined : JSON.stringify(body), headers: { cookie: Object.entries(jar).map(([k, v]) => `${k}=${v}`).join("; "), ...(body === undefined ? {} : { "content-type": "application/json" }), ...h2 } });
    for (const c of r.headers.getSetCookie()) { const [kv] = c.split(";"), i = kv.indexOf("="); jar[kv.slice(0, i)] = kv.slice(i + 1); }
    return { status: r.status, body: await r.json(), headers: r.headers };
  };
  const login = async () => { const s = (await call("session")).body.data; return (await call("login", { password: PW }, { "x-csrf-token": s.csrf })).body.data.csrf; };
  return { call, login, site, board, d, runs: () => runs, close: () => { srv.closeAllConnections(); srv.close(); } };
}
test("logged out: every admin route but session and login answers 401", async () => {
  const p = await panel();
  for (const g of ["overview", "settings", "markets", "errors", "board"]) assert.equal((await p.call(g)).status, 401, g);
  for (const g of ["settings", "board", "keeper/run", "rpc/probe", "markets", "markets/7/void", "markets/7/feature", "logout"]) assert.equal((await p.call(g, {})).status, 401, g);
  assert.equal((await p.call("session")).body.data.authed, false);
  assert.equal(p.runs(), 0); p.close();
});
test("logged in: a POST without the CSRF token or from another origin is refused and changes nothing", async () => {
  const p = await panel(), csrf = await p.login();
  assert.equal((await p.call("settings", { xHandle: "evil" })).status, 403);
  assert.equal((await p.call("settings", { xHandle: "evil" }, { "x-csrf-token": "x" })).status, 403);
  assert.equal((await p.call("settings", { xHandle: "evil" }, { "x-csrf-token": csrf, origin: "https://evil.test" })).status, 403);
  assert.equal((await p.call("settings", { xHandle: "evil" }, { "x-csrf-token": csrf, "content-type": "text/plain" })).status, 415);
  assert.equal(p.site.get().xHandle, DEFAULTS.xHandle);
  const r = await p.call("settings", { xHandle: "good" }, { "x-csrf-token": csrf });
  assert.equal(r.status, 200); assert.equal(r.headers.get("cache-control"), "no-store"); assert.equal(p.site.get().xHandle, "good");
  assert.equal((await p.call("settings", { ca: "0x1" }, { "x-csrf-token": csrf })).status, 400);
  p.close();
});
test("keeper, status cards, feature and void follow their rules; every action is in the audit log", async () => {
  const p = await panel(), h = { "x-csrf-token": await p.login() };
  assert.equal((await p.call("keeper/run", {}, h)).status, 200); assert.equal(p.runs(), 1);
  assert.equal((await p.call("board", { built: [{ t: "A", href: "" }], notBuilt: [], notDone: [] }, h)).status, 200);
  assert.equal(p.board.get().built[0].t, "A");
  assert.equal((await p.call("board", { built: "x" }, h)).status, 400);
  assert.equal((await p.call("markets/7/feature", { on: true }, h)).body.data.featured, true);
  assert.deepEqual(p.site.get().featured, [7]);
  assert.equal((await p.call("markets/8/feature", { on: true }, h)).status, 404);
  for (const x of ["withdraw", "settle", "constructor", "markets/7/settle"]) assert.equal((await p.call(x, {}, h)).status, 404, x);
  const log = fs.readFileSync(path.join(p.d, "admin.jsonl"), "utf8");
  for (const a of ["login", "keeper run", "status board", "feature"]) assert.ok(log.includes(`"${a}"`), a);
  assert.ok(!log.includes(PW));
  await p.call("logout", {}, h); assert.equal((await p.call("settings")).status, 401);
  p.close();
});
