// Recomputes one settlement in the browser from /rpc reads only. The mainnet comparison is the one part the server does.
import { decodeEventLog } from "viem";
import { $, api, boot, esc, price, short, toast, usdg, utc } from "./lib/site.js";
import { abis, contracts, read, rpc } from "./lib/chain.js";
import { ticker } from "./lib/ui.js";

boot();
const FEED = (n, inputs, outputs) => ({ type: "function", name: n, stateMutability: "view", inputs: inputs.map((type) => ({ type })), outputs: outputs.map((type) => ({ type })) });
const R5 = ["uint80", "int256", "uint256", "uint256", "uint80"];
const FABI = [FEED("getRoundData", ["uint80"], R5), FEED("latestRoundData", [], R5), FEED("phaseAggregators", ["uint16"], ["address"])];
let run = 0;

async function verify(id) {
  const me = ++run, checks = [];
  const stop = () => me !== run;
  const show = () => ($("#v-checks").innerHTML = checks.map((c) => `<li><b class="${c.ok ? "yes" : "no"}">${c.ok ? "pass" : "FAIL"}</b><span>${esc(c.name)}</span><span class="mono">${esc(c.note)}</span></li>`).join(""));
  const check = (name, ok, note) => { checks.push({ name, ok, note }); if (!stop()) show(); };
  $("#v-checks").innerHTML = ""; $("#v-pay").hidden = true; $("#v-res").textContent = ""; $("#v-curl").hidden = $("#v-copy").hidden = true; $("#v-mkv").innerHTML = "";
  $("#v-q").textContent = `Reading market #${id}`;
  const [A, C] = await Promise.all([abis(), contracts()]), mk = C.ClapperMarkets.address, M = A.ClapperMarkets;
  const count = await read(mk, M, "marketCount");
  if (BigInt(id) >= count) { if (!stop()) $("#v-q").textContent = `Market #${id} does not exist. The contract holds ${count}.`; return; }
  const [m, fee, win, code] = await Promise.all([read(mk, M, "getMarket", [BigInt(id)]), read(mk, M, "FEE_BPS"), read(mk, M, "STALE_WINDOW"), rpc("eth_getCode", [mk, "latest"])]);
  const info = await api(`/markets/${id}`), dec = info.feed.decimals;
  if (stop()) return;
  $("#v-q").innerHTML = `<a href="/market/${id}">#${id}</a> ${esc(info.question)}`;
  if (m.state === 0) { $("#v-res").textContent = "Open"; $("#v-q").innerHTML += "<br><span class=\"soft\">Nothing to recompute until it settles.</span>"; return; }
  const total = m.yesPool + m.noPool;
  const logs = await rpc("eth_getLogs", [{ address: mk, fromBlock: "0x" + Math.max(0, (info.createdBlock || 1) - 1).toString(16), toBlock: "latest", topics: [null, "0x" + BigInt(id).toString(16).padStart(64, "0")] }]);
  const evs = logs.map((l) => { try { return decodeEventLog({ abi: M, data: l.data, topics: l.topics }); } catch { return null; } }).filter(Boolean);
  const acc = {};
  for (const e of evs.filter((x) => x.eventName === "Staked")) { const a = (acc[e.args.user] ||= { yes: 0n, no: 0n }); a[e.args.yes ? "yes" : "no"] += e.args.amount; }
  const rows = Object.entries(acc), sumY = rows.reduce((s, [, a]) => s + a.yes, 0n), sumN = rows.reduce((s, [, a]) => s + a.no, 0n);
  check("The contract has code at this address", code.length > 2, `${mk}, ${(code.length - 2) / 2} bytes`);
  check("The Staked events add up to both pools", sumY === m.yesPool && sumN === m.noPool, `YES ${usdg(sumY)}, NO ${usdg(sumN)} from ${rows.length} accounts`);
  const isVoid = m.state === 2;
  let payoutPool = total, wonYes = m.outcomeYes;
  if (isVoid) check("Void: one side empty, or a stale or bad feed answer", m.voidReason !== 1 || m.yesPool === 0n || m.noPool === 0n, info.voidReason + ". Every stake is refunded.");
  else {
    const rid = m.settleRound, phase = Number(rid >> 64n), agg = rid & ((1n << 64n) - 1n);
    const r = await read(m.feed, FABI, "getRoundData", [rid]);
    let prevAt = 0n;
    if (agg > 1n) prevAt = (await read(m.feed, FABI, "getRoundData", [rid - 1n]))[3];
    else if (phase > 1) { const old = await read(m.feed, FABI, "phaseAggregators", [phase - 1]); if (!/^0x0+$/.test(old)) prevAt = (await read(old, FABI, "latestRoundData"))[3]; }
    check("The stored price is the round's answer", r[1] === m.settlePrice, `round ${rid} answered ${price(r[1], dec)}`);
    check("The round came at or after settle time, inside the stale window", r[3] >= m.settleTime && r[3] <= m.settleTime + win, `settle ${utc(Number(m.settleTime))}, round ${utc(Number(r[3]))}`);
    check("The round before it came earlier, so this is the first one", prevAt < m.settleTime, prevAt ? `previous round ${utc(Number(prevAt))}` : "no earlier round");
    const k = Number(m.kind), p = r[1];
    wonYes = k === 0 ? p >= m.a : k === 1 ? p * 10000n >= m.a * (10000n + m.b) : p >= m.a && p < m.b;
    check("The rule gives the stored outcome", wonYes === m.outcomeYes, `${info.rule}. Computed ${wonYes ? "YES" : "NO"}, stored ${m.outcomeYes ? "YES" : "NO"}`);
    payoutPool = total - (total * fee) / 10000n;
    check("The payout pool is both pools minus the fee", payoutPool === m.payoutPool, `${usdg(total)} minus ${Number(fee) / 100}% is ${usdg(payoutPool)}`);
  }
  // payouts
  const side = wonYes ? "yes" : "no", winPool = wonYes ? m.yesPool : m.noPool, claimed = {};
  for (const e of evs.filter((x) => x.eventName === "Claimed")) claimed[e.args.user] = e.args.amount;
  const winners = isVoid ? 0n : BigInt(rows.filter(([, a]) => a[side] > 0n).length);
  let allOk = true;
  const html = await Promise.all(rows.map(async ([user, a]) => {
    const mine = isVoid ? a.yes + a.no : a[side] ? (a[side] * payoutPool) / winPool : 0n;
    const says = claimed[user] ?? (await read(mk, M, "claimable", [BigInt(id), user]));
    const d = says - mine, ok = d >= 0n && d <= winners; // the last winner to claim gets the rounding dust
    allOk &&= ok;
    return `<tr><td class="mono">${short(user)}</td><td class="num r">${usdg(a.yes)}</td><td class="num r">${usdg(a.no)}</td><td class="num r">${usdg(mine, 6)}</td><td class="${ok ? "yes" : "no"}">${ok ? "same" : usdg(says, 6)}${ok && d ? `, plus ${d} millionth dust` : ""}${claimed[user] != null ? ", claimed" : says ? ", claimable" : ""}</td></tr>`;
  }));
  check("Every payout matches what the contract paid or will pay", allOk, `${rows.length} accounts, rounded down to 0.000001 USDG`);
  if (stop()) return;
  $("#v-rows").innerHTML = html.join("") || `<tr><td colspan="5" class="soft">Nobody staked on this market.</td></tr>`;
  $("#v-pay").hidden = false;
  const bad = checks.filter((c) => !c.ok).length;
  $("#v-res").textContent = bad ? `${bad} failed` : `${checks.length} of ${checks.length} pass`;
  $("#v-res").className = bad ? "no" : "yes";
  $("#v-res").dataset.done = id;
  if (isVoid) { $("#v-main").textContent = "A void market used no round, so there is nothing to compare on mainnet."; return; }
  $("#v-main").textContent = "Reading the round on mainnet.";
  const s = await api(`/markets/${id}/proof`);
  if (stop()) return;
  const a = s.rounds.fork, b = s.rounds.mainnet;
  $("#v-main").innerHTML = !b ? "Mainnet did not answer just now. The command below asks it without this server." : a.answer === b.answer && a.updatedAt === b.updatedAt ? `<b class="yes">Identical.</b> This server read both. The command below asks mainnet without it.` : `<b class="no">Different.</b> The fork round does not equal the mainnet round.`;
  $("#v-mkv").innerHTML = [["round", s.settleRound], ["fork answer", a?.answer || "none"], ["mainnet answer", b?.answer || "not read"], ["fork updatedAt", String(a?.updatedAt ?? "none")], ["mainnet updatedAt", String(b?.updatedAt ?? "not read")], ["feed", `<a href="${esc(s.feedExplorer)}" rel="noopener">${short(s.chainlinkFeed)}</a>`]].map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join("");
  $("#v-curl").textContent = s.askMainnetYourself; $("#v-curl").hidden = $("#v-copy").hidden = false;
  $("#v-copy").onclick = () => navigator.clipboard.writeText(s.askMainnetYourself).then(() => toast("Copied"), () => toast("Could not copy", true));
}
const go = (id) => verify(id).catch((e) => { $("#v-q").textContent = "Could not read the chain: " + e.message; });
$("#v-form").addEventListener("submit", (e) => { e.preventDefault(); const id = $("#v-id").value.trim(); history.replaceState(null, "", "/verify?id=" + encodeURIComponent(id)); go(Number(id)); });
(async () => {
  const want = new URLSearchParams(location.search).get("id"), done = (await api("/markets?state=settled").catch(() => [])).sort((a, b) => b.settleTime - a.settleTime);
  const id = /^\d{1,9}$/.test(want || "") ? Number(want) : done[0]?.id;
  $("#v-list").innerHTML = done.slice(0, 6).map((m) => `<a class="lrow" href="/verify?id=${m.id}">${ticker(m.feed.symbol, 28)}<span><b>${esc(m.title)}</b><br><span class="soft mono">round ${esc(m.settleRound)}</span></span><b class="e ${m.outcomeYes ? "yes" : "no"}">${m.outcomeYes ? "YES" : "NO"}</b></a>`).join("") || `<p class="note">Nothing has settled on this fork yet.</p>`;
  if (id == null) return;
  $("#v-id").value = id;
  go(id);
})();
