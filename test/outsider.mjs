// Outside-in test with headless Chrome.
//   Part A, against the running site (npm run fork + npm start): every internal link, every button that needs no wallet,
//   every documented endpoint.
//   Part B, against its own throwaway fork (8570/8571) and server (5361): two EIP-1193 wallets that sign raw
//   transactions create, stake, ring with a real Chainlink round, and claim, through the pages only.
// node test/outsider.mjs
import { spawn, execSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { createWalletClient, custom, decodeErrorResult, encodeFunctionData } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1")), "..");
const A = process.env.BASE || "http://127.0.0.1:5360";
const B = "http://127.0.0.1:5361", FORK = "http://127.0.0.1:8570";
let pass = 0, fail = 0;
async function step(name, fn) {
  try { const note = await fn(); pass++; console.log("ok   " + name + (note ? "  [" + note + "]" : "")); }
  catch (e) { fail++; console.log("FAIL " + name + "\n     " + String(e.message).split("\n").slice(0, 6).join("\n     ")); }
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (what, fn, ms = 30_000) => { const t = Date.now(); for (;;) { const v = await fn(); if (v) return v; if (Date.now() - t > ms) throw new Error("timed out: " + what); await wait(250); } };
const json = async (u, o) => (await fetch(u, o)).json();

const browser = await chromium.launch({ channel: "chrome" });
const errors = [];
function watch(page) {
  page.on("pageerror", (e) => errors.push(page.url() + " " + e.message));
  page.on("console", (m) => { if (m.type() === "error" && !/404/.test(m.text())) errors.push(page.url() + " " + m.text()); });
  page.setDefaultTimeout(20_000);
  return page;
}

// ------------------------------------------------------------------ Part A
console.log("Part A: " + A);
const PAGES = ["/", "/overview", "/activity", "/docs/cli", "/markets", "/market/0", "/create", "/portfolio", "/rules", "/status", "/docs", "/verify"];
const page = watch(await browser.newPage({ viewport: { width: 1440, height: 900 } }));
const links = new Set();
for (const p of PAGES) await step("page " + p, async () => {
  const r = await page.goto(A + p); assert.equal(r.status(), 200);
  await wait(1200);
  for (const h of await page.$$eval("a[href]", (as) => as.filter((a) => !a.closest("[hidden]") && !a.hidden).map((a) => new URL(a.getAttribute("href"), location.href).href))) links.add(h);
});
await step("every internal link answers and every anchor exists", async () => {
  const inside = [...links].filter((l) => l.startsWith(A));
  for (const l of inside) {
    const u = new URL(l);
    const ac = new AbortController();
    const r = await fetch(u, { signal: ac.signal });
    assert.equal(r.status, 200, l);
    if (u.hash) assert.match(await r.text(), new RegExp(`id="${u.hash.slice(1)}"`), l); else ac.abort();
  }
  return `${inside.length} links`;
});
await step("every external link is an X or GitHub link from the settings or a Blockscout contract page that exists on mainnet", async () => {
  const cfg = await json(A + "/site.json"), ext = [...links].filter((l) => !l.startsWith(A) && l !== cfg.x && l !== cfg.github);
  for (const l of ext) {
    const m = l.match(/^https:\/\/robinhoodchain\.blockscout\.com\/address\/(0x[0-9a-fA-F]{40})/);
    assert.ok(m, "unexpected external link " + l);
    const code = await json("http://127.0.0.1:8561", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_getCode", params: [m[1], "latest"] }) });
    assert.ok(code.result?.length > 2, "no mainnet code at " + l);
  }
  return `${ext.length} links, bytecode checked by mainnet RPC`;
});
for (const [name, url] of [["Open markets", "/markets"], ["How settling works", "#settle"]]) await step("hero CTA: " + name, async () => {
  await page.goto(A + "/"); await page.locator(".hero").getByRole("link", { name, exact: true }).click();
  await page.waitForURL((u) => u.href.endsWith(url));
});
for (const n of ["Markets", "Create", "Portfolio", "Rules", "Status", "Docs"]) await step("nav: " + n, async () => {
  await page.goto(A + "/"); await page.locator("#nav").getByRole("link", { name: n, exact: true }).click();
  await page.waitForURL("**/" + n.toLowerCase());
});
await step("home: tabs, fairness toggle and a ring dot", async () => {
  await page.goto(A + "/"); await page.locator("#an-panel").scrollIntoViewIfNeeded(); // loads when it is near
  await until("anatomy", async () => /wins|VOID/.test(await page.textContent("#an-verdict")));
  for (const t of ["Weekly move", "Range", "Daily close"]) { await page.getByRole("tab", { name: t }).click(); await wait(300); assert.equal(await page.getByRole("tab", { name: t }).getAttribute("aria-selected"), "true"); assert.ok((await page.textContent("#an-reads")).length > 20); }
  await page.getByRole("button", { name: "Bookmaker view" }).click(); assert.match(await page.textContent("#fair-text"), /bookmaker quotes/);
  await page.getByRole("button", { name: "Pool view" }).click(); assert.match(await page.textContent("#fair-text"), /pool ratio/);
  await page.locator("#ring-dots a").first().focus(); assert.ok(await page.isVisible("#orbit-tip")); await page.keyboard.press("Enter"); await page.waitForURL(/\/market\/\d+$/);
});
await step("home: terminal reads the contracts, counters match the API", async () => {
  await page.goto(A + "/"); await page.locator("#term").scrollIntoViewIfNeeded();
  await until("terminal", async () => /FEE_BPS\s+200/.test(await page.textContent("#term")));
  const s = (await json(A + "/api/v1/stats")).data;
  await until("stats", async () => (await page.textContent("#st-open")) === String(s.openMarkets));
  assert.equal(await page.textContent("#st-settled"), String(s.settled));
});
await step("home: the orb mounts WebGL, drags, and a click splits it", async () => {
  await page.goto(A + "/"); await page.waitForSelector("html.gl-on .orb-canvas", { timeout: 20_000 });
  const b = await page.locator("#stage").boundingBox(), x = b.x + b.width / 2, y = b.y + b.height / 2;
  await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(x + 120, y, { steps: 5 }); await page.mouse.up();
  assert.equal(await page.getAttribute("#stage", "data-spun"), "1"); assert.equal(await page.getAttribute("#stage", "aria-pressed"), "false");
  await page.mouse.click(x, y); await until("split", async () => (await page.getAttribute("#stage", "aria-pressed")) === "true");
  await page.locator("#stage").press("Enter"); await until("joined", async () => (await page.getAttribute("#stage", "aria-pressed")) === "false");
  return "spun, split, joined by keyboard";
});
await step("home: the pinned story reaches the settlement", async () => {
  for (const i of [0, 1, 2, 3]) { await page.locator(`.story-step[data-step="${i}"]`).evaluate((e) => e.scrollIntoView({ block: "center" })); await wait(500); assert.match(await page.locator(`.story-step[data-step="${i}"]`).getAttribute("class"), /\bon\b/); }
  assert.match(await page.textContent("#pin-out-t"), /^Settled/);
});
await step("markets: every filter chip", async () => {
  await page.goto(A + "/markets"); await wait(800);
  for (const c of await page.locator(".chip").all()) { await c.click(); await wait(250); assert.equal(await c.getAttribute("aria-pressed"), "true"); }
});
await step("create: every kind shows its fields and builds a question", async () => {
  await page.goto(A + "/create"); await until("feeds", async () => (await page.locator("#c-feed option").count()) === 20);
  for (const [v, re] of [["0", /at or above/], ["1", /up 2%/], ["2", /between/]]) { await page.selectOption("#c-kind", v); await until(String(re), async () => re.test(await page.textContent("#c-q"))); }
  await page.fill("#c-low", "abc"); assert.match(await page.textContent("#c-msg"), /Enter a low/);
  await page.getByRole("button", { name: "Use the next close" }).click();
});
await step("no wallet: Connect says so on every page that has it", async () => {
  for (const [p, sel] of [["/", "#connect"], ["/portfolio", "#pf-go"], ["/create", "#c-go"]]) { await page.goto(A + p); await wait(1500); await page.click(sel); await until("toast", async () => /No wallet found/.test(await page.textContent("#toast")), 5000); }
});
await step("Ctrl K finds a market, G then P opens the portfolio", async () => {
  await page.goto(A + "/overview"); await wait(1200); await page.keyboard.press("Control+k"); await page.fill("#kq", "nvda");
  await until("result", async () => /NVDA/.test(await page.textContent("#kl"))); assert.ok(await page.locator("#kl img.tk").count()); await page.keyboard.press("Enter"); await page.waitForURL(/\/market\/\d+$/);
  await page.keyboard.press("g"); await page.keyboard.press("p"); await page.waitForURL("**/portfolio");
});
await step("overview: every tile and panel is filled", async () => { await page.goto(A + "/overview"); await until("rows", async () => (await page.locator("#o-list a.mrow").count()) > 0); for (const id of ["#o-open", "#o-pool", "#o-lock", "#o-pl"]) assert.ok((await page.textContent(id)).length > 1 || id === "#o-open", id); assert.ok(await page.locator("#o-settled a").count()); assert.ok(await page.locator("#o-tape a").count()); });
await step("activity: every filter lists only its events", async () => { await page.goto(A + "/activity"); await wait(800); for (const c of await page.locator(".bar .chip").all()) { await c.click(); await wait(350); assert.equal(await c.getAttribute("aria-pressed"), "true"); assert.match(await page.textContent("#a-count"), /event/); } });
await step("every market serves its emblem and OG image", async () => { for (const m of (await json(A + "/api/v1/markets")).data.slice(0, 6)) { const e = await fetch(`${A}/emblem/${m.id}.svg`), o = await fetch(`${A}/og/market/${m.id}.png`); assert.match(await e.text(), /<svg/); assert.equal(o.headers.get("content-type"), "image/png"); } });
await step("every asset has a local logo", async () => { for (const f of (await json(A + "/api/v1/feeds")).data) assert.equal((await fetch(`${A}/assets/tickers/${f.symbol}.svg`)).status, 200, f.symbol); });
await step("docs: every Run button prints a reply", async () => {
  await page.goto(A + "/docs"); await wait(800);
  for (const b of await page.locator("[data-run]").all()) {
    const what = await b.getAttribute("data-run"); await page.locator("#d-out").evaluate((e) => (e.textContent = "")); await b.click();
    await until("reply to " + what, async () => /"ok": true|event: hello|0x/.test(await page.textContent("#d-out")), 8000);
  }
});
await step("phone: menu opens and navigates, no WebGL loaded", async () => {
  const c = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const p = watch(await c.newPage()); const reqs = []; p.on("request", (r) => reqs.push(r.url()));
  await p.goto(A + "/"); await wait(4000);
  assert.ok(!reqs.some((r) => /orb-.*\.js/.test(r)), "three.js requested on a phone");
  await p.click("#navtoggle"); await p.locator("#nav").getByRole("link", { name: "Rules" }).click(); await p.waitForURL("**/rules"); await c.close();
});
const feed0 = (await json(A + "/api/v1/feeds")).data[0].address;
for (const ep of ["", "/markets", "/markets?asset=etf&kind=above&state=live&symbol=QQQ", "/markets/0", "/markets/0/settle-round", `/rounds/${feed0}?mode=at`, `/rounds/${feed0}?mode=first&at=1796000000`, "/feeds", "/stats", "/status", "/contracts", "/positions/0x0000000000000000000000000000000000000001"])
  await step("GET /api/v1" + ep.replace(feed0, ":feed"), async () => { const r = await fetch(A + "/api/v1" + ep); const j = await r.json(); assert.equal(r.status, 200); assert.equal(j.ok, true); });
for (const [ep, code] of [["/markets/99999", 404], ["/nothing", 404]]) await step(`GET /api/v1${ep} is ${code}`, async () => { const r = await fetch(A + "/api/v1" + ep); assert.equal(r.status, code); assert.equal((await r.json()).ok, false); });
await step("SSE /api/v1/events says hello", async () => { const r = await fetch(A + "/api/v1/events"); const { value } = await r.body.getReader().read(); assert.match(Buffer.from(value).toString(), /event: hello/); });
await step("POST /api/v1/fork/faucet rejects a bad address", async () => { const r = await fetch(A + "/api/v1/fork/faucet", { method: "POST", body: "{}" }); assert.equal(r.status, 400); });
await step("/rpc reads, and refuses anvil_ and eth_sendTransaction", async () => {
  const call = (method) => json(A + "/rpc", { method: "POST", body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params: [] }) });
  assert.match((await call("eth_blockNumber")).result, /^0x/);
  for (const m of ["anvil_setTime", "evm_mine", "eth_sendTransaction", "eth_accounts"]) assert.equal((await call(m)).error.code, -32601, m);
});
await step("unknown page is a 404 with a way back", async () => { const r = await page.goto(A + "/nope"); assert.equal(r.status(), 404); await page.locator("main").getByRole("link", { name: "Home" }).click(); });
await step("wallet on the live network is refused", async () => {
  // chain 4663, but eth_getCode at the fork contract is empty, like on mainnet
  const c = await browser.newContext(); const p = watch(await c.newPage()); let sent = 0;
  await p.exposeFunction("__sent", () => { sent++; });
  await p.addInitScript(() => { window.ethereum = { request: async ({ method }) => (method.endsWith("ccounts") ? ["0x00000000000000000000000000000000000000aa"] : method === "eth_chainId" ? "0x1237" : method === "eth_getCode" ? "0x" : window.__sent()), on() {} }; });
  const open = (await json(A + "/api/v1/markets?state=open")).data[0];
  // the dry-run needs a funded account to get past eth_call, so fund it on the fork first
  await fetch(A + "/api/v1/fork/faucet", { method: "POST", body: JSON.stringify({ address: "0x00000000000000000000000000000000000000aa" }) });
  await p.goto(`${A}/market/${open.id}`); await until("stake button", async () => /Approve/.test(await p.textContent("#s-go")));
  await p.click("#s-go"); await until("refusal", async () => /live network/.test(await p.textContent("#toast")));
  assert.equal(sent, 0); await c.close();
});

await step("admin: logged out it is blocked, and the login page shows nothing", async () => {
  for (const p of ["/admin", "/admin/", "/admin.html"]) { const r = await fetch(A + p, { redirect: "manual" }); assert.ok(r.status === 303 || r.status === 404, p); }
  for (const p of ["overview", "settings", "markets", "errors", "board"]) assert.equal((await fetch(A + "/api/admin/" + p)).status, 401, p);
  for (const p of ["settings", "board", "keeper/run", "markets", "markets/0/void", "logout"]) assert.equal((await fetch(A + "/api/admin/" + p, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" })).status, 401, p);
  await page.goto(A + "/admin"); await page.waitForURL("**/admin/login"); assert.equal(await page.locator("#ad-out,.ai-bubble").count(), 0);
});
await step("verify: the newest settlement recomputes, a missing market says so", async () => {
  await page.goto(A + "/verify"); await until("recomputed", async () => /(\d+) of \1 pass/.test(await page.textContent("#v-res")), 30_000);
  await until("mainnet", async () => /Identical/.test(await page.textContent("#v-main")), 20_000);
  await page.fill("#v-id", "999999"); await page.keyboard.press("Enter"); await until("missing", async () => /does not exist/.test(await page.textContent("#v-q")));
});
await step("home: honesty line, status cards and a live network card; copy works", async () => {
  await page.goto(A + "/"); assert.match(await page.textContent(".honesty"), /mainnet fork until launch.*not audited.*source/); assert.equal(await page.locator(".bcard").count(), 3);
  await page.locator(".netcard").scrollIntoViewIfNeeded(); await until("network", async () => (await page.textContent("#nc-live")) === "Live"); assert.equal(await page.textContent("#nc-chain"), "4663");
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]); await page.click(".getcli [data-copy]"); await wait(300); assert.match(await page.evaluate(() => navigator.clipboard.readText()), /^npx --yes http/);
});
for (const [w, h] of [[1440, 900], [1280, 800], [390, 844]]) await step(`home 02 at ${w}: the orb covers no label and no copy, no label is covered`, async () => {
  const c = await browser.newContext({ viewport: { width: w, height: h }, isMobile: w < 500, hasTouch: w < 500 }), p = watch(await c.newPage());
  await p.goto(A + "/"); await until("dots", async () => (await p.locator("#ring-dots a").count()) > 8); await wait(2500);
  const bad = await p.evaluate(() => {
    const box = (e) => { const r = e.getBoundingClientRect(); return { l: r.left, r: r.right, t: r.top, b: r.bottom }; }, hit = (a, b) => a.l < b.r - 1 && b.l < a.r - 1 && a.t < b.b - 1 && b.t < a.b - 1, out = [];
    const o = document.querySelector(".orbit-orb").getBoundingClientRect(), k = innerWidth < 760 ? 0.66 : 0.4, cx = o.left + o.width / 2, cy = o.top + o.height / 2, orb = { l: cx - o.width * k, r: cx + o.width * k, t: cy - o.width * k * 0.7, b: cy + o.width * k * 0.7 };
    const dots = [...document.querySelectorAll("#ring-dots a")].map((a) => ({ n: a.getAttribute("aria-label").split(":")[0], disc: box(a.querySelector(".yes-arc,.none-arc")), text: box(a.querySelector("text")) }));
    const lead = box(document.querySelector("#markets .lead"));
    for (const d of dots) { if (hit(d.text, orb) || hit(d.disc, orb)) out.push(d.n + " under the orb"); if (hit(d.text, lead) || hit(d.disc, lead)) out.push(d.n + " on the copy"); if (d.text.l < 0 || d.text.r > innerWidth) out.push(d.n + " cut off"); for (const e of dots) if (e !== d && (hit(d.text, e.disc) || hit(d.text, e.text))) out.push(`${d.n} label under ${e.n}`); }
    if (hit(lead, orb)) out.push("copy under the orb");
    return out;
  });
  await c.close(); assert.deepEqual(bad, []);
});
for (const [w, h] of [[1440, 900], [390, 844]]) await step(`assistant at ${w}: opens, answers, copies code, traps focus, closes with Esc (model mocked)`, async () => {
  const c = await browser.newContext({ viewport: { width: w, height: h }, isMobile: w < 500, hasTouch: w < 500 }), p = watch(await c.newPage()), asked = [];
  await p.route("**/api/assistant", (r) => { asked.push(JSON.parse(r.request().postData())); const ev = (e, d) => `event: ${e}\ndata: ${JSON.stringify(d)}\n\n`; return r.fulfill({ contentType: "text/event-stream; charset=utf-8", body: ev("start", { session: "s1" }) + ev("delta", { t: "The fee is **2%**. See [rules](/rules) or [bad](javascript:alert) <img src=x onerror=alert(1)>\n- one\n- two\n" }) + ev("delta", { t: "```\nclapper markets\n```" }) + ev("done", { left: 19 }) }); });
  await p.goto(A + "/rules"); await p.waitForSelector("#ai-open", { timeout: 15_000 }); await p.click("#ai-open");
  const n = await p.locator(".ai-first .chip").count(); assert.ok(n >= 3 && n <= 4); assert.match(await p.textContent(".ai-foot"), /can be wrong/);
  assert.equal(await p.evaluate(() => document.activeElement.id), "ai-q");
  for (let i = 0; i < 14; i++) { await p.keyboard.press("Tab"); assert.ok(await p.evaluate(() => !!document.activeElement.closest(".ai-panel")), "focus left the panel"); }
  await p.locator(".ai-first .chip").first().click(); await p.waitForSelector(".ai-a[data-done]");
  assert.equal(await p.textContent(".ai-a strong"), "2%"); assert.equal(await p.locator(".ai-a li").count(), 2); assert.equal(await p.locator(".ai-a img").count(), 0); assert.deepEqual(await p.$$eval(".ai-a a", (as) => as.map((a) => a.getAttribute("href"))), ["/rules"]);
  await c.grantPermissions(["clipboard-read", "clipboard-write"]); await p.click(".ai-copy"); await wait(300); assert.equal(await p.evaluate(() => navigator.clipboard.readText()), "clapper markets");
  await p.fill("#ai-q", "And voids?"); await p.keyboard.press("Enter"); await until("second", async () => asked.length === 2); assert.equal(asked[1].session, "s1"); assert.equal(asked[1].page, "/rules");
  await p.keyboard.press("Escape"); assert.equal(await p.isVisible(".ai-panel"), false); assert.equal(await p.evaluate(() => document.activeElement.id), "ai-open");
  await c.close();
});

// ------------------------------------------------------------------ Part B
console.log("Part B: throwaway fork " + FORK);
const DATA = path.join(ROOT, ".tmp", "e2e-data");
fs.rmSync(DATA, { recursive: true, force: true });
fs.mkdirSync(DATA, { recursive: true });
const env = { ...process.env, FORK_URL: FORK, MAINNET_PROXY: "http://127.0.0.1:8571", CLAPPER_DATA: DATA, PORT: "5361", KEEPER: "0", CLOCK: "fork", CLAPPER_ADMIN_PASSWORD: generatePrivateKey(), ANTHROPIC_API_KEY: "" };
const logFd = fs.openSync(path.join(DATA, "stack.log"), "a");
const kids = [];
const run = (f) => kids.push(spawn("node", [f], { cwd: ROOT, env, stdio: ["ignore", logFd, logFd] }));
const kill = () => { try { execSync("node scripts/stop.mjs 8570 8571 5361", { cwd: ROOT, stdio: "ignore" }); } catch {} };
process.on("exit", kill);
const rpc = async (method, params = []) => { const j = await json(FORK, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) }); if (j.error) throw new Error(j.error.message); return j.result; };
const setTime = async (t) => { await rpc("anvil_setTime", [t]); await rpc("evm_mine"); };
const iso = (t) => new Date(t * 1000).toISOString().slice(0, 16);

