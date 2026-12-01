import { $, $$, api, boot, esc, utc } from "./lib/site.js";
import { abis, contracts, rpc } from "./lib/chain.js";

import { ticker } from "./lib/ui.js";
boot();
const out = $("#d-out");
const show = (title, body) => { out.innerHTML = `<span class="k">${esc(title)}</span>\n${esc(body.length > 4000 ? body.slice(0, 4000) + "\n(cut here, open the URL for the rest)" : body)}`; };
let stream = null;
async function go(what) {
  stream?.close();
  stream = null;
  if (what === "rpc") return show("POST /rpc eth_blockNumber", JSON.stringify(await rpc("eth_blockNumber")));
  if (what === "events") {
    show("GET /api/v1/events", "waiting for the first event");
    stream = new EventSource("/api/v1/events");
    for (const k of ["hello", "stake", "settle", "void", "claim", "market"]) stream.addEventListener(k, (e) => show(`event: ${k}`, e.data));
    return;
  }
  if (what === "rounds") what = `/api/v1/rounds/${(await api("/feeds"))[0].address}?mode=at`;
  if (what === "positions") what = `/api/v1/positions/${(await api("/markets/0")).history[0].user}`;
  if (what === "tx") what = `/api/v1/tx/${(await api("/markets/0")).createdTx}`;
  const r = await fetch(what);
  show(`GET ${what}  ${r.status}`, await r.text());
}
$$("[data-run]").forEach((b) => b.addEventListener("click", () => go(b.dataset.run).catch((e) => show("failed", e.message))));

const sig = (f) => `${f.name}(${(f.inputs || []).map((i) => `${i.type} ${i.name}`.trim()).join(", ")})${f.outputs?.length ? " returns " + f.outputs.map((o) => o.internalType?.startsWith("struct") ? o.internalType.split(".").pop() : o.type).join(", ") : ""}`;
const block = (name, abi, type, view) => abi.filter((x) => x.type === type && (view == null || (x.stateMutability === "view" || x.stateMutability === "pure") === view)).map((x) => `<li>${esc(sig(x))}</li>`).join("");
(async () => {
  $("#d-rpc").textContent = location.origin + "/rpc";
  const [A, C, feeds] = await Promise.all([abis(), contracts(), api("/feeds")]);
  $("#d-addr").innerHTML = `<dt>markets</dt><dd>${C.ClapperMarkets.address}</dd><dt>reserve</dt><dd>${C.ClapperFeeReserve.address}</dd><dt>USDG</dt><dd><a href="https://robinhoodchain.blockscout.com/address/${C.usdg}" rel="noopener">${C.usdg}</a></dd><dt>router</dt><dd><a href="https://robinhoodchain.blockscout.com/address/${C.router}" rel="noopener">${C.router}</a></dd>`;
  $("#d-abi").innerHTML = ["ClapperMarkets", "ClapperFeeReserve"].map((n) => `<div><h3>${n}</h3><h4>Writes</h4><ul>${block(n, A[n], "function", false)}</ul><h4>Reads</h4><ul>${block(n, A[n], "function", true)}</ul><h4>Events</h4><ul>${block(n, A[n], "event")}</ul></div>`).join("");
  $("#d-feeds").innerHTML = feeds.map((f) => `<tr><td><span class="pf-m">${ticker(f.symbol, 24)}${esc(f.symbol)}</span></td><td>${esc(f.description)}</td><td class="mono"><a href="${esc(f.explorer)}" rel="noopener">${f.address}</a></td><td class="num">${f.live ? utc(f.live.updatedAt) : "."}</td><td>${f.dailyEligible ? "yes" : "sparse"}</td></tr>`).join("");
})().catch((e) => show("failed to load", e.message));
