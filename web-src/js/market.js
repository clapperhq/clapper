import { $, $$, api, boot, esc, toast, events, utc, short, price, usdg } from "./lib/site.js";
import { distance, emblemSvg, plainQ, strikeOf, term, ticker, usd } from "./lib/ui.js";
import { abis, contracts, read, simulate } from "./lib/chain.js";
import { wallet, connect, sendTx } from "./lib/wallet.js";
import { KIND, phaseTag, strikeText, startTicker, syncClock, forkNow, left, payoutFor, parseUsdg } from "./market-common.js";
import { oddsChart } from "./odds-chart.js";

boot();
const id = Number(location.pathname.match(/\/market\/(\d+)/)?.[1]);
let live = null, m = null, side = true, bal = null, allowance = 0n, busy = false, A, C;

// The API phase is a snapshot; between refreshes the clock decides.
function phase() {
  if (m.phase === "settled" || m.phase === "void") return m.phase;
  const t = forkNow();
  return t >= m.settleTime ? "due" : t >= m.lockTime ? "locked" : "open";
}
const oneSided = () => BigInt(m.yesPool) === 0n || BigInt(m.noPool) === 0n;

function head() {
  $("#m-tk").innerHTML = ticker(m.feed.symbol, 56);
  $("#m-h").textContent = plainQ(m);
  $("#m-q").innerHTML = `${esc(KIND[m.kind])}. ${live ? `${esc(m.feed.symbol)} reads <span class="num">${usd(live.price)}</span>${phase() === "open" || phase() === "locked" ? ", " + esc(distance(m, live.price)) : ""}.` : ""}`;
  $("#m-meta").innerHTML = `${phaseTag({ phase: phase() })} Market #${m.id} on the local fork`;
  $("#m-em").innerHTML = emblemSvg(m, { size: 172 });
  document.title = `${m.title} | Clapper`;
}
function pools() {
  const y = m.odds.yesProb, p = phase(), b = (v) => (v == null ? "0" : (v * 100).toFixed(1) + "%");
  $("#m-pool").innerHTML = `<div class="two-n"><div><span class="yes">YES, ${usdg(m.yesPool)} USDG</span><b class="yes">${b(y)}</b></div><div><span class="no">NO, ${usdg(m.noPool)} USDG</span><b class="no">${b(y == null ? null : 1 - y)}</b></div></div>`
    + (y == null ? `<div class="poolbar big"><span class="none">Be the first. The pool opens at 0.</span></div>` : `<div class="poolbar big" role="img" aria-label="YES ${b(y)}, NO ${b(1 - y)}"><span class="y" style="flex-basis:${(y * 100).toFixed(1)}%"></span><span class="n" style="flex-basis:${((1 - y) * 100).toFixed(1)}%"></span></div>`);
  const cell = (k, v) => `<div><span>${k}</span><b class="num">${v}</b></div>`;
  const clock = p === "open" ? cell(term("lock", "Locks in"), `<span data-until="${m.lockTime}">${left(m.lockTime)}</span>`) : p === "locked" ? cell(term("settle", "Settles in"), `<span data-until="${m.settleTime}">${left(m.settleTime)}</span>`) : cell("Result", p === "settled" ? (m.outcomeYes ? "YES" : "NO") : p === "void" ? "refunded" : "due");
  $("#m-nums").innerHTML = clock + cell(term("pool", "Pool"), usdg(BigInt(m.yesPool) + BigInt(m.noPool), 0) + " USDG") + cell("YES pays", m.odds.yesMultiple ? m.odds.yesMultiple.toFixed(2) + "x" : "open") + cell("NO pays", m.odds.noMultiple ? m.odds.noMultiple.toFixed(2) + "x" : "open");
}
function explain() {
  const y = BigInt(m.yesPool), n = BigInt(m.noPool), t = y + n, f = (t * 200n) / 10000n;
  const ex = y && n ? `If YES wins here, the ${usdg(y)} on YES split ${usdg(t - f)}: the whole pool minus the 2% ${term("fee", "fee")}.` : `Example: 10 on YES and 20 on NO make a pool of 30. If YES wins, it gets 29.40 back: the pool minus the 2% ${term("fee", "fee")}.`;
  $("#m-how").innerHTML = `<p>Every stake goes in one ${term("parimutuel", "pool")}. The winning side splits it, in proportion to what each account put in.</p><p>${ex}</p><p><b>The losing side gets nothing.</b> If one side is empty at ${term("lock", "lock")}, the market is ${term("void", "void")} and everyone is refunded.</p>`;
}
function history() {
  oddsChart($("#m-chart"), m);
  $("#m-hist").innerHTML = m.history.length ? [...m.history].reverse().map((h) => {
    const y = BigInt(h.yesPool), t = y + BigInt(h.noPool);
    return `<tr><td class="num">${utc(h.t).slice(5, 16)}</td><td class="mono"><a href="/api/v1/tx/${h.tx}" aria-label="Transaction of this stake">${short(h.user)}</a></td><td class="${h.yes ? "yes" : "no"}">${h.yes ? "YES" : "NO"}</td><td class="num r">${usdg(h.amount)}</td><td class="num r">${(Number((y * 1000n) / t) / 10).toFixed(1)}%</td></tr>`;
  }).join("") : `<tr><td colspan="5" class="soft">Nobody has staked yet. The first stake sets the odds.</td></tr>`;
}
function settleInfo() {
  const p = phase();
  const inLeft = (t) => `, in <span class="num" data-until="${t}">${left(t)}</span>`;
  const rows = [
    ["rule", esc(m.rule)], [term("strike"), esc(strikeText(m)) + (m.kind === "MOVE_UP" ? ", " + strikeOf(m).text : "")],
    ["feed", `<a href="${esc(m.feed.explorer)}" rel="noopener">${esc(m.feed.symbol)} ${short(m.feed.address)}</a>`],
    ["staking locks", utc(m.lockTime) + (p === "open" ? inLeft(m.lockTime) : "")],
    ["settles after", utc(m.settleTime) + (p === "open" || p === "locked" ? inLeft(m.settleTime) : "")],
    ["opened", `${utc(m.createdAt)} by ${short(m.creator)}`],
  ];
  if (m.phase === "settled") rows.push(["round", m.settleRound], ["updatedAt", utc(m.settleUpdatedAt)], ["answer", `${m.settlePrice} (${price(m.settlePrice, m.feed.decimals)})`], ["result", `<b class="${m.outcomeYes ? "yes" : "no"}">${m.outcomeYes ? "YES" : "NO"}</b>`], ["fee", `${usdg(m.fee)} USDG to the reserve`], ["settled by", `${short(m.settler)}, <a href="/api/v1/tx/${m.settleTx}">tx ${short(m.settleTx)}</a> on the fork`], ["check it", `<a href="/verify?id=${m.id}">Recompute this settlement</a>`]);
  if (m.phase === "void") rows.push(["result", `VOID: ${esc(m.voidReason)}`], ["refund", "every stake, in full"], ["voided by", `${short(m.settler)}, <a href="/api/v1/tx/${m.settleTx}">tx ${short(m.settleTx)}</a> on the fork`]);
  if (!m.dailyEligible) rows.push(["note", "Sparse feed. Its first round after the close can land more than 6 hours late, which voids the market."]);
  $("#m-settle").innerHTML = rows.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join("");
}

