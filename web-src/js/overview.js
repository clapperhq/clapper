import { $, api, boot, esc, events, short, toast, usdg, utc } from "./lib/site.js";
import { curated, marketRow, oddsPair, plainQ, poolOf, skeleton, spark, ticker, unit, usd } from "./lib/ui.js";
import { wallet, connect } from "./lib/wallet.js";
import { startTicker, syncClock, forkNow, left } from "./market-common.js";
import { ago, describe, profit } from "./activity-common.js";

boot();
$("#o-list").innerHTML = skeleton(6);

async function load() {
  const [ms, fs, acts] = await Promise.all([api("/markets"), api("/feeds"), api("/activity?limit=60")]);
  const feeds = Object.fromEntries(fs.map((f) => [f.symbol, f])), open = ms.filter((m) => m.phase === "open"), now = forkNow();
  const staked = open.filter((m) => poolOf(m) > 0n);
  $("#o-open").textContent = open.length;
  $("#o-open-s").textContent = `${staked.length} with stakes, ${open.length - staked.length} waiting for a first one`;
  $("#o-pool").textContent = usdg(ms.filter((m) => ["open", "locked", "due"].includes(m.phase)).reduce((s, m) => s + poolOf(m), 0n), 0);
  const stakes = acts.filter((a) => a.event === "Staked").reverse();
  let sum = 0;
  $("#o-pool-s").innerHTML = stakes.length > 1 ? `test USDG. Last ${stakes.length} stakes, added up:${spark(stakes.map((a) => (sum += Number(a.args.amount) / 1e6)), 240, 32)}` : "test USDG, both sides";
  const next = [...open].sort((a, b) => a.lockTime - b.lockTime);
  if (next[0]) { $("#o-lock").dataset.until = next[0].lockTime; $("#o-lock").textContent = left(next[0].lockTime); $("#o-lock-s").textContent = `${next.filter((m) => m.lockTime === next[0].lockTime).length} markets stop taking stakes`; }
  else { $("#o-lock").textContent = "none"; $("#o-lock-s").textContent = "the keeper opens the next markets within a minute"; }
  $("#o-list").innerHTML = curated(open).slice(0, 6).map((m) => marketRow(m, feeds, { cta: false, left })).join("") || `<p class="note">No open market right now. The keeper opens the next ones within a minute.</p>`;
  // one row per close, so six markets with the same lock do not print six times the same line
  const seen = new Set();
  $("#o-next").innerHTML = curated(next).filter((m) => !seen.has(m.feed.symbol) && seen.add(m.feed.symbol)).sort((a, b) => a.lockTime - b.lockTime).slice(0, 5).map((m) => `<a class="lrow" href="/market/${m.id}">${ticker(m.feed.symbol, 28)}<span><b>${esc(m.title)}</b></span><span class="num e" data-until="${m.lockTime}">${left(m.lockTime)}</span></a>`).join("") || `<p class="note">Nothing is waiting to lock.</p>`;
  const done = ms.filter((m) => m.phase === "settled").sort((a, b) => b.settleTime - a.settleTime).slice(0, 5);
  $("#o-settled").innerHTML = done.map((m) => `<a class="lrow" href="/market/${m.id}">${ticker(m.feed.symbol, 28)}<span><b>${esc(plainQ(m))}</b><br><span class="soft mono">round ${esc(m.settleRound)}, ${utc(m.settleUpdatedAt)}, tx ${short(m.settleTx)}</span></span><span class="e"><b class="${m.outcomeYes ? "yes" : "no"}">${m.outcomeYes ? "YES" : "NO"}</b><br><span class="soft num">${usd(unit(m.settlePrice, m.feed.decimals))}</span></span></a>`).join("") || `<p class="note">No market has settled on this fork yet.</p>`;
  $("#o-tape").innerHTML = acts.slice(0, 7).map((a) => { const d = describe(a); return `<a class="lrow" href="/market/${a.args.id}">${ticker(a.market?.feed.symbol || "?", 28)}<span>${d.html}<br><span class="soft">${esc(a.market?.title || "")}</span></span><span class="soft num e">${ago(now - a.time)}</span></a>`; }).join("") || `<p class="note">Nothing has happened on this fork yet.</p>`;
  await mine();
}
async function mine() {
  if (!wallet.account) {
    $("#o-pl").textContent = "no wallet"; $("#o-pl-s").textContent = "connect one to see what you won or lost";
    $("#o-mine").innerHTML = `<p class="note">Connect a wallet and your stakes show up here, with what you can claim.<br><button class="btn ghost" type="button" id="o-con">Connect wallet</button></p>`;
    $("#o-con").onclick = () => connect().catch((e) => toast(e.message, true));
    return;
  }
  const rows = await api("/positions/" + wallet.account), p = profit(rows);
  $("#o-pl").textContent = `${p.net < 0n ? "−" : "+"}${usdg(p.net < 0n ? -p.net : p.net)}`;
  $("#o-pl").className = p.net < 0n ? "no" : "yes";
  $("#o-pl-s").textContent = `USDG over ${p.over} ended market${p.over === 1 ? "" : "s"}. ${usdg(p.atStake)} still at stake.`;
  $("#o-mine").innerHTML = rows.length ? rows.sort((a, b) => b.id - a.id).slice(0, 5).map((r) => `<a class="lrow" href="/market/${r.id}">${ticker(r.feed.symbol, 28)}<span><b>${esc(r.title)}</b><br><span class="soft pair">${oddsPair(r)}</span></span><span class="num e">${r.claimed ? "claimed" : r.claimable !== "0" ? usdg(r.claimable) : usdg(BigInt(r.yes) + BigInt(r.no))}</span></a>`).join("") : `<p class="note">This account has no stakes on the fork yet. Any market page has a button for test USDG.<br><a class="btn ghost" href="/markets">Pick a market</a></p>`;
}
(async () => {
  await syncClock().catch(() => {});
  await load().catch((e) => { $("#o-list").innerHTML = `<p class="note">The API did not answer: ${esc(e.message)}. Start the fork with npm run fork, then reload.</p>`; });
  startTicker();
  addEventListener("wallet", () => mine().catch(() => {}));
  let t;
  const again = () => { clearTimeout(t); t = setTimeout(() => load().catch(() => {}), 400); };
  events({ stake: again, settle: again, void: again, market: again, claim: again });
})();