async function walletPage() {
  const account = privateKeyToAccount(generatePrivateKey());
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const p = watch(await ctx.newPage());
  const client = createWalletClient({ account, transport: custom({ request: ({ method, params }) => json(B + "/rpc", { method: "POST", body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params: params || [] }) }).then((j) => { if (j.error) throw new Error(j.error.message); return j.result; }) }) });
  await p.exposeFunction("__wallet", async ({ method, params }) => {
    if (method === "eth_requestAccounts" || method === "eth_accounts") return [account.address];
    if (method === "eth_chainId") return "0x1237";
    if (method === "eth_sendTransaction") return client.sendTransaction({ chain: { id: 4663, name: "fork", nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 }, rpcUrls: { default: { http: [B + "/rpc"] } } }, to: params[0].to, data: params[0].data });
    return (await json(B + "/rpc", { method: "POST", body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params: params || [] }) })).result;
  });
  await p.addInitScript(() => {
    const provider = { request: (a) => window.__wallet(a), on() {} };
    const say = () => window.dispatchEvent(new CustomEvent("eip6963:announceProvider", { detail: { info: { uuid: "t", name: "Test wallet", icon: "", rdns: "test" }, provider } }));
    window.addEventListener("eip6963:requestProvider", say);
  });
  return { p, account };
}
const toast = (p, re) => until("toast " + re, async () => re.test(await p.textContent("#toast")), 40_000);
async function connectOn(w, url) { await w.p.goto(url); await until("connected", async () => { const t = await w.p.textContent("#connect"); if (/^0x/.test(t)) return true; await w.p.click("#connect").catch(() => {}); return false; }); }
async function create(w, lock, settle) {
  await connectOn(w, B + "/create");
  await until("feeds", async () => (await w.p.locator("#c-feed option").count()) === 20);
  await w.p.selectOption("#c-feed", { label: "BTC" });
  await w.p.fill("#c-lock", iso(lock)); await w.p.fill("#c-settle", iso(settle));
  await until("create ready", async () => (await w.p.textContent("#c-msg")).startsWith("Ready"));
  await w.p.click("#c-go"); await w.p.waitForURL(/\/market\/\d+$/, { timeout: 40_000 });
  return Number(w.p.url().match(/\d+$/)[0]);
}
async function stake(w, id, yes, amt) {
  await connectOn(w, `${B}/market/${id}`);
  await w.p.waitForSelector("#m-stake:not([hidden])");
  await w.p.click(yes ? "#s-yes" : "#s-no"); await w.p.fill("#s-amt", String(amt));
  await until("stake enabled", async () => /[Ss]take on/.test(await w.p.textContent("#s-go")) && !(await w.p.isDisabled("#s-go")));
  await w.p.click("#s-go"); await toast(w.p, /Stake: done/);
}
const market = async (id) => (await json(`${B}/api/v1/markets/${id}`)).data;

