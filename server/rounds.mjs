// Chainlink round search. roundId = (phaseId << 64) | aggregatorRoundId. The settle round is the FIRST round with
// updatedAt >= settleTime; the open round for MOVE_UP is the LAST round with updatedAt <= t. Rounds inside a phase are
// monotonic in time, so both are a binary search. `feed` is an object with async latest(), round(roundId) (returns
// null when the round does not exist) and prevPhaseLatest(phase) (last round of an older phase, or null).

const MASK64 = (1n << 64n) - 1n;
export const phaseOf = (rid) => Number(BigInt(rid) >> 64n);
export const aggOf = (rid) => BigInt(rid) & MASK64;
export const makeRound = (phase, agg) => (BigInt(phase) << 64n) | BigInt(agg);

/** First round with updatedAt >= t in the current phase, plus the round before it. null if none yet. */
export async function findFirstRoundAtOrAfter(feed, t) {
  const latest = await feed.latest();
  if (Number(latest.updatedAt) < t) return null;
  const phase = phaseOf(latest.roundId);
  let lo = 1n, hi = aggOf(latest.roundId); // invariant: round hi has updatedAt >= t
  const first = await feed.round(makeRound(phase, lo));
  if (first && Number(first.updatedAt) >= t) {
    // the whole phase is after t: the answer is round 1 of this phase, previous is the last round of an older phase
    return { round: first, prev: phase > 1 ? await feed.prevPhaseLatest(phase - 1) : null };
  }
  while (hi - lo > 1n) {
    const mid = (lo + hi) / 2n;
    const r = await feed.round(makeRound(phase, mid));
    if (r && Number(r.updatedAt) >= t) hi = mid;
    else lo = mid;
  }
  return { round: await feed.round(makeRound(phase, hi)), prev: await feed.round(makeRound(phase, lo)) };
}

/** Last round with updatedAt <= t in the current phase (the round that was "current" at t). */
export async function findRoundAt(feed, t) {
  const latest = await feed.latest();
  if (Number(latest.updatedAt) <= t) return latest;
  const phase = phaseOf(latest.roundId);
  let lo = 1n, hi = aggOf(latest.roundId); // invariant: hi is after t
  const first = await feed.round(makeRound(phase, lo));
  if (!first || Number(first.updatedAt) > t) return null;
  while (hi - lo > 1n) {
    const mid = (lo + hi) / 2n;
    const r = await feed.round(makeRound(phase, mid));
    if (r && Number(r.updatedAt) <= t) lo = mid;
    else hi = mid;
  }
  return feed.round(makeRound(phase, lo));
}

/** What settle() will do with this round, mirroring the contract. */
export function settleVerdict({ round, prev }, settleTime, staleWindow = 6 * 3600) {
  if (!round) return { action: "wait" };
  if (prev && Number(prev.updatedAt) >= settleTime) return { action: "error", reason: "not first round" };
  if (Number(round.updatedAt) > settleTime + staleWindow) return { action: "void", reason: "stale" };
  if (BigInt(round.answer) <= 0n) return { action: "void", reason: "bad answer" };
  return { action: "settle" };
}
