import { $, $$, api, boot, esc, toast, utc, fmtNum } from "./lib/site.js";
import { abis, contracts, simulate } from "./lib/chain.js";
import { wallet, connect, sendTx } from "./lib/wallet.js";
import { chip, emblemSvg, ticker, usd, when } from "./lib/ui.js";
import { syncClock, forkNow } from "./market-common.js";
import { nextDailySettle, niceStrike, LOCK_BEFORE, HOUR, DAY } from "../../server/schedule.mjs"; // the keeper's own calendar

boot();
let feeds = [], A, C, busy = false;
const feed = () => feeds.find((f) => f.address === $("#c-feed").value);
const kind = () => Number($("#c-kind").value);
const toInput = (s) => new Date(s * 1000).toISOString().slice(0, 16);
const fromInput = (v) => (v ? Math.floor(Date.parse(v + ":00Z") / 1000) : 0);

/** "150.25" -> feed integer from the decimal text, no floats. Null if it is not a positive decimal that fits. */
function units(s, dec) {
  const x = /^(\d+)(?:\.(\d+))?$/.exec(String(s).trim());
  if (!x || (x[2] || "").length > dec) return null;
  const v = BigInt(x[1] + (x[2] || "").padEnd(dec, "0"));
  return v > 0n ? v : null;
}
function prefill() {
  const f = feed(), p = f.live?.price;
  if (p) { $("#c-strike").value = niceStrike(p); $("#c-low").value = niceStrike(p * 0.98, "down"); $("#c-high").value = niceStrike(p * 1.02, "up"); }
  $("#c-px").innerHTML = chip(f.live);
  $$("#c-grid button").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.a === f.address)));
  $("#c-feednote").textContent = (p ? `Last Chainlink round: ${fmtNum(p)}, ${utc(f.live.updatedAt)}. ` : "No live price right now. ") + (f.dailyEligible ? "" : "Sparse feed: rounds can come more than 6 hours apart, so a market on it may void.");
}
function nextClose() {
  const s = nextDailySettle(feed().hours, forkNow(), LOCK_BEFORE + HOUR);
  $("#c-settle").value = toInput(s);
  $("#c-lock").value = toInput(s - LOCK_BEFORE);
  check();
}
/** Same limits the contract enforces, in words. Returns { a, b, lock, settle, q } or { error }. */
function parse() {
  const f = feed(), k = kind(), now = forkNow();
  const lock = fromInput($("#c-lock").value), settle = fromInput($("#c-settle").value);
  if (!lock || !settle) return { error: "Set both times." };
  if (lock <= now) return { error: "Staking has to lock in the future." };
  if (lock >= settle) return { error: "Lock has to come before settle time." };
  if (settle < now + HOUR) return { error: "It has to settle at least 1 hour from now." };
  if (settle > now + 35 * DAY) return { error: "It has to settle within 35 days." };
  const at = utc(settle);
  if (k === 0) {
    const a = units($("#c-strike").value, f.decimals);
    return a ? { a, b: 0n, lock, settle, q: `${f.symbol} at or above ${$("#c-strike").value} at ${at}?` } : { error: "Enter a strike, like 150.50." };
  }
  if (k === 1) {
    const b = units($("#c-move").value, 2);
    return b && b <= 5000n ? { a: null, b, lock, settle, q: `${f.symbol} up ${$("#c-move").value}% from its current round by ${at}?` } : { error: "Enter a move between 0.01 and 50." };
  }
  const a = units($("#c-low").value, f.decimals), b = units($("#c-high").value, f.decimals);
  return a && b && b > a ? { a, b, lock, settle, q: `${f.symbol} between ${$("#c-low").value} and ${$("#c-high").value} at ${at}?` } : { error: "Enter a low and a higher high." };
}
function check() {
  $$("[data-for]").forEach((e) => (e.hidden = e.dataset.for !== String(kind())));
  const f = feed();
  if (!f) return;
  const p = parse();
  $("#c-art").innerHTML = `${ticker(f.symbol, 40)}<span><b>${esc(f.symbol)}</b><br><span class="soft">${f.live ? usd(f.live.price) : "no price"}</span></span>${emblemSvg({ id: 0, feed: f, yesPool: "0", noPool: "0" }, { size: 96 })}`;
  const lockAt = fromInput($("#c-lock").value), endAt = fromInput($("#c-settle").value);
  $("#c-local").textContent = lockAt && endAt ? `On your clock: locks ${when(lockAt)}, settles after ${when(endAt)}.` : "";
  $("#c-q").textContent = p.q || "Fill in the form to read the question.";
  $("#c-msg").textContent = p.error || "Ready. Your wallet signs one createMarket call.";
  $("#c-go").textContent = wallet.account ? "Create market" : "Connect wallet";
  $("#c-go").disabled = busy || !!(wallet.account && p.error);
  $("#c-kv").innerHTML = p.error ? "" : `<dt>feed</dt><dd><a href="${esc(f.explorer)}" rel="noopener">${esc(f.description)}</a></dd><dt>locks</dt><dd>${utc(p.lock)}</dd><dt>settles after</dt><dd>${utc(p.settle)}</dd><dt>fee</dt><dd>2% of the pool if it settles, 0 if it voids</dd>`;
}
$("#c-form").addEventListener("input", check);
$("#c-feed").addEventListener("change", () => { prefill(); nextClose(); });
$("#c-next").onclick = nextClose;
$("#c-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  if (busy || !A) return;
  busy = true; check();
  try {
    if (!wallet.account) await connect();
    else {
      const p = parse(), f = feed(), mk = C.ClapperMarkets.address;
      if (p.error) throw new Error(p.error);
      if (kind() === 1) {
        const { round } = await api(`/rounds/${f.address}?mode=at`);
        if (!round) throw new Error("The feed has no round to open from.");
        p.a = BigInt(round.roundId);
      }
      const rc = await sendTx(mk, await simulate(wallet.account, mk, A.ClapperMarkets, "createMarket", [f.address, kind(), p.a, p.b, BigInt(p.lock), BigInt(p.settle)]), "Create market");
      const id = Number(BigInt(rc.logs.find((l) => l.address.toLowerCase() === mk.toLowerCase()).topics[1]));
      // the indexer picks the event up on its next poll
      for (let i = 0; i < 20; i++) { if ((await api("/markets")).some((x) => x.id === id)) break; await new Promise((t) => setTimeout(t, 400)); }
      location.href = `/market/${id}`;
    }
  } catch (err) { toast(err.code === 4001 ? "You declined it in the wallet." : err.message, true); }
  busy = false; check();
});
(async () => {
  try {
    await syncClock().catch(() => {});
    [feeds, A, C] = await Promise.all([api("/feeds"), abis(), contracts()]);
    const names = { crypto: "Crypto", etf: "ETFs", stock: "Stocks" };
    $("#c-feed").innerHTML = Object.entries(names).map(([k, n]) => `<optgroup label="${n}">${feeds.filter((f) => f.asset === k).map((f) => `<option value="${f.address}">${esc(f.symbol)}</option>`).join("")}</optgroup>`).join("");
    $("#c-grid").innerHTML = feeds.map((f) => `<button type="button" aria-pressed="false" data-a="${f.address}">${ticker(f.symbol, 24)}${esc(f.symbol)}</button>`).join("");
    $$("#c-grid button").forEach((b) => (b.onclick = () => { $("#c-feed").value = b.dataset.a; prefill(); nextClose(); }));
    prefill(); nextClose();
    addEventListener("wallet", check);
  } catch (e) { $("#c-feednote").textContent = "Could not load the feeds: " + e.message; }
})();