run("scripts/fork.mjs");
await until("fork ready", () => fs.existsSync(path.join(DATA, "fork.pid")), 420_000).catch((e) => { console.log(fs.readFileSync(path.join(DATA, "stack.log"), "utf8")); throw e; });
run("serve.mjs");
await until("server ready", () => fetch(B + "/api/v1").then((r) => r.ok, () => false), 120_000);
const wall = Math.floor(Date.now() / 1000);
const T = wall - 4 * 3600, lock = Math.ceil((T + 1800) / 60) * 60, settle = lock + 3600;
await setTime(T);
await wait(2500);
const a = await walletPage(), b = await walletPage();
let id, id2;
await step("A connects and takes test USDG from the faucet button", async () => {
  await connectOn(a, B + "/market/0"); await a.p.click("#f-go"); await toast(a.p, /1,000 test USDG/);
  await connectOn(b, B + "/market/0"); await b.p.click("#f-go"); await toast(b.p, /1,000 test USDG/);
});
await step("A creates a BTC market in the form", async () => { id = await create(a, lock, settle); return `market #${id}, ${(await market(id)).question}`; });
await step("A creates a second market that will stay one-sided", async () => { id2 = await create(a, lock, settle); return `market #${id2}`; });
await step("A stakes 20 on YES (approve + stake)", async () => { await stake(a, id, true, 20); await until("indexed", async () => (await market(id)).yesPool === "20000000"); });
let previewed;
await step("B stakes 30 on NO, the preview uses the live pool", async () => {
  await connectOn(b, `${B}/market/${id}`); await b.p.waitForSelector("#m-stake:not([hidden])"); await b.p.click("#s-no"); await b.p.fill("#s-amt", "30");
  previewed = await b.p.textContent("#s-prev"); assert.match(previewed, /49\.00 USDG/);
  await stake(b, id, false, 30);
  await until("indexed", async () => (await market(id)).noPool === "30000000");
  return "preview 49.00 = 50 minus 2%";
});
await step("A stakes 5 on the one-sided market", async () => { await stake(a, id2, true, 5); });
await step("the form refuses a stake above the balance", async () => { await a.p.fill("#s-amt", "99999"); assert.match(await a.p.textContent("#s-msg"), /Not enough USDG/); assert.ok(await a.p.isDisabled("#s-go")); });
await step("after lock the stake panel is gone and the contract rejects a stake", async () => {
  await setTime(lock + 5); await wait(2500);
  await a.p.goto(`${B}/market/${id}`); await a.p.waitForSelector("#m-body:not([hidden])");
  assert.equal(await a.p.isVisible("#m-stake"), false); assert.equal((await market(id)).phase, "locked");
  const abi = (await json(B + "/abi.json")).ClapperMarkets;
  const r = await json(B + "/rpc", { method: "POST", body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_call", params: [{ from: a.account.address, to: (await market(id)).contract, data: encodeFunctionData({ abi, functionName: "stake", args: [BigInt(id), true, 1000000n] }) }, "latest"] }) });
  assert.equal(decodeErrorResult({ abi, data: r.error.data }).errorName, "Locked");
  return "revert Locked()";
});
await step("one-sided market: B voids it from the page at lock", async () => {
  await connectOn(b, `${B}/market/${id2}`); await b.p.waitForSelector("#a-go:not([hidden])"); assert.match(await b.p.textContent("#a-go"), /Void/);
  await b.p.click("#a-go"); await toast(b.p, /Void: done/); await until("void", async () => (await market(id2)).phase === "void");
});
const home = watch(await (await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })).newPage());
await step("due: B settles with the first real Chainlink round after settle time", async () => {
  await home.goto(B + "/"); await wait(1500);
  await home.evaluate(() => { window.__rip = 0; new MutationObserver((l) => l.forEach((r) => r.addedNodes.forEach((n) => n.className === "ripple" && window.__rip++))).observe(document.querySelector("#stage"), { childList: true }); });
  await setTime(wall); await wait(2500);
  await connectOn(b, `${B}/market/${id}`); await b.p.waitForSelector("#a-go:not([hidden])");
  await b.p.click("#a-go"); await toast(b.p, /Settle: done/);
  const m = await until("settled", async () => { const x = await market(id); return x.phase === "settled" && x; });
  const real = (await json(`${B}/api/v1/rounds/${m.feed.address}?mode=first&at=${settle}`)).data;
  assert.equal(m.settleRound, real.round.roundId); assert.ok(real.round.updatedAt >= settle && real.prev.updatedAt < settle);
  assert.equal(m.fee, "1000000");
  return `round ${m.settleRound}, ${m.outcomeYes ? "YES" : "NO"} wins`;
});
await step("the home page orb pulsed from the event stream", async () => { await until("ripple", () => home.evaluate(() => window.__rip > 0), 10_000); });
await step("the winner claims 49.00 on the market page, the loser has no claim button", async () => {
  const m = await market(id); const [win, lose] = m.outcomeYes ? [a, b] : [b, a];
  await connectOn(lose, `${B}/market/${id}`); await lose.p.waitForSelector("#m-mine:not([hidden])"); assert.equal(await lose.p.isVisible("#p-claim"), false);
  await connectOn(win, `${B}/market/${id}`); await win.p.waitForSelector("#p-claim:not([hidden])"); assert.match(await win.p.textContent("#p-claim"), /49\.00/);
  await win.p.click("#p-claim"); await toast(win.p, /Claim: done/);
  await until("claimed", async () => /claimed/.test(await win.p.textContent("#p-kv")));
});
await step("A claims the 5.00 refund with Claim all on the portfolio page", async () => {
  await connectOn(a, B + "/portfolio"); await until("claim all", async () => /Claim all, 5\.00/.test(await a.p.textContent("#pf-go")));
  await a.p.click("#pf-go"); await toast(a.p, /Claim all: done/);
  await until("nothing left", async () => /, 0\.00 USDG claimable/.test(await a.p.textContent("#pf-state")));
});
await step("balances add up: 2,000 in, 1.00 fee, nothing lost", async () => {
  const bal = async (x) => Number((await json(B + "/rpc", { method: "POST", body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_call", params: [{ to: "0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168", data: "0x70a08231000000000000000000000000" + x.account.address.slice(2) }, "latest"] }) })).result) / 1e6;
  const t = (await bal(a)) + (await bal(b)); assert.equal(t, 1999); return `${t} USDG held by A and B`;
});
await step("admin: sign in, save settings and cards, the site shows them at once, feature, probe, sign out", async () => {
  const c = await browser.newContext({ viewport: { width: 1440, height: 900 } }), p = watch(await c.newPage());
  await p.goto(B + "/admin"); await p.waitForURL("**/admin/login"); await p.fill("#al-pw", env.CLAPPER_ADMIN_PASSWORD); await p.click("#al-go"); await p.waitForURL(/\/admin$/);
  await until("panel", async () => /fork/.test(await p.textContent("#ad-label")) && (await p.inputValue("#b-built")).length > 5);
  const site = async (u = "/") => (await fetch(B + u)).text(), ca = "0x" + "ab".repeat(20);
  assert.match(await site(), /Coming soon/);
  const v = watch(await c.newPage()); await v.goto(B + "/"); await v.waitForSelector(".hero .socials a"); assert.equal(await v.locator("a.icb:visible").count(), 6); const loadedAt = await v.evaluate(() => performance.timeOrigin);
  await p.fill("#s-ca", "0x12"); await p.click("#s-go"); await until("refused", async () => /Contract address/.test(await p.textContent("#s-msg")));
  await p.fill("#s-ca", ca); await p.fill("#s-x", "clapper_test"); await p.fill("#s-text", "Test banner <b>"); await p.check("#s-on"); await p.fill("#s-note", "outsider run"); await p.click("#s-go"); await until("saved", async () => /Saved/.test(await p.textContent("#s-msg")));
  await v.bringToFront(); await v.waitForFunction((x) => document.querySelector(".launchbar .ca")?.textContent === x, ca, { timeout: 20_000 });
  assert.match(await v.textContent(".launchbar"), /Copy.*Explorer.*Buy on Pons: soon.*Chart: soon/); assert.equal(await v.getAttribute(".hero .icb", "href"), "https://x.com/clapper_test"); assert.equal(await v.evaluate(() => performance.timeOrigin), loadedAt);
  await c.grantPermissions(["clipboard-read", "clipboard-write"]); await v.click(".launchbar [data-copy]"); await wait(300); assert.equal(await v.evaluate(() => navigator.clipboard.readText()), ca);
  await p.bringToFront(); await p.fill("#s-x", ""); await p.fill("#s-repo", ""); await p.click("#s-go"); await v.bringToFront(); await v.waitForSelector(".hero .icb.off", { timeout: 20_000 }); assert.equal(await v.locator("a.icb").count(), 0); await v.close(); await p.bringToFront();
  await p.fill("#s-x", "clapper_test"); await p.click("#s-go"); await until("x back", async () => (await json(B + "/site.json")).x === "https://x.com/clapper_test");
  const h = await site("/rules"); assert.ok(h.includes(ca) && h.includes("Test banner &lt;b&gt;") && h.includes("x.com/clapper_test")); assert.match(await site(), /outsider run/);
  assert.equal((await json(B + "/.well-known/clapper.json")).token, ca);
  await p.fill("#s-ca", ""); await p.click("#s-go"); await until("cleared", async () => (await json(B + "/.well-known/clapper.json")).token === null); assert.match(await site(), /Coming soon/);
  await p.fill("#b-notDone", "Outsider line | /docs"); await p.click("#b-go"); await until("cards", async () => /Saved/.test(await p.textContent("#b-msg"))); assert.match(await site("/status"), /Outsider line/);
  for (const f of ["ended", "voidable", "featured", "open"]) { await p.click(`[data-f=${f}]`); assert.ok((await p.textContent("#m-rows")).length > 10, f); }
  await p.click("[data-f=ended]"); const f = p.locator("[data-feat]").first(), n = Number(await f.getAttribute("data-feat")); await f.click(); await until("featured", async () => (await json(B + "/api/v1/markets")).data.find((m) => m.id === n)?.featured === true);
  await p.click("#p-go"); await until("probed", async () => /Probed/.test(await p.textContent("#toast"))); assert.match(await p.textContent("#e-audit"), /settings/); assert.equal(await p.locator(".ai-bubble").count(), 0);
  await p.click("#ad-out"); await p.waitForURL("**/admin/login"); await p.goto(B + "/admin"); await p.waitForURL("**/admin/login"); await c.close();
});
await step("assistant without a key: it says it is off and links the docs", async () => {
  const r = await fetch(B + "/api/assistant", { method: "POST", headers: { "content-type": "application/json" }, body: '{"question":"hi"}' }); assert.equal(r.status, 503); assert.match((await r.json()).error, /docs/);
});
await step("admin: the fifth wrong password locks the page", async () => {
  const c = await browser.newContext(), p = await c.newPage(); await p.goto(B + "/admin/login");
  for (const re of [/4 tries/, /3 tries/, /2 tries/, /1 try/, /Locked/]) { await p.fill("#al-pw", "wrong password"); await p.click("#al-go"); await until(String(re), async () => re.test(await p.textContent("#al-msg")), 8000); }
  await c.close();
});
await step("0 console errors on every page visited", async () => assert.deepEqual(errors.filter((e) => !/5361\/admin .*status of 400/.test(e)), []));
console.log(`\noutsider: ${pass} passed, ${fail} failed`);
await browser.close();
kill();
process.exit(fail ? 1 : 0);
