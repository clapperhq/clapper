import { $, $$, api, boot, esc, events, short, utc } from "./lib/site.js";
import { ticker } from "./lib/ui.js";
import { syncClock, forkNow } from "./market-common.js";
import { ago, describe } from "./activity-common.js";

boot();
let kind = new URLSearchParams(location.search).get("event") || "";
const paint = () => $$(".bar .chip").forEach((c) => c.setAttribute("aria-pressed", String(c.dataset.v === kind)));
async function load() {
  const want = kind;
  try {
    const list = await api(`/activity?limit=60&event=${kind}`);
    if (want !== kind) return;
    const now = forkNow();
    $("#a-count").textContent = `${list.length} event${list.length === 1 ? "" : "s"}`;
    $("#a-list").innerHTML = list.map((a) => {
      const d = describe(a);
      return `<a class="act" href="/market/${a.args.id}"><span class="tag${a.event === "Settled" ? " live" : ""}">${esc(d.type)}</span>${ticker(a.market?.feed.symbol || "?", 28)}<span>${d.html}<br><span class="soft">${esc(a.market?.title || "")}</span></span><span class="e mono"><span title="${utc(a.time)}">${ago(Math.max(0, now - a.time))}</span></span><span class="e mono soft" title="${esc(a.tx)}">${d.who ? "by " + d.who : "tx " + short(a.tx)}</span></a>`;
    }).join("") || `<p class="note">No event of this kind on the fork yet.</p>`;
  } catch (e) { $("#a-count").textContent = "The API did not answer: " + e.message; }
}
$$(".bar .chip").forEach((c) => c.addEventListener("click", () => {
  kind = c.dataset.v;
  history.replaceState(null, "", location.pathname + (kind ? "?event=" + kind : ""));
  paint();
  load();
}));
(async () => {
  paint();
  await syncClock().catch(() => {});
  await load();
  let t;
  const again = () => { clearTimeout(t); t = setTimeout(load, 400); };
  events({ stake: again, settle: again, void: again, claim: again, market: again });
})();
