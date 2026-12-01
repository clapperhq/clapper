import { $, api, boot, esc, usdg, utc } from "./lib/site.js";

import { ticker } from "./lib/ui.js";
import { upBar, upNote } from "./uptime.js";
boot();
const ago = (s) => (s < 90 ? `${s} s` : s < 5400 ? `${Math.round(s / 60)} min` : `${(s / 3600).toFixed(1)} h`);
const kv = (id, rows) => ($(id).innerHTML = rows.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join(""));
async function load() {
  if (document.hidden) return;
  try {
    const s = await api("/status"), now = s.serverTime, k = s.keeper;
    const since = (t) => (t ? `${utc(t)}, ${ago(now - t)} ago` : "not yet");
    kv("#s-chain", [
      ["fork block", s.fork.block.toLocaleString("en-US")], ["fork time", utc(s.fork.time)], ["forked at", `mainnet block ${Number(s.fork.forkBlock).toLocaleString("en-US")}`],
      ["mainnet block", s.mainnet.block ? `${s.mainnet.block.toLocaleString("en-US")}, read ${ago(now - s.mainnet.at)} ago` : "not reachable"],
      ["server up", ago(s.uptimeSec)], ["event streams", String(s.sseClients)],
    ]);
    kv("#s-mk", [
      ["open", String(s.stats.openMarkets)], ["settled", String(s.stats.settled)], ["void", String(s.stats.voided)],
      ["staked live", `${usdg(s.stats.usdgStakedLive)} USDG`], ["staked total", `${usdg(s.stats.usdgStakedAllTime)} USDG`],
      ["reserve", `${usdg(s.reserve.usdgBalance)} USDG`], ["token", s.reserve.tokenSet ? esc(s.reserve.token) : "not set, buy and burn off"],
    ]);
    kv("#s-keep", [
      ["last run", since(k.lastRun)], ["created", `${k.created} since start`], ["settled", `${k.settled} since start`], ["voided", `${k.voided} since start`],
      ["rpc", esc(s.mainnet.rpc?.active || s.mainnet.rpc?.using || "official with mirror failover")], ["fork refresh", since(k.lastRefresh)], ["last error", k.lastError ? esc(k.lastError) : "none"],
    ]);
    const set = (id, v, sub) => { $(id).textContent = v; $(id + "-s").textContent = sub; };
    set("#t-block", s.fork.block.toLocaleString("en-US"), `${ago(Math.max(0, now - s.fork.time))} old, forked at ${Number(s.fork.forkBlock).toLocaleString("en-US")}`);
    set("#t-keep", k.lastRun ? ago(now - k.lastRun) : "none", k.lastRun ? `since the last run, one every ${k.everySec} s` : "first run starts a few seconds after the server");
    set("#t-rpc", s.mainnet.rpc.using, s.rpc ? ["official", "mirror"].map((n) => `${n} ${s.rpc[n]?.block ? `${s.rpc[n].lag} behind, ${s.rpc[n].ms} ms` : "no answer"}`).join(". ") : "first probe is running");
    const d = s.uptime.day;
    set("#t-up", d.uptime == null ? "new" : (d.uptime * 100).toFixed(1) + "%", d.since ? `${d.ok} of ${d.expected} minutes since ${utc(Math.max(d.since, now - 86400))}` : "recording starts now");
    upBar($("#s-up"), s.uptime); $("#s-up-n").textContent = upNote(s.uptime);
    const L = s.lastSettlement;
    kv("#s-last", L ? [["market", `<a href="/market/${L.id}">#${L.id}</a> ${esc(L.question)}`], ["Chainlink round", `<a href="${esc(L.feedExplorer)}" rel="noopener">${L.round}</a>, ${utc(L.updatedAt)}`], ["answer", `${esc(L.symbol)} ${(Number(L.price) / 10 ** L.decimals).toLocaleString("en-US")}, ${L.outcomeYes ? "YES" : "NO"}`], ["settled", `${utc(L.at)} by ${esc(L.settler)}`], ["tx", `<a href="/api/v1/tx/${L.tx}">${L.tx}</a>`], ["check", `<a href="/verify?id=${L.id}">Recompute it from the chain</a>`]] : [["none", "No market has settled on this fork yet."]]);
    $("#s-log").innerHTML = k.lastActions.length ? k.lastActions.slice(0, 12).map((a) => `<li><span class="soft">${utc(a.t)}</span> ${esc(a.msg)}</li>`).join("") : `<li class="soft">Nothing was due yet.</li>`;
    $("#s-feeds").innerHTML = Object.entries(s.feeds).map(([sym, f]) => `<tr><td><span class="pf-m">${ticker(sym, 24)}${esc(sym)}</span></td><td class="num">${utc(f.updatedAt).replace(" UTC", "")}</td><td class="num r">${ago(f.ageSec)}</td><td class="mono">${esc(f.roundId)}</td></tr>`).join("");
    $("#s-all").hidden = false;
    $("#s-state").textContent = `Updated ${new Date(now * 1000).toISOString().slice(11, 19)} UTC`;
  } catch (e) { $("#s-state").textContent = "The status endpoint did not answer: " + e.message; }
}
load();
setInterval(load, 5000);
document.addEventListener("visibilitychange", load);