// ---------------------------------------------------------------- stake panel
function preview() {
  const open = phase() === "open";
  $("#m-stake").hidden = !open;
  if (!open) return;
  $("#s-yes").setAttribute("aria-pressed", String(side));
  $("#s-no").setAttribute("aria-pressed", String(!side));
  const amt = parseUsdg($("#s-amt").value);
  const r = amt ? payoutFor(side, amt, BigInt(m.yesPool), BigInt(m.noPool)) : null;
  $("#s-left").innerHTML = `<span data-until="${m.lockTime}">${left(m.lockTime)}</span> left`;
  $("#s-if").textContent = r?.refund ? "Refunded if nobody takes the other side" : `You get, if ${side ? "YES" : "NO"}`;
  $("#s-get").textContent = r ? usdg(r.payout) : "0.00";
  const rows = [["if it loses", r?.refund ? "not decided yet" : "0.00 USDG"]];
  if (r && !r.refund) rows.unshift(["payout", `${usdg(r.payout)} USDG`], ["per 1 USDG", `${(Number((r.payout * 10000n) / amt) / 10000).toFixed(4)} back`]);
  rows.push([term("fee"), "2% of the pool, taken off"]);
  if (bal != null) rows.push(["balance", `${usdg(bal)} USDG`]);
  $("#s-prev").innerHTML = rows.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join("");
  const b = $("#s-go"), msg = $("#s-msg");
  msg.textContent = "Later stakes move the odds until lock.";
  b.disabled = busy;
  if (!wallet.account) { b.textContent = "Connect wallet"; return; }
  b.textContent = (allowance >= (amt || 0n) ? "Stake" : "Approve and stake") + ` on ${side ? "YES" : "NO"}`;
  if (!amt || amt < 100000n) { b.disabled = true; msg.textContent = "The minimum stake is 0.10 USDG."; }
  else if (bal != null && amt > bal) { b.disabled = true; msg.textContent = "Not enough USDG in this account."; }
}
async function loadMine() {
  if (!wallet.account) { bal = null; $("#m-mine").hidden = true; return preview(); }
  const mk = C.ClapperMarkets.address;
  const [b, al, pos, claim] = await Promise.all([
    read(C.usdg, A.erc20, "balanceOf", [wallet.account]), read(C.usdg, A.erc20, "allowance", [wallet.account, mk]),
    read(mk, A.ClapperMarkets, "positions", [BigInt(id), wallet.account]), read(mk, A.ClapperMarkets, "claimable", [BigInt(id), wallet.account]),
  ]);
  bal = b; allowance = al;
  const [y, n, claimed] = pos;
  $("#m-mine").hidden = y + n === 0n;
  $("#p-kv").innerHTML = `<dt>YES</dt><dd>${usdg(y)} USDG</dd><dt>NO</dt><dd>${usdg(n)} USDG</dd><dt>claimable</dt><dd>${claimed ? "claimed" : usdg(claim) + " USDG"}</dd>`;
  $("#p-claim").hidden = claim === 0n;
  $("#p-claim").textContent = `Claim ${usdg(claim)} USDG`;
  preview();
}
const BTNS = ["#s-go", "#a-go", "#p-claim", "#f-go"];
async function run(fn) {
  if (busy) return;
  busy = true;
  BTNS.forEach((s) => ($(s).disabled = true));
  try { await fn(); } catch (e) { toast(e.code === 4001 ? "You declined it in the wallet." : e.message, true); }
  busy = false;
  BTNS.forEach((s) => ($(s).disabled = false));
  await load().catch(() => {});
}
const send = async (fn, args, label) => sendTx(C.ClapperMarkets.address, await simulate(wallet.account, C.ClapperMarkets.address, A.ClapperMarkets, fn, args), label);
$("#s-yes").onclick = () => { side = true; preview(); };
$("#s-no").onclick = () => { side = false; preview(); };
$("#s-amt").oninput = preview;
$$("[data-amt]").forEach((b) => (b.onclick = () => { $("#s-amt").value = b.dataset.amt; preview(); }));
$("#s-go").onclick = () => run(async () => {
  if (!wallet.account) { await connect(); return; }
  const amt = parseUsdg($("#s-amt").value);
  if (allowance < amt) await sendTx(C.usdg, await simulate(wallet.account, C.usdg, A.erc20, "approve", [C.ClapperMarkets.address, amt]), "Approve USDG");
  await send("stake", [BigInt(id), side, amt], "Stake");
});
$("#p-claim").onclick = () => run(() => send("claim", [BigInt(id)], "Claim"));
$("#f-go").onclick = () => run(async () => {
  if (!wallet.account) await connect();
  await api("/fork/faucet", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ address: wallet.account }) });
  toast("1,000 test USDG and 0.1 test ETH are on the fork");
});

