// Words for an event, its age, and the profit of a list of positions.
import { esc, usdg, short } from "./lib/site.js";
import { unit, usd } from "./lib/ui.js";

export const ago = (s) => (s < 5 ? "now" : s < 90 ? `${s} s` : s < 5400 ? `${Math.round(s / 60)} min` : s < 172800 ? `${Math.round(s / 3600)} h` : `${Math.round(s / 86400)} d`);

/** { type, html, who } for one /activity entry. */
export function describe(a) {
  const g = a.args, side = (y) => `<b class="${y ? "yes" : "no"}">${y ? "YES" : "NO"}</b>`;
  if (a.event === "Staked") return { type: "Stake", html: `${side(g.yes)} <span class="num">${usdg(g.amount)}</span>`, who: short(g.user) };
  if (a.event === "Claimed") return { type: "Claim", html: `Claimed <span class="num">${usdg(g.amount ?? g.payout ?? 0)}</span>`, who: short(g.user) };
  if (a.event === "Settled") return { type: "Settle", html: `${side(a.market?.outcomeYes)} won${a.market ? ` at <span class="num">${usd(unit(a.market.settlePrice, a.market.feed.decimals))}</span>` : ""}`, who: short(g.settler) };
  if (a.event === "Voided") return { type: "Void", html: `Refunded, ${esc(a.market?.voidReason || "void")}`, who: short(g.settler ?? g.by) };
  if (a.event === "MarketCreated") return { type: "Create", html: "Market opened", who: short(g.creator) };
  return { type: a.event, html: esc(a.event), who: "" };
}

/** What ended positions returned against what went in. Voids return the stake. */
export function profit(rows) {
  let net = 0n, atStake = 0n, over = 0;
  for (const r of rows) {
    const put = BigInt(r.yes) + BigInt(r.no);
    if (r.phase === "settled") {
      over++;
      const pool = BigInt(r.outcomeYes ? r.yesPool : r.noPool), mine = BigInt(r.outcomeYes ? r.yes : r.no);
      net += (pool ? (mine * BigInt(r.payoutPool)) / pool : 0n) - put;
    } else if (r.phase === "void") over++;
    else atStake += put;
  }
  return { net, atStake, over };
}
