import { $, api, boot, esc, toast, events, short, usdg } from "./lib/site.js";
import { oddsPair, plainQ, ticker, timeTag } from "./lib/ui.js";
import { abis, contracts, simulate } from "./lib/chain.js";
import { wallet, connect, sendTx } from "./lib/wallet.js";
import { phaseTag } from "./market-common.js";
import { profit } from "./activity-common.js";

boot();
let rows = [], busy = false;
const result = (r) => (r.phase === "settled" ? `<b class="${r.outcomeYes ? "yes" : "no"}">${r.outcomeYes ? "YES" : "NO"}</b>` : r.phase === "void" ? "refund, " + esc(r.voidReason) : "settles " + timeTag(r.settleTime));
function paint() {
  const b = $("#pf-go"), total = rows.reduce((s, r) => s + BigInt(r.claimable), 0n), p = profit(rows);
  $("#pt-claim").textContent = usdg(total);
  $("#pt-stake").textContent = usdg(p.atStake);
  $("#pt-net").textContent = `${p.net < 0n ? "−" : p.net > 0n ? "+" : ""}${usdg(p.net < 0n ? -p.net : p.net)}`;
  $("#pt-net").className = p.net < 0n ? "no" : p.net > 0n ? "yes" : "";
  $("#pt-n").textContent = rows.length;
  $("#pf-tbl").hidden = !rows.length;
  $("#pf-demo").hidden = !!rows.length;
  if (!wallet.account) { b.textContent = "Connect wallet"; b.hidden = false; $("#pf-state").textContent = "Connect a wallet to read its stakes from the fork."; return; }
  $("#pf-state").textContent = rows.length ? `${rows.length} market${rows.length === 1 ? "" : "s"}, ${usdg(total)} USDG claimable` : "This account has no stakes on the fork yet.";
  b.hidden = total === 0n;
  b.disabled = busy;
  b.textContent = `Claim all, ${usdg(total)} USDG`;
  $("#pf-body").innerHTML = rows.map((r) => `<tr><td><a class="pf-m" href="/market/${r.id}">${ticker(r.feed.symbol, 28)}<span>${esc(r.title)}</span></a></td><td>${phaseTag(r)}</td><td class="num r">${usdg(r.yes)}</td><td class="num r">${usdg(r.no)}</td><td>${result(r)}</td><td class="num r ${r.claimable !== "0" ? "yes" : "soft"}">${r.claimed ? "claimed" : usdg(r.claimable)}</td></tr>`).join("");
}
/** Nobody connected: show a real account from the fork, labelled, so the page explains itself. */
async function sample() {
  const last = (await api("/activity?limit=60&event=staked"))[0];
  if (!last) return;
  const m = last.market, side = last.args.yes;
  $("#pf-dl").textContent = `Sample: fork account ${short(last.args.user)}`;
  $("#pf-sample").innerHTML = `<a class="lrow" href="/market/${m.id}">${ticker(m.feed.symbol, 28)}<span><b>${esc(m.question)}</b><br><span class="soft">${side ? "YES" : "NO"} with ${usdg(last.args.amount)} test USDG</span></span><span class="e">${phaseTag(m)}</span></a>`;
}
async function load() {
  if (wallet.account) rows = (await api("/positions/" + wallet.account)).sort((a, b) => b.id - a.id);
  paint();
}
$("#pf-go").onclick = async () => {
  if (busy) return;
  busy = true;
  try {
    if (!wallet.account) await connect();
    else {
      const [A, C] = await Promise.all([abis(), contracts()]), mk = C.ClapperMarkets.address;
      const ids = rows.filter((r) => r.claimable !== "0").map((r) => BigInt(r.id));
      await sendTx(mk, await simulate(wallet.account, mk, A.ClapperMarkets, "claimMany", [ids]), "Claim all");
    }
  } catch (e) { toast(e.code === 4001 ? "You declined it in the wallet." : e.message, true); }
  busy = false;
  load().catch(() => {});
};
const again = () => load().catch((e) => toast(e.message, true));
addEventListener("wallet", again);
events({ stake: again, settle: again, void: again, claim: again });
paint();
sample().catch(() => {});