// ---------------------------------------------------------------- settle
let due = null;
async function action() {
  const p = phase();
  const can = p === "due" || (p === "locked" && oneSided());
  $("#m-act").hidden = !can;
  if (!can) return;
  due = await api(`/markets/${id}/settle-round`);
  const r = due, go = $("#a-go");
  go.hidden = !["settle", "void", "voidStale"].includes(r.action);
  $("#a-h").textContent = r.action === "settle" ? "Ready to settle" : r.action === "wait" ? "Waiting for Chainlink" : "Void and refund";
  go.textContent = r.action === "settle" ? "Settle this market" : "Void this market";
  $("#a-p").textContent = r.action === "settle" ? `Round ${r.roundId} is the first one after settle time, published ${utc(r.updatedAt)} at ${price(r.answer, m.feed.decimals)}. Anyone can settle it.`
    : r.action === "wait" ? "Settle time has passed. No round has been published at or after it on the fork yet."
    : r.roundId === "0" ? "One side is empty. Voiding it makes every stake refundable." : "The feed published nothing inside the 6 hour window. Voiding it makes every stake refundable.";
}
$("#a-go").onclick = () => run(async () => {
  if (!wallet.account) await connect();
  if (due.action === "voidStale") await send("voidStale", [BigInt(id)], "Void");
  else await send("settle", [BigInt(id), BigInt(due.roundId)], due.action === "settle" ? "Settle" : "Void");
});

async function load() {
  try { m = await api(`/markets/${id}`); } catch (e) {
    if (m) return;
    $("#m-meta").textContent = "Not on the board";
    $("#m-h").textContent = "No such market";
    $("#m-q").textContent = e.message === "market not found" ? `Market #${id} does not exist. Open the markets page to pick one that does.` : "The API did not answer: " + e.message;
    return;
  }
  live ||= (await api("/feeds").catch(() => [])).find((f) => f.symbol === m.feed.symbol)?.live || null;
  head(); pools(); settleInfo(); explain();
  await Promise.all([action(), loadMine()]).catch((e) => toast(e.message, true));
  $("#m-body").hidden = false; // shown once everything above is in place, so nothing jumps
  history();
  $("#m-stn").textContent = m.history.length ? `${m.history.length} from ${m.stakers} accounts` : "";
}
(async () => {
  await syncClock().catch(() => {});
  [A, C] = await Promise.all([abis(), contracts()]);
  await load();
  startTicker();
  window.addEventListener("wallet", () => m && loadMine().catch(() => {}));
  const mine = (e) => Number(e.args.id) === id && load();
  events({ stake: mine, settle: mine, void: mine, claim: mine });
  let was = m && phase();
  setInterval(() => { if (m && phase() !== was) { was = phase(); load(); } }, 1000);
  setInterval(() => { if (m && ["due", "locked"].includes(phase())) action().catch(() => {}); }, 15_000);
})();
