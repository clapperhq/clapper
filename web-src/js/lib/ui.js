// Shared market UI: ticker tile, emblem, plain-language question, local time, pool bar, price chip, sparkline, market row.
import { esc, usdg, fmtNum, until, utc } from "./site.js";
import { emblemSvg } from "../../../packages/clapper/src/emblem.js";

export { emblemSvg };
export const KIND = { ABOVE: "Daily close", MOVE_UP: "Weekly move", RANGE: "Range" };
const KNOWN = new Set("BTC ETH LINK SPY QQQ GLD SLV USO EWY NVDA TSLA AAPL MSFT AMZN META GOOGL AMD COIN MSTR PLTR".split(" "));
export const tickerSrc = (sym) => (KNOWN.has(sym) ? `/assets/tickers/${sym}.svg` : null);
export function ticker(sym, size = 32) {
  const src = tickerSrc(sym);
  return src ? `<img class="tk" src="${src}" width="${size}" height="${size}" alt="" loading="lazy">` : `<span class="tk tk-x" style="width:${size}px;height:${size}px" aria-hidden="true">${esc(String(sym).slice(0, 2))}</span>`;
}

// ---------------------------------------------------------------- time: the viewer's own clock, UTC on hover
const hm = (d) => d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
export function when(s) {
  const d = new Date(s * 1000), days = Math.round((new Date(d).setHours(0, 0, 0, 0) - new Date().setHours(0, 0, 0, 0)) / 864e5);
  const day = days === 0 ? "today" : days === 1 ? "tomorrow" : days === -1 ? "yesterday" : d.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" });
  return `${day} ${hm(d)}`;
}
export const timeTag = (s, text) => `<time datetime="${new Date(s * 1000).toISOString()}" title="${utc(s)}">${esc(text || when(s))}</time>`;

// ---------------------------------------------------------------- words
export const usd = (n) => "$" + fmtNum(n);
export const unit = (v, d) => Number(BigInt(v)) / 10 ** d;
export function strikeOf(m) {
  const d = m.feed.decimals;
  if (m.kind === "ABOVE") return { text: usd(unit(m.a, d)), target: unit(m.a, d) };
  if (m.kind === "MOVE_UP") { const t = unit(m.a, d) * (1 + Number(m.b) / 1e4); return { text: usd(t), target: t }; }
  return { text: `${usd(unit(m.a, d))} to ${usd(unit(m.b, d))}`, lo: unit(m.a, d), hi: unit(m.b, d) };
}
export function plainQ(m) {
  const s = strikeOf(m), verb = m.feed.asset === "crypto" ? "is" : "closes", by = when(m.settleTime);
  if (m.kind === "ABOVE") return `${m.feed.symbol} ${verb} at or above ${s.text} ${by}?`;
  if (m.kind === "MOVE_UP") return `${m.feed.symbol} up ${Number(m.b) / 100}% to ${s.text} by ${by}?`;
  return `${m.feed.symbol} ${verb} between ${s.text.replace(" to ", " and ")} ${by}?`;
}
/** How far the live price is from the strike, in plain words. */
export function distance(m, px) {
  if (!px) return "";
  const s = strikeOf(m), p = (a, b) => `${Math.abs((a / b - 1) * 100).toFixed(2)}%`;
  if (m.kind === "RANGE") return px < s.lo ? `${p(px, s.lo)} below the band` : px >= s.hi ? `${p(px, s.hi)} above the band` : "inside the band";
  return px >= s.target ? `${p(px, s.target)} over the strike` : `${p(px, s.target)} under the strike`;
}
export const poolOf = (m) => BigInt(m.yesPool) + BigInt(m.noPool);

