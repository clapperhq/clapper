// Integration test of every documented endpoint against the running stack (npm run fork, then npm start).
import { test, before } from "node:test";
import assert from "node:assert/strict";

const BASE = process.env.BASE || "http://127.0.0.1:5360";
const get = async (p) => { const r = await fetch(BASE + p); return { status: r.status, body: await r.json() }; };
let up = false;
before(async () => { try { up = (await fetch(BASE + "/api/v1")).ok; } catch { up = false; } });
const live = (name, fn) => test(name, async (t) => { if (!up) assert.fail(`server not running at ${BASE}: run npm run fork and npm start`); await fn(t); });

live("GET /api/v1 lists the endpoints", async () => {
  const { body } = await get("/api/v1");
  assert.ok(body.ok);
  assert.ok(body.data.endpoints.includes("GET /api/v1/events (SSE)"));
});

live("GET /api/v1/markets returns markets with pools and odds", async () => {
  const { body } = await get("/api/v1/markets");
  assert.ok(body.ok && Array.isArray(body.data) && body.data.length > 0);
  const m = body.data[0];
  for (const k of ["id", "feed", "kind", "question", "lockTime", "settleTime", "yesPool", "noPool", "odds", "phase", "label"]) assert.ok(k in m, k);
  assert.equal(m.label, "fork");
  const settled = body.data.find((x) => x.phase === "settled");
  assert.ok(settled && BigInt(settled.settleRound) > 0n && settled.settleUpdatedAt >= settled.settleTime);
});

live("filters: asset, kind, state", async () => {
  const crypto = (await get("/api/v1/markets?asset=crypto")).body.data;
  assert.ok(crypto.every((m) => m.feed.asset === "crypto"));
  const range = (await get("/api/v1/markets?kind=range")).body.data;
  assert.ok(range.every((m) => m.kind === "RANGE"));
  const live = (await get("/api/v1/markets?state=live")).body.data;
  assert.ok(live.every((m) => ["open", "locked", "due"].includes(m.phase)));
});

live("GET /api/v1/markets/:id has stake history; unknown id is 404", async () => {
  const { body } = await get("/api/v1/markets/0");
  assert.ok(body.ok);
  assert.ok(Array.isArray(body.data.history) && body.data.history.length > 0);
  assert.ok(body.data.contract.startsWith("0x"));
  const miss = await get("/api/v1/markets/999999");
  assert.equal(miss.status, 404);
  assert.equal(miss.body.ok, false);
});

live("GET /api/v1/feeds returns the 20 verified feeds with live mainnet reads", async () => {
  const { body } = await get("/api/v1/feeds");
  assert.equal(body.data.length, 20);
  for (const f of body.data) {
    assert.match(f.address, /^0x[0-9a-fA-F]{40}$/);
    assert.ok(f.explorer.startsWith("https://robinhoodchain.blockscout.com/address/"));
  }
  assert.ok(body.data.filter((f) => f.live && f.live.price > 0).length >= 18);
});

live("GET /api/v1/status and /stats and /contracts", async () => {
  let s = (await get("/api/v1/status")).body.data;
  for (let i = 0; i < 90 && !s.keeper.lastRun; i++) { await new Promise((r) => setTimeout(r, 1000)); s = (await get("/api/v1/status")).body.data; } // first run comes a few seconds after start
  assert.ok(s.fork.block > 0 && s.mainnet.block > 0);
  assert.ok(s.contracts.ClapperMarkets.startsWith("0x"));
  assert.equal(s.reserve.tokenSet, false);
  assert.ok(s.keeper.lastRun > 0, "keeper has run");
  const st = (await get("/api/v1/stats")).body.data;
  assert.equal(st.chainId, 4663);
  assert.equal(st.feedsVerified, 20);
  const c = (await get("/api/v1/contracts")).body.data;
  assert.equal(c.note, "mainnet address appears at deploy");
});

live("GET /api/v1/positions/:address", async () => {
  const { body } = await get("/api/v1/positions/0x0000000000000000000000000000000000000001");
  assert.deepEqual(body.data, []);
});

live("SSE /api/v1/events says hello", async () => {
  const ctl = new AbortController();
  const r = await fetch(BASE + "/api/v1/events", { signal: ctl.signal });
  assert.match(r.headers.get("content-type"), /text\/event-stream/);
  const reader = r.body.getReader();
  const { value } = await reader.read();
  assert.match(new TextDecoder().decode(value), /event: hello/);
  ctl.abort();
});

live("/rpc forwards eth_ calls to the fork and refuses admin methods", async () => {
  const call = (method, params = []) => fetch(BASE + "/rpc", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) }).then((r) => r.json());
  assert.equal((await call("eth_chainId")).result, "0x1237");
  assert.match((await call("anvil_setBalance", ["0x0000000000000000000000000000000000000001", "0x1"])).error.message, /not available/);
  assert.match((await call("evm_mine")).error.message, /not available/);
});

live("unknown endpoint is a JSON 404; unknown page is the 404 page", async () => {
  assert.equal((await get("/api/v1/nope")).status, 404);
  const r = await fetch(BASE + "/no-such-page");
  assert.equal(r.status, 404);
});
