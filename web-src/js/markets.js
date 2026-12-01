import { $, $$, api, boot, esc, events, usdg } from "./lib/site.js";
import { curated, marketRow, poolOf, skeleton, term } from "./lib/ui.js";
import { startTicker, syncClock, left } from "./market-common.js";

boot();
const FILTERS = { asset: "", kind: "", state: "live" };
let feeds = {}, rows = [];
$("#mk-term").innerHTML = term("parimutuel", "pool market");
$("#mk-body").innerHTML = skeleton(8);

// ---------------------------------------------------------------- filters <-> URL
function readUrl() {
  const q = new URLSearchParams(location.search);
  for (const k of Object.keys(FILTERS)) FILTERS[k] = q.get(k) ?? (k === "state" ? "live" : "");
}
function writeUrl() {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(FILTERS)) if (v && !(k === "state" && v === "live")) q.set(k, v);
  const s = q.toString();
  history.replaceState(null, "", location.pathname + (s ? "?" + s : ""));
}
const paintChips = () => $$(".bar .chip").forEach((c) => c.setAttribute("aria-pressed", String(FILTERS[c.dataset.k] === c.dataset.v)));
$$(".bar .chip").forEach((c) => c.addEventListener("click", () => {
  FILTERS[c.dataset.k] = c.dataset.v;
  writeUrl();
  paintChips();
  load();
}));

// ---------------------------------------------------------------- list
function render() {
  $("#mk-count").textContent = `${rows.length} market${rows.length === 1 ? "" : "s"}`;
  $("#mk-sum").textContent = `${usdg(rows.reduce((s, m) => s + poolOf(m), 0n), 0)} test USDG in these pools`;
  $("#mk-body").innerHTML = rows.map((m) => marketRow(m, feeds, { left })).join("") || `<p class="note">No market matches these filters. Clear one, or <a href="/create">open your own</a>.</p>`;
}
async function load() {
  const q = new URLSearchParams(), want = JSON.stringify(FILTERS);
  if (FILTERS.asset) q.set("asset", FILTERS.asset);
  if (FILTERS.kind) q.set("kind", FILTERS.kind);
  if (FILTERS.state && FILTERS.state !== "all") q.set("state", FILTERS.state);
  try {
    const got = await api("/markets?" + q);
    if (want !== JSON.stringify(FILTERS)) return; // a newer filter won
    const over = (m) => m.phase === "settled" || m.phase === "void";
    rows = [...curated(got.filter((m) => !over(m))), ...got.filter(over).sort((a, b) => b.settleTime - a.settleTime)];
    render();
  } catch (e) {
    $("#mk-count").textContent = "Not loaded";
    $("#mk-body").innerHTML = `<p class="note">The API did not answer: ${esc(e.message)}. <button class="btn ghost" type="button" id="mk-retry">Try again</button></p>`;
    $("#mk-retry").onclick = load;
  }
}
(async () => {
  readUrl();
  paintChips();
  await syncClock().catch(() => {});
  feeds = Object.fromEntries((await api("/feeds").catch(() => [])).map((f) => [f.symbol, f]));
  await load();
  startTicker();
  let t;
  const again = () => { clearTimeout(t); t = setTimeout(load, 400); };
  events({ stake: again, settle: again, void: again, market: again });
})();
