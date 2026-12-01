// Helpers shared by markets, market and create: fork clock, labels, phase tags, live countdowns.
import { $$, api, esc, price, until, usdg } from "./lib/site.js";

export const KIND = { ABOVE: "Daily close", MOVE_UP: "Weekly move", RANGE: "Range" };
export const FEE_BPS = 200n;
export const BPS = 10000n;

// The fork clock can sit away from the browser clock, so every deadline is judged against the server clock for the fork.
let offset = 0;
export async function syncClock() {
  offset = (await api("/stats")).now - Date.now() / 1000;
  return forkNow();
}
export const forkNow = () => Math.floor(Date.now() / 1000 + offset);
export const left = (t) => until(t - offset);

export function phaseTag(m) {
  const cls = { open: "live", locked: "next", due: "next", void: "void" }[m.phase] || "";
  return `<span class="tag ${cls}">${esc(m.phase)}</span>`;
}

export function strikeText(m) {
  const d = m.feed.decimals;
  if (m.kind === "ABOVE") return price(m.a, d);
  if (m.kind === "MOVE_UP") return `+${Number(m.b) / 100}% from ${price(m.a, d)}`;
  return `${price(m.a, d)} to ${price(m.b, d)}`;
}

/** Closes-in cell: a live countdown while the market is running, the result once it is over. */
export function closesCell(m) {
  if (m.phase === "settled") return `<b class="${m.outcomeYes ? "yes" : "no"}">${m.outcomeYes ? "YES" : "NO"}</b> <span class="soft">at ${price(m.settlePrice, m.feed.decimals)}</span>`;
  if (m.phase === "void") return `<span class="soft">refunded${m.voidReason ? ": " + esc(m.voidReason) : ""}</span>`;
  if (m.phase === "due") return `<span class="br">ready to settle</span>`;
  return `<span class="num" data-until="${m.settleTime}">${esc(left(m.settleTime))}</span>`;
}

export function oddsText(m) {
  return m.odds.yesProb == null ? "no stakes yet" : (m.odds.yesProb * 100).toFixed(1) + "% YES";
}
export const poolText = (v) => usdg(v) + " USDG";

/** One timer for every [data-until] node on the page. */
export function startTicker() {
  setInterval(() => $$("[data-until]").forEach((el) => (el.textContent = left(Number(el.dataset.until)))), 1000);
}

/** Pool math: the winning side splits the pool after the 2% fee. Returns { refund, payout } in USDG units, or null. */
export function payoutFor(yes, amount, yesPool, noPool) {
  const mine = yes ? yesPool : noPool, other = yes ? noPool : yesPool;
  if (amount <= 0n) return null;
  if (other === 0n) return { refund: true, payout: amount };
  const total = yesPool + noPool + amount;
  const net = total - (total * FEE_BPS) / BPS; // same rounding as the contract
  return { refund: false, payout: (net * amount) / (mine + amount) };
}

/** Parse "12.5" into 6-decimal units, or null when it is not a plain positive decimal. */
export function parseUsdg(s) {
  const m = /^(\d+)(?:\.(\d{1,6}))?$/.exec(String(s).trim());
  return m ? BigInt(m[1]) * 1000000n + BigInt((m[2] || "").padEnd(6, "0")) : null;
}
