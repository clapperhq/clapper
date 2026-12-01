// Pool math, mirroring ClapperMarkets exactly (integer USDG units, 6 decimals). Shared by the API and the browser.

export const FEE_BPS = 200n;
export const BPS = 10_000n;

/** Implied odds from pools: probability of YES = yes / total. Decimal payout per 1 staked on each side. */
export function odds(yesPool, noPool) {
  const y = BigInt(yesPool), n = BigInt(noPool), total = y + n;
  if (total === 0n) return { yesProb: null, noProb: null, yesMultiple: null, noMultiple: null };
  const net = total - (total * FEE_BPS) / BPS;
  return {
    yesProb: Number((y * 10000n) / total) / 10000,
    noProb: Number((n * 10000n) / total) / 10000,
    yesMultiple: y === 0n ? null : Number((net * 10000n) / y) / 10000,
    noMultiple: n === 0n ? null : Number((net * 10000n) / n) / 10000,
  };
}

/** Payout if `side` wins after adding `amount` to that side (what the stake panel previews). */
export function previewPayout(yesPool, noPool, yes, amount) {
  let y = BigInt(yesPool), n = BigInt(noPool);
  const a = BigInt(amount);
  if (yes) y += a; else n += a;
  const total = y + n;
  const winPool = yes ? y : n;
  const losePool = yes ? n : y;
  if (losePool === 0n) return { payout: a, refundOnly: true, fee: 0n }; // one-sided: refunded
  const fee = (total * FEE_BPS) / BPS;
  return { payout: (a * (total - fee)) / winPool, refundOnly: false, fee };
}

/** Every winner's payout for a settled market, last claimer takes the dust (claims in the given order). */
export function settlePayouts(stakes, outcomeYes) {
  const yesPool = stakes.reduce((s, x) => s + BigInt(x.yes || 0), 0n);
  const noPool = stakes.reduce((s, x) => s + BigInt(x.no || 0), 0n);
  const total = yesPool + noPool;
  const fee = (total * FEE_BPS) / BPS;
  const payoutPool = total - fee;
  const winPool = outcomeYes ? yesPool : noPool;
  let claimed = 0n, paid = 0n;
  const out = [];
  for (const s of stakes) {
    const win = BigInt(outcomeYes ? s.yes || 0 : s.no || 0);
    if (win === 0n) { out.push(0n); continue; }
    claimed += win;
    const p = claimed === winPool ? payoutPool - paid : (win * payoutPool) / winPool;
    paid += p;
    out.push(p);
  }
  return { fee, payoutPool, payouts: out, paid };
}

/** The contract's YES rule for a price (feed units). */
export function wouldBeYes(kind, a, b, price) {
  const p = BigInt(price), A = BigInt(a), B = BigInt(b);
  if (kind === 0) return p >= A;
  if (kind === 1) return p * BPS >= A * (BPS + B);
  return p >= A && p < B;
}
