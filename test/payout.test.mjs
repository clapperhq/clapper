import { test } from "node:test";
import assert from "node:assert/strict";
import { odds, previewPayout, settlePayouts, wouldBeYes } from "../server/payout.mjs";

test("odds are the pool ratio, multiples net of the 2% fee", () => {
  const o = odds(40_000_000n, 60_000_000n);
  assert.equal(o.yesProb, 0.4);
  assert.equal(o.noProb, 0.6);
  assert.equal(o.yesMultiple, 2.45); // 98 / 40
  assert.equal(o.noMultiple, 1.6333);
  assert.deepEqual(odds(0n, 0n), { yesProb: null, noProb: null, yesMultiple: null, noMultiple: null });
  assert.equal(odds(0n, 5n).yesMultiple, null);
});

test("payout preview matches the contract example (100 pool, 30/10 YES vs 60 NO)", () => {
  const p = previewPayout(10_000_000n, 60_000_000n, true, 30_000_000n);
  assert.equal(p.payout, 73_500_000n);
  assert.equal(p.fee, 2_000_000n);
  assert.equal(p.refundOnly, false);
});

test("one-sided preview is a refund", () => {
  const p = previewPayout(0n, 0n, true, 5_000_000n);
  assert.equal(p.refundOnly, true);
  assert.equal(p.payout, 5_000_000n);
});

test("settle payouts conserve the pool; last claimer takes the dust", () => {
  const stakes = [{ yes: 333_333n }, { yes: 333_333n }, { yes: 100_007n }, { no: 1_000_001n }];
  const r = settlePayouts(stakes, true);
  const total = 333_333n + 333_333n + 100_007n + 1_000_001n;
  assert.equal(r.fee, (total * 200n) / 10_000n);
  assert.equal(r.paid, r.payoutPool);
  assert.equal(r.paid + r.fee, total);
  assert.ok(r.payouts[2] >= (100_007n * r.payoutPool) / 766_673n);
  assert.equal(r.payouts[3], 0n);
});

test("settle payouts across random pools always conserve", () => {
  let seed = 42;
  const rnd = () => (seed = (seed * 1103515245 + 12345) % 2 ** 31) % 10_000_000_000;
  for (let i = 0; i < 200; i++) {
    const stakes = Array.from({ length: 1 + (i % 7) }, () => ({ yes: BigInt(100_000 + rnd()), no: BigInt(100_000 + rnd()) }));
    const r = settlePayouts(stakes, i % 2 === 0);
    const total = stakes.reduce((s, x) => s + x.yes + x.no, 0n);
    assert.equal(r.paid + r.fee, total);
  }
});

test("YES rules per kind match the contract", () => {
  assert.equal(wouldBeYes(0, 150n, 0n, 150n), true);
  assert.equal(wouldBeYes(0, 150n, 0n, 149n), false);
  assert.equal(wouldBeYes(1, 15000n, 200n, 15300n), true); // +2% exactly
  assert.equal(wouldBeYes(1, 15000n, 200n, 15299n), false);
  assert.equal(wouldBeYes(2, 140n, 160n, 140n), true);
  assert.equal(wouldBeYes(2, 140n, 160n, 160n), false);
});
