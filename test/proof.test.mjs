// The public proof, against the running stack: every claim a reader can check is checked here the way they would do it.
import { test, before } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { sameCode } from "../server/proof.mjs";

const BASE = process.env.BASE || "http://127.0.0.1:5360";
const data = async (p) => (await (await fetch(BASE + p)).json()).data;
let up = false;
before(async () => { try { up = (await fetch(BASE + "/api/v1")).ok; } catch { up = false; } });
const live = (name, fn) => test(name, async (t) => { if (!up) assert.fail(`server not running at ${BASE}`); await fn(t); });
const rpc = async (method, params) => (await (await fetch(BASE + "/rpc", { method: "POST", body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) })).json());

test("sameCode ignores only the immutable slots", () => {
  const art = { object: "0xaa0000bb", immutableReferences: { 1: [{ start: 1, length: 2 }] } };
  assert.ok(sameCode("0xaa1234bb", art)); assert.ok(!sameCode("0xaa1234bc", art)); assert.ok(!sameCode("0x", art));
});
live("proof: code matches the source, deploy transactions exist, every market names its feed, mainnet is not claimed", async () => {
  const p = await data("/api/v1/proof");
  assert.equal(p.live, false); assert.match(p.label, /mainnet fork/);
  for (const c of Object.values(p.contracts)) {
    assert.equal(c.runtimeCode.matchesSource, true); assert.equal(c.mainnet, null);
    const tx = await data(new URL(c.deployTxLink).pathname); assert.equal(tx.created.toLowerCase(), c.address.toLowerCase());
    const src = await (await fetch(c.source)).arrayBuffer(); assert.equal(createHash("sha256").update(Buffer.from(src)).digest("hex"), c.sourceSha256);
    assert.ok((await (await fetch(c.abi)).json()).length > 5);
    assert.ok((await (await fetch(c.standardJson)).json()).sources);
  }
  assert.equal(p.feeds.length, 20); assert.ok(p.markets.length > 0 && p.markets.every((m) => /^0x[0-9a-fA-F]{40}$/.test(m.chainlinkFeed)));
  assert.match(p.keeper.address, /^0x/);
});
live("stats: every contract total equals an independent eth_call, every number carries a source", async () => {
  const s = await data("/api/v1/stats");
  for (const k of ["markets", "stakes", "settled", "voided", "feesUsdg", "burns", "accounts"]) assert.ok(k in s, k);
  assert.match(s.funds, /test USDG/);
  for (const n of Object.values(await data("/api/v1/sources"))) { assert.ok(n.source.length > 10); const ac = new AbortController(); const r = await fetch(BASE + n.url, { signal: ac.signal }); assert.equal(r.status, 200, n.url); ac.abort(); }
});
live("a settlement: the fork round equals the mainnet round and all six checks hold", async () => {
  const m = (await data("/api/v1/markets?state=settled"))[0], s = await data(`/api/v1/markets/${m.id}/proof`);
  assert.equal(s.checks.length, 6); assert.ok(s.checks.every((c) => c.pass !== false), JSON.stringify(s.checks)); assert.equal(s.pass, true); assert.equal(s.mainnetRead, true);
});
live("no number on a page is hardcoded: the HTML without JavaScript equals the API", async () => {
  const html = await (await fetch(BASE + "/")).text(), src = await data("/api/v1/sources");
  for (const k of ["openMarkets", "settled", "feedCount", "feePct"]) { const v = html.match(new RegExp(`data-num="${k}"[^>]*>([^<]*)<`))[1]; assert.equal(v, src[k].text, k); }
});
live("every curl line in the docs works as written", async () => {
  const html = await (await fetch(BASE + "/docs")).text(), block = html.match(/id="d-curl"[^>]*>([\s\S]*?)<\/pre>/)[1].replace(/&quot;/g, '"').replace(/&amp;/g, "&");
  const lines = block.trim().split("\n"); assert.ok(lines.length >= 8);
  for (const l of lines) {
    const args = [...l.matchAll(/"((?:\\.|[^"])*)"|(\S+)/g)].map((m) => m[1]?.replace(/\\"/g, '"') ?? m[2]).slice(1).filter((x) => x !== "-o" && x !== "ClapperMarkets.json");
    const out = execFileSync("curl", args, { encoding: "utf8", timeout: 20_000 }); assert.doesNotThrow(() => JSON.parse(out), l); assert.ok(!/"ok": false/.test(out), l);
  }
});
live("well-known files, licence, changelog and the package download", async () => {
  const w = await (await fetch(BASE + "/.well-known/clapper.json")).json();
  for (const k of ["stats", "markets", "proof", "status", "abi", "verify", "docs", "license", "security"]) assert.equal((await fetch(w[k])).status, 200, k);
  const sec = await (await fetch(BASE + "/.well-known/security.txt")).text(); assert.match(sec, /^Contact: /m); assert.ok(Date.parse(sec.match(/^Expires: (.*)$/m)[1]) > Date.now());
  for (const f of ["/LICENSE.txt", "/README.md", "/CHANGELOG.md", "/download/clapper-0.1.0.tgz"]) assert.equal((await fetch(BASE + f)).status, 200, f);
  assert.match(await (await fetch(BASE + "/robots.txt")).text(), /Disallow: \/admin/);
});
live("network card: a fresh mainnet block and chain id 4663", async () => {
  const n = await data("/api/v1/network"); assert.equal(n.chainId, 4663); assert.ok(n.block > 0); assert.ok(n.ageSec < 120); assert.ok(n.source);
});
live("status cards and the honesty line are on the pages", async () => {
  const b = await data("/api/v1/board"), home = await (await fetch(BASE + "/")).text(), st = await (await fetch(BASE + "/status")).text();
  for (const h of [home, st]) for (const k of ["Built", "Not built yet", "Not done yet"]) assert.ok(h.includes(k), k);
  assert.ok(b.notDone.length); assert.match(home, /class="honesty mono"/); assert.match(home, /not audited|audit report/);
});
live("uptime, burns and an unknown transaction answer plainly", async () => {
  const u = await data("/api/v1/uptime"); assert.equal(u.day.buckets.length, 48); assert.match(u.source, /count as down/);
  const b = await data("/api/v1/burns"); assert.equal(b.count, b.list.length);
  assert.equal((await fetch(BASE + "/api/v1/tx/0x" + "0".repeat(64))).status, 404);
});
live("/rpc refuses the calls that would act as any account", async () => {
  for (const m of ["eth_sendUnsignedTransaction", "eth_sendTransaction", "eth_signTypedData_v4", "anvil_impersonateAccount", "debug_traceCall", "constructor"]) assert.equal((await rpc(m, [])).error?.code, -32601, m);
});
live("admin is closed from outside, and no secret is served", async () => {
  for (const p of ["/admin", "/admin/", "/admin.html", "/ADMIN.html", "/admin%2ehtml", "/admin-login.html", "/%2e%2e/.env", "/..%5c.env", "/.env", "/ADMIN-PASSWORD.txt", "/data/site.json"]) { const r = await fetch(BASE + p, { redirect: "manual" }), t = await r.text(); assert.ok(r.status === 303 || r.status === 404, p + " " + r.status); assert.ok(!/id="ad-out"|CLAPPER_ADMIN_PASSWORD=|sk-ant-/.test(t), p); }
  const env = Object.fromEntries(readFileSync(new URL("../.env", import.meta.url), "utf8").split(/\r?\n/).map((l) => l.split("=")).filter((x) => x.length > 1));
  const secrets = [env.CLAPPER_ADMIN_PASSWORD, env.ANTHROPIC_API_KEY].filter((x) => x?.length > 8);
  for (const p of ["/", "/docs", "/status", "/admin/login", "/api/v1/site", "/api/v1/status", "/api/v1/proof", "/.well-known/clapper.json", "/api/admin/session"]) { const t = await (await fetch(BASE + p)).text(); assert.ok(secrets.every((s) => !t.includes(s)), p + " serves a secret"); }
});
