// Pool arithmetic in 6-decimal USDG units, with the same rounding as ClapperMarkets.
const FEE = 200n, BPS = 10000n;

/** "12.5" -> 12500000n. Throws on anything that is not a positive decimal with at most 6 places. */
export function parseUsdg(s) {
  const m = /^(\d+)(?:\.(\d{1,6}))?$/.exec(String(s).trim());
  const v = m ? BigInt(m[1]) * 1000000n + BigInt((m[2] || "").padEnd(6, "0")) : 0n;
  if (v <= 0n) throw new Error(`not an amount: ${s}`);
  return v;
}

export function formatUsdg(v, dp = 2) {
  return (Number(BigInt(v)) / 1e6).toLocaleString("en-US", { minimumFractionDigits: dp, maximumFractionDigits: dp });
}

/** What `amount` on one side returns if that side wins: today's pools plus this stake. */
export function quote({ yesPool, noPool }, yes, amount) {
  const y = BigInt(yesPool) + (yes ? amount : 0n), n = BigInt(noPool) + (yes ? 0n : amount), total = y + n;
  if (y === 0n || n === 0n) return { refundOnly: true, payout: amount, fee: 0n, yesShare: y === 0n ? 0 : 1 };
  const fee = (total * FEE) / BPS;
  return { refundOnly: false, payout: (amount * (total - fee)) / (yes ? y : n), fee, yesShare: Number((y * 10000n) / total) / 10000 };
}
