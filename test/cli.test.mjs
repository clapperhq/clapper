// The clapper package: pool math and emblem without a server, then every command against the running local stack.
import { test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { createClapper, parseUsdg, formatUsdg, quote, emblemAscii, emblemSvg } from "../packages/clapper/src/index.js";
import { previewPayout } from "../server/payout.mjs";

const BASE = process.env.BASE || "http://127.0.0.1:5360";
const BIN = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "packages", "clapper", "bin", "clapper.js");
const start = (args, env = {}) => spawn(process.execPath, [BIN, ...args], { env: { ...process.env, CLAPPER_URL: BASE, NO_COLOR: "1", ...env } });
const run = (args, env) => new Promise((ok) => {
  const p = start(args, env); let out = "", err = "";
  p.stdout.on("data", (d) => (out += d)); p.stderr.on("data", (d) => (err += d));
  p.on("close", (code) => ok({ code, out, err }));
});
const sdk = createClapper({ url: BASE });

test("amounts parse exactly and reject nonsense", () => {
  assert.equal(parseUsdg("12.5"), 12500000n);
  assert.equal(parseUsdg("0.000001"), 1n);
  for (const x of ["0", "-1", "1e3", "1.1234567", "", "abc"]) assert.throws(() => parseUsdg(x), /not an amount/);
  assert.equal(formatUsdg("1234500000"), "1,234.50");
});
test("quote matches the contract mirror on random pools", () => {
  for (let i = 0; i < 300; i++) {
    const y = BigInt(Math.floor(Math.random() * 1e12)), n = BigInt(Math.floor(Math.random() * 1e12)), a = BigInt(1 + Math.floor(Math.random() * 1e10)), yes = i % 2 === 0;
    assert.equal(quote({ yesPool: y, noPool: n }, yes, a).payout, previewPayout(y, n, yes, a).payout);
  }
  assert.equal(quote({ yesPool: 0n, noPool: 0n }, true, 5n).refundOnly, true);
});
test("emblem is deterministic and follows the pool", () => {
  const m = (yesPool, noPool) => ({ id: 7, feed: { symbol: "NVDA", asset: "stock" }, yesPool, noPool });
  assert.equal(emblemSvg(m("1", "1")), emblemSvg(m("1", "1")));
  const count = (s, ch) => s.split(ch).length - 1;
  assert.ok(count(emblemAscii(m("9", "1")), "#") > count(emblemAscii(m("1", "9")), "#"));
  assert.match(emblemAscii(m("0", "0")), /^[.\s]+$/);
});

test("help, unknown command, unknown option, bad input", async () => {
  assert.match((await run(["--help"])).out, /clapper quote <id>/);
  for (const [args, re] of [[["nope"], /unknown command/], [["markets", "--nope"], /unknown option/], [["market", "abc"], /not a market id/], [["quote", "0", "maybe", "5"], /yes or no/], [["quote", "0", "yes", "-1"], /not an amount/], [["market", "99999"], /market not found/], [["portfolio", "0x1"], /not an address/]]) {
    const r = await run(args);
    assert.equal(r.code, 1, args.join(" "));
    assert.match(r.err, re);
  }
});
test("a dead server says so", async () => { const r = await run(["status", "--url", "http://127.0.0.1:9"]); assert.equal(r.code, 1); assert.match(r.err, /no answer from/); });
test("markets --open and --json agree with the API", async () => {
  const api = await sdk.markets({ open: true });
  const j = JSON.parse((await run(["markets", "--open", "--json"])).out);
  assert.deepEqual(new Set(j.map((m) => m.id)), new Set(api.map((m) => m.id)));
  assert.ok((await run(["markets", "--open"])).out.includes(api[0].title));
});
test("market prints the emblem and the pools", async () => { const r = await run(["market", "0"]); assert.equal(r.code, 0); assert.match(r.out, /[#=]{2}/); assert.match(r.out, /YES +[\d,.]+ USDG/); assert.match(r.out, /round/); });
test("status answers", async () => assert.match((await run(["status"])).out, /fork +block/));

const key = generatePrivateKey(), me = privateKeyToAccount(key).address;
test("stake is a dry run by default, sends with --yes, and shows up in the portfolio and in watch", { timeout: 90_000 }, async () => {
  const m = (await sdk.markets({ open: true })).find((x) => x.yesPool !== "0" && x.noPool !== "0" && x.lockTime > Date.now() / 1000 + 600);
  assert.ok(m, "needs one open market with stakes: node scripts/seed-live.mjs");
  const dry = await run(["stake", String(m.id), "yes", "1"]);
  assert.match(dry.out, /Dry run, nothing sent/);
  const noKey = await run(["stake", String(m.id), "yes", "1", "--yes"], { CLAPPER_PRIVATE_KEY: "" });
  assert.equal(noKey.code, 1); assert.match(noKey.err, /CLAPPER_PRIVATE_KEY/);
  const broke = await run(["stake", String(m.id), "yes", "1", "--yes"], { CLAPPER_PRIVATE_KEY: key });
  assert.equal(broke.code, 1, "an empty account cannot stake");
  assert.match((await run(["portfolio", me])).out, /No stakes/);
  await fetch(BASE + "/api/v1/fork/faucet", { method: "POST", body: JSON.stringify({ address: me }) });
  const w = start(["watch", String(m.id)]);
  let seen = ""; w.stdout.on("data", (d) => (seen += d));
  for (let i = 0; i < 40 && !seen; i++) await new Promise((r) => setTimeout(r, 250));
  await new Promise((r) => setTimeout(r, 500));
  const r = await run(["stake", String(m.id), "yes", "1", "--yes"], { CLAPPER_PRIVATE_KEY: key });
  assert.equal(r.code, 0, r.err); assert.match(r.out, /stake +0x[0-9a-f]{64}/);
  for (let i = 0; i < 60 && seen.trim().split("\n").length < 2; i++) await new Promise((x) => setTimeout(x, 250));
  w.kill();
  assert.ok(seen.trim().split("\n").length >= 2, "watch printed the new odds");
  const pos = await sdk.portfolio(me);
  assert.equal(pos.find((p) => p.id === m.id).yes, "1000000");
  const early = await run(["claim", String(m.id)], { CLAPPER_PRIVATE_KEY: key });
  assert.equal(early.code, 1); assert.match(early.err, /nothing to claim/);
});
test("claim dry run reads a real claimable position", async () => {
  for (const m of (await sdk.markets()).filter((x) => x.phase === "settled" || x.phase === "void")) for (const h of (await sdk.market(m.id)).history) {
    const p = (await sdk.portfolio(h.user)).find((x) => x.claimable !== "0");
    if (!p) continue;
    const r = await run(["claim", String(p.id), "--address", h.user]);
    assert.match(r.out, /Dry run, nothing sent/); assert.ok(r.out.includes(formatUsdg(p.claimable)));
    return;
  }
});
