// RPC failover: the official endpoint down, slow or rate limiting must never make a read fail while the mirror works.
import { test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { createFailover } from "../server/rpc.mjs";

const serve = (fn) => new Promise((ok) => { const s = http.createServer(fn); s.listen(0, "127.0.0.1", () => ok({ url: `http://127.0.0.1:${s.address().port}/`, close: () => { s.closeAllConnections(); s.close(); } })); });
const good = (hits) => (req, res) => { hits.n++; let b = ""; req.on("data", (d) => (b += d)); req.on("end", () => res.end(JSON.stringify({ jsonrpc: "2.0", id: JSON.parse(b).id, result: "0x2a" }))); };

test("official host blocked: the mirror answers and stays first choice", async () => {
  const hits = { n: 0 }, m = await serve(good(hits));
  const f = createFailover("http://127.0.0.1:1/", m.url);
  assert.equal(await f.rpc("eth_blockNumber"), "0x2a");
  assert.equal(f.state().using, "mirror");
  assert.equal(await f.rpc("eth_blockNumber"), "0x2a");
  assert.equal(hits.n, 2);
  m.close();
});

test("official hangs: patience runs out once, later calls skip it", async () => {
  let seen = 0;
  const o = await serve(() => { seen++; }), hits = { n: 0 }, m = await serve(good(hits));
  const f = createFailover(o.url, m.url, { patience: 120 });
  await f.rpc("eth_blockNumber"); await f.rpc("eth_blockNumber"); await f.rpc("eth_blockNumber");
  assert.equal(seen, 1);
  assert.equal(hits.n, 3);
  o.close(); m.close();
});

test("official answers 429: mirror serves; after the stick window official is tried again", async () => {
  let limit = true; const oh = { n: 0 }, ok = good(oh);
  const o = await serve((q, s) => (limit ? (s.writeHead(429), s.end()) : ok(q, s))), hits = { n: 0 }, m = await serve(good(hits));
  const f = createFailover(o.url, m.url, { stickMs: 60 });
  await f.rpc("eth_blockNumber");
  limit = false;
  await new Promise((r) => setTimeout(r, 90));
  await f.rpc("eth_blockNumber");
  assert.equal(f.state().using, "official");
  assert.equal(oh.n, 1);
  o.close(); m.close();
});

test("a JSON-RPC error is an answer, not an outage", async () => {
  const o = await serve((q, s) => s.end(JSON.stringify({ jsonrpc: "2.0", id: 1, error: { code: 3, message: "execution reverted" } })));
  const hits = { n: 0 }, m = await serve(good(hits));
  const f = createFailover(o.url, m.url);
  await assert.rejects(f.rpc("eth_call"), /reverted/);
  assert.equal(hits.n, 0);
  o.close(); m.close();
});
