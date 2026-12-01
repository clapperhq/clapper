import { test } from "node:test";
import assert from "node:assert/strict";
import { findFirstRoundAtOrAfter, findRoundAt, settleVerdict, makeRound } from "../server/rounds.mjs";

// In-memory Chainlink proxy with phases. phases: [[updatedAt, ...], [updatedAt, ...]]
function mockFeed(phases) {
  const rounds = new Map();
  phases.forEach((times, pi) => times.forEach((t, i) => rounds.set(makeRound(pi + 1, i + 1), { roundId: makeRound(pi + 1, i + 1), answer: BigInt(100 + i), updatedAt: t })));
  const cur = phases.length;
  let calls = 0;
  return {
    calls: () => calls,
    latest: async () => { calls++; return rounds.get(makeRound(cur, phases[cur - 1].length)); },
    round: async (rid) => { calls++; return rounds.get(BigInt(rid)) || null; },
    prevPhaseLatest: async (p) => { calls++; const t = phases[p - 1]; return t ? rounds.get(makeRound(p, t.length)) : null; },
  };
}

test("first round at or after: exact hit on settleTime", async () => {
  const f = mockFeed([[100, 200, 300, 400, 500]]);
  const r = await findFirstRoundAtOrAfter(f, 300);
  assert.equal(r.round.updatedAt, 300);
  assert.equal(r.prev.updatedAt, 200);
});

test("first round at or after: between rounds", async () => {
  const f = mockFeed([[100, 200, 300, 400, 500]]);
  const r = await findFirstRoundAtOrAfter(f, 301);
  assert.equal(r.round.updatedAt, 400);
  assert.equal(r.prev.updatedAt, 300);
});

test("no round yet after settleTime -> null (wait)", async () => {
  const f = mockFeed([[100, 200]]);
  assert.equal(await findFirstRoundAtOrAfter(f, 201), null);
  assert.deepEqual(settleVerdict({}, 201), { action: "wait" });
});

test("phase change: first round of the new phase, previous from the old phase", async () => {
  const f = mockFeed([[100, 200, 250], [400, 500]]);
  const r = await findFirstRoundAtOrAfter(f, 300);
  assert.equal(r.round.roundId, makeRound(2, 1));
  assert.equal(r.prev.updatedAt, 250);
  assert.equal(settleVerdict(r, 300).action, "settle");
});

test("very first round of a feed has no previous", async () => {
  const f = mockFeed([[400, 500]]);
  const r = await findFirstRoundAtOrAfter(f, 300);
  assert.equal(r.round.updatedAt, 400);
  assert.equal(r.prev, null);
});

test("binary search stays logarithmic on long feeds", async () => {
  const times = Array.from({ length: 5000 }, (_, i) => 1000 + i * 60);
  const f = mockFeed([times]);
  const r = await findFirstRoundAtOrAfter(f, 1000 + 4321 * 60 - 30);
  assert.equal(r.round.updatedAt, 1000 + 4321 * 60);
  assert.ok(f.calls() < 30, `calls ${f.calls()}`);
});

test("late round past the 6 h stale window -> void", () => {
  const v = settleVerdict({ round: { updatedAt: 1000 + 6 * 3600 + 1, answer: 5n }, prev: { updatedAt: 999 } }, 1000);
  assert.deepEqual(v, { action: "void", reason: "stale" });
  assert.equal(settleVerdict({ round: { updatedAt: 1000 + 6 * 3600, answer: 5n }, prev: { updatedAt: 999 } }, 1000).action, "settle");
});

test("non-positive answer -> void; prev at/after settle -> error", () => {
  assert.equal(settleVerdict({ round: { updatedAt: 1001, answer: 0n }, prev: { updatedAt: 999 } }, 1000).reason, "bad answer");
  assert.equal(settleVerdict({ round: { updatedAt: 1001, answer: 1n }, prev: { updatedAt: 1000 } }, 1000).action, "error");
});

test("round current at t (MOVE_UP open)", async () => {
  const f = mockFeed([[100, 200, 300, 400]]);
  assert.equal((await findRoundAt(f, 250)).updatedAt, 200);
  assert.equal((await findRoundAt(f, 300)).updatedAt, 300);
  assert.equal((await findRoundAt(f, 999)).updatedAt, 400);
  assert.equal(await findRoundAt(f, 50), null);
});