// ---------------------------------------------------------------- pieces
export function poolBar(m, { thin = false } = {}) {
  const y = m.odds.yesProb;
  if (y == null) return `<div class="pb empty${thin ? " thin" : ""}"><i></i></div>`;
  return `<div class="pb${thin ? " thin" : ""}" role="img" aria-label="YES ${(y * 100).toFixed(1)} percent, NO ${(100 - y * 100).toFixed(1)} percent"><i class="y" style="width:${(y * 100).toFixed(2)}%"></i></div>`;
}
export function oddsPair(m) {
  const y = m.odds.yesProb;
  return y == null ? `<span class="soft">Be the first. Pool opens at 0.</span>` : `<span class="yes">YES ${(y * 100).toFixed(1)}%</span><span class="no">NO ${(100 - y * 100).toFixed(1)}%</span>`;
}
/** What 10 USDG would return now; for an empty pool, a worked example. */
export function payoutHint(m) {
  return poolOf(m) === 0n ? `Example: 10 on YES against 20 on NO would return 29.40.` : `${usdg(poolOf(m), 0)} USDG in the pool`;
}
export function chip(live) {
  if (!live) return `<span class="px soft">no price</span>`;
  const c = live.change24h;
  return `<span class="px"><b class="num">${usd(live.price)}</b>${c == null ? "" : `<span class="num chg" title="Change over 24 hours, from Chainlink rounds">${c >= 0 ? "+" : "−"}${Math.abs(c * 100).toFixed(2)}%</span>`}</span>`;
}
export function spark(vals, w = 88, h = 26, cls = "") {
  if (!vals || vals.length < 2) return `<svg class="spark ${cls}" width="${w}" height="${h}" aria-hidden="true"><path d="M0 ${h / 2}H${w}" class="flat"/></svg>`;
  const lo = Math.min(...vals), hi = Math.max(...vals), r = hi - lo || 1;
  const d = vals.map((v, i) => `${i ? "L" : "M"}${((i / (vals.length - 1)) * (w - 4) + 1).toFixed(1)} ${(h - 3 - ((v - lo) / r) * (h - 6)).toFixed(1)}`).join("");
  return `<svg class="spark ${cls}" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" aria-hidden="true"><path d="${d}"/><circle cx="${w - 3}" cy="${(h - 3 - ((vals.at(-1) - lo) / r) * (h - 6)).toFixed(1)}" r="1.6"/></svg>`;
}
/** Term with a tooltip. Works on hover, focus and tap. */
const TERMS = {
  parimutuel: "All stakes go in one pool. The winning side splits it, so the odds are just the pool ratio.",
  lock: "The moment staking stops. The pools, and so the odds, are final from here.",
  settle: "Anyone submits the first Chainlink round at or after settle time. The contract checks it and picks the side.",
  void: "The market is cancelled and every stake comes back in full, without a fee.",
  fee: "2% of the pool on settled markets. Nothing on voids.",
  pool: "Every USDG staked on this market, both sides together.",
  strike: "The price the settle round is compared with.",
};
export const term = (k, text) => `<button type="button" class="term-tip" aria-label="${esc((text || k) + ": " + TERMS[k])}" data-tip="${esc(TERMS[k])}">${esc(text || k)}</button>`;

/** Market row used on home, overview and markets. `feeds` maps symbol -> /feeds entry. */
export function marketRow(m, feeds, { cta = true, left = until } = {}) {
  const live = feeds[m.feed.symbol]?.live, over = m.phase === "settled" || m.phase === "void";
  const state = m.phase === "settled" ? `<b class="${m.outcomeYes ? "yes" : "no"}">${m.outcomeYes ? "YES" : "NO"} won</b><span class="soft num">at ${usd(unit(m.settlePrice, m.feed.decimals))}</span>`
    : m.phase === "void" ? `<b>Refunded</b><span class="soft">${esc(m.voidReason)}</span>`
    : m.phase === "due" ? `<b>Ready to settle</b><span class="soft">anyone can</span>`
    : m.phase === "locked" ? `<b class="num" data-until="${m.settleTime}">${left(m.settleTime)}</b><span class="soft">to settlement</span>`
    : `<b class="num" data-until="${m.lockTime}">${left(m.lockTime)}</b><span class="soft">to lock, ${timeTag(m.lockTime)}</span>`;
  return `<a class="mrow ${m.phase}" href="/market/${m.id}">
    <span class="mrow-em" aria-hidden="true">${emblemSvg(m, { size: 148 })}</span>
    ${ticker(m.feed.symbol, 36)}
    <span class="mrow-q"><b>${esc(plainQ(m))}</b><span class="soft">${KIND[m.kind]}, ${over ? "settle time " + timeTag(m.settleTime) : esc(distance(m, live?.price)) || "waiting for a price"}</span></span>
    <span class="mrow-px">${chip(live)}${spark(live?.spark)}</span>
    <span class="mrow-odds">${poolBar(m, { thin: true })}<span class="pair num">${oddsPair(m)}</span><span class="soft">${payoutHint(m)}</span></span>
    <span class="mrow-t">${state}</span>
    ${cta ? `<span class="mrow-go">${over ? "View" : m.phase === "open" ? "Take a side" : "Open"}</span>` : ""}
  </a>`;
}
/** Markets with stakes first, then whatever locks soonest. */
export const curated = (list) => [...list].sort((a, b) => { const A = poolOf(a), B = poolOf(b); if (!!a.featured !== !!b.featured) return a.featured ? -1 : 1; return A === B ? a.lockTime - b.lockTime : A > B ? -1 : 1; });
export const skeleton = (n) => Array.from({ length: n }, () => `<div class="mrow skel" aria-hidden="true"><i></i><i></i><i></i></div>`).join("");
