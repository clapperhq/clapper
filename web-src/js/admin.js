// The operator panel. Every write carries the CSRF token of the session. Chain actions ask for confirmation first.
import { $, $$, esc, fmtNum, short, toast, until, usdg, utc } from "./lib/site.js";
import { ticker } from "./lib/ui.js";
import { upBar } from "./uptime.js";

let csrf = "", rows = [], all = false, show = "open", saved = null, board = null, started = false;
const leave = () => location.replace("/admin/login");
async function call(path, body) {
  const r = await fetch("/api/admin/" + path, body === undefined ? {} : { method: "POST", headers: { "content-type": "application/json", "x-csrf-token": csrf }, body: JSON.stringify(body) });
  const j = await r.json();
  if (r.status === 401) { leave(); throw new Error("signed out"); }
  if (!j.ok) throw new Error(j.error);
  return j.data;
}
const now = () => Math.floor(Date.now() / 1000);
const ago = (t) => { const s = now() - t; return s < 90 ? `${Math.max(0, s)} s ago` : s < 5400 ? `${Math.round(s / 60)} min ago` : `${(s / 3600).toFixed(1)} h ago`; };
const kv = (id, list) => { $(id).innerHTML = list.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join(""); };
const n = (v) => Number(v).toLocaleString("en-US");
const txLink = (h) => `<a href="/api/v1/tx/${esc(h)}" target="_blank" rel="noopener">${short(h)}</a>`;
const msg = (id, t, bad) => { $(id).textContent = t; $(id).classList.toggle("bad", !!bad); };
async function busy(btn, fn) {
  btn.disabled = true;
  try { await fn(); } catch (e) { toast(e.message, true); } finally { btn.disabled = false; }
}

// ---------------------------------------------------------------- live panels
async function load() {
  const [o, m] = await Promise.all([call("overview"), call("markets")]);
  rows = m;
  const num = o.numbers, k = o.keeper, p = o.rpc.probe;
  $("#ad-label").textContent = `${o.label}. Nothing on this page can move staked USDG.`;
  $("#b-rpc").textContent = o.rpc.active; $("#b-blk").textContent = n(o.fork.block); $("#b-keep").textContent = k.lastRun ? ago(k.lastRun) : "not yet";
  $("#b-keep").classList.toggle("bad", !k.lastRun || now() - k.lastRun > 300);
  $("#n-open").textContent = num.openMarkets.text; $("#n-pool").textContent = num.stakedLive.text; $("#n-res").textContent = num.reserve.text;
  $("#n-open-s").textContent = k.nextLock ? `next lock in ${until(k.nextLock.time)}` : "no lock ahead";
  $("#n-res-s").textContent = o.reserve.token ? "buy and burn is on" : "USDG, buy and burn off until setToken";
  const d = o.uptime.day;
  $("#n-up").textContent = d.uptime == null ? "new" : (d.uptime * 100).toFixed(1) + "%"; $("#n-up-s").textContent = `${d.ok} of ${d.expected} minutes`;
  upBar($("#n-bar"), o.uptime);
  kv("#k-kv", [["last run", k.lastRun ? `${utc(k.lastRun)}, ${ago(k.lastRun)}` : "not yet"], ["next lock", k.nextLock ? `${utc(k.nextLock.time)}, ${k.nextLock.markets} market${k.nextLock.markets === 1 ? "" : "s"}` : "none"], ["runs every", `${k.everySec} s`], ["since start", `${k.created} created, ${k.settled} settled, ${k.voided} voided`], ["last error", k.lastError ? `<span class="bad">${esc(k.lastError)}</span>` : "none"], ["account", esc(k.address)]]);
  $("#k-log").innerHTML = k.lastActions.map((a) => `<li><span class="soft">${utc(a.t)}</span> ${esc(a.msg)}</li>`).join("") || `<li class="soft">Nothing was due yet.</li>`;
  kv("#r-kv", [["balance", usdg(o.reserve.usdg) + " USDG"], ["fees taken", usdg(o.reserve.fees) + " USDG"], ["spent on burns", usdg(o.reserve.usdgBurned) + " USDG"], ["token", o.reserve.token ? esc(o.reserve.token) : "not set"], ["contract", esc(o.reserve.address)]]);
  $("#r-burns").innerHTML = o.reserve.burns.map((b) => `<div class="lrow"><span></span><span><b>${usdg(b.usdgIn)} USDG burned</b><br><span class="soft">block ${n(b.block)}</span></span><span class="mono">${txLink(b.tx)}</span></div>`).join("") || `<p class="note">No burn yet. Buy and burn starts after the deployer calls setToken with the launched $CLAPPER, then anyone can run it. Each one is listed here with its transaction.</p>`;
  $("#p-rows").innerHTML = ["official", "mirror"].map((x) => { const q = p?.[x]; return `<tr><td>${x}${o.rpc.active === x ? ", in use" : ""}</td>${q?.block ? `<td class="num r">${n(q.block)}</td><td class="num r">${q.lag ?? 0}</td><td class="num r">${q.ageSec != null ? q.ageSec + " s" : "not read"}</td><td class="num r">${q.ms} ms</td>` : `<td colspan="4" class="bad">${esc(q?.error || "not probed yet")}</td>`}</tr>`; }).join("");
  kv("#p-kv", [["fork block", n(o.fork.block)], ["indexed to", n(o.fork.indexed)], ["block lag", n(Math.max(0, o.fork.block - o.fork.indexed))], ["forked at", n(o.fork.forkBlock || 0)], ["mainnet block", n(o.rpc.mainnetBlock)], ["probed", o.rpc.probedAt ? ago(o.rpc.probedAt) : "not yet"]]);
  $("#e-log").innerHTML = o.errors.map((e) => `<li><span class="soft">${utc(e.last)} ${esc(e.source)}${e.n > 1 ? `, ${e.n} times` : ""}</span><br>${esc(e.msg)}</li>`).join("") || `<li class="soft">No errors recorded.</li>`;
  $("#e-audit").innerHTML = o.audit.map((a) => `<li><span class="soft">${utc(a.t)}</span> ${esc(a.action)} ${esc(a.detail || "")}</li>`).join("") || `<li class="soft">Nothing done yet.</li>`;
  const a = o.assistant;
  kv("#as-kv", a ? [["state", a.on ? "on" : "off, no ANTHROPIC_API_KEY"], ["model", esc(a.model)], ["questions today", `${n(a.questions)} of ${n(a.limits.global)}`], ["visitors today", n(a.visitors)], ["tokens today", `${n(a.tokens)} of ${n(a.limits.tokens)}`], ["per visitor", `${a.limits.visitor} a day`]] : [["state", "not available"]]);
  table();
  if (!started) { started = true; feeds(o.feeds); fill(o.settings); fillBoard(o.board); }
}

// ---------------------------------------------------------------- markets
const PICK = { open: (m) => ["open", "locked", "due"].includes(m.phase), voidable: (m) => m.void.can, featured: (m) => m.featured, ended: (m) => ["settled", "void"].includes(m.phase) };
const EMPTY = { open: "No market is open. Run the keeper, or open one below.", voidable: "Nothing can be voided now. A market shows up here at lock if one side is empty.", featured: "No featured market. Switch Feature on in the Open list.", ended: "Nothing has ended yet." };
function table() {
  const list = rows.filter(PICK[show]), cut = all ? list : list.slice(0, 12), t16 = (t) => utc(t).slice(5, 16);
  $("#m-rows").innerHTML = cut.map((m) => {
    const y = Number(m.yesPool), pool = y + Number(m.noPool);
    return `<tr><td><a class="pf-m" href="/market/${m.id}" target="_blank" rel="noopener">${ticker(m.symbol, 28)}<span><b>${esc(m.title)}</b><span class="soft mono">#${m.id}, ${m.stakes} stake${m.stakes === 1 ? "" : "s"}</span></span></a></td><td>${esc(m.phase)}</td><td class="num r">${usdg(pool)}</td><td><div class="pb thin${pool ? "" : " empty"}"><i style="width:${pool ? (y / pool) * 100 : 0}%"></i></div></td><td class="num">${t16(m.lockTime)}<br>${t16(m.settleTime)}</td><td><button class="chip" type="button" data-feat="${m.id}" aria-pressed="${m.featured}" aria-label="Feature market ${m.id}">${m.featured ? "Featured" : "Feature"}</button></td><td><button class="chip" type="button" data-void="${m.id}"${m.void.can ? "" : ` disabled title="${esc(m.void.why)}"`}>${m.void.can ? "Void and refund" : /not before/.test(m.void.why) ? "From lock" : /both sides/.test(m.void.why) ? "Both sides staked" : esc(m.void.why)}</button></td></tr>`;
  }).join("") + (list.length > 12 ? `<tr><td colspan="7"><button class="chip" type="button" data-all>${all ? "Show the first 12" : `Show all ${list.length}`}</button></td></tr>` : "") || `<tr><td colspan="7" class="soft">${EMPTY[show]}</td></tr>`;
}
$$("[data-f]").forEach((b) => b.addEventListener("click", () => { show = b.dataset.f; all = false; $$("[data-f]").forEach((x) => x.setAttribute("aria-pressed", String(x === b))); table(); }));
$("#m-rows").addEventListener("click", (e) => {
  if (e.target.closest("[data-all]")) { all = !all; return table(); }
  const f = e.target.closest("[data-feat]"), v = e.target.closest("[data-void]:not([disabled])");
  if (f) busy(f, async () => { const r = await call(`markets/${f.dataset.feat}/feature`, { on: f.getAttribute("aria-pressed") !== "true" }); toast(r.featured ? `Market #${r.id} is featured` : `Market #${r.id} is not featured`); await load(); });
  if (v && confirm(`Void market #${v.dataset.void}? Every stake on it is refunded. This is a contract call and cannot be undone.`)) busy(v, async () => { const r = await call(`markets/${v.dataset.void}/void`, {}); toast(`Market #${r.id} is void, ${short(r.tx)}`); await load(); });
});
$("#k-run").addEventListener("click", (e) => busy(e.currentTarget, async () => { toast("The keeper is running"); const k = await call("keeper/run", {}); toast(k.lastError ? "Ran with an error: " + k.lastError : "Keeper ran"); await load(); }));
$("#p-go").addEventListener("click", (e) => busy(e.currentTarget, async () => { await call("rpc/probe", {}); await load(); toast("Probed both endpoints"); }));
$("#ad-out").addEventListener("click", (e) => busy(e.currentTarget, async () => { await call("logout", {}); leave(); }));

// ---------------------------------------------------------------- open a market
const local = (t) => new Date(t * 1000).toISOString().slice(0, 16), toT = (v) => (v ? Math.floor(Date.parse(v + "Z") / 1000) : null);
function feeds(list) {
  $("#c-sym").innerHTML = list.map((s) => `<option>${esc(s)}</option>`).join("");
  const t = Math.ceil(Date.now() / 36e5) * 3600;
  $("#c-lock").value = local(t + 86400 - 3600); $("#c-settle").value = local(t + 86400);
}
const kinds = () => $$("[data-k]").forEach((x) => (x.hidden = x.dataset.k !== $("#c-kind").value));
$("#c-kind").addEventListener("change", kinds);
$("#c-form").addEventListener("submit", (e) => {
  e.preventDefault();
  busy($("#c-go"), async () => {
    msg("#c-msg", "Sending");
    try {
      const r = await call("markets", { symbol: $("#c-sym").value, kind: $("#c-kind").value, strike: $("#c-strike").value, low: $("#c-low").value, high: $("#c-high").value, movePct: $("#c-move").value, lockTime: toT($("#c-lock").value), settleTime: toT($("#c-settle").value) });
      msg("#c-msg", `Market #${r.id} is open, transaction ${short(r.tx)}.`);
      await load();
    } catch (err) { msg("#c-msg", err.message, true); }
  });
});

// ---------------------------------------------------------------- settings
const F = { ca: "#s-ca", xHandle: "#s-x", telegram: "#s-tg", ponsUrl: "#s-pons", chartUrl: "#s-chart", repoUrl: "#s-repo", siteUrl: "#s-url", securityContact: "#s-sec", bannerText: "#s-text", auditUrl: "#s-audit", honestyNote: "#s-note" };
const read = () => ({ ...Object.fromEntries(Object.entries(F).map(([k, id]) => [k, $(id).value.trim()])), launchAt: toT($("#s-launch").value), bannerOn: $("#s-on").checked, honestyOn: $("#s-hon").checked });
function fill(s) {
  saved = s;
  for (const [k, id] of Object.entries(F)) $(id).value = s[k] || "";
  $("#s-launch").value = s.launchAt ? local(s.launchAt) : "";
  $("#s-on").checked = s.bannerOn; $("#s-hon").checked = s.honestyOn;
  $("#s-at").textContent = s.updatedAt ? `Saved ${utc(s.updatedAt)}` : "Defaults";
  preview();
}
const changed = () => { const v = read(); return Object.fromEntries(Object.entries(v).filter(([k, x]) => (x ?? null) !== (saved[k] ?? null))); };
function preview() {
  const v = read(), link = (u, t) => (u ? `<span class="lb-btn">${t}</span>` : "");
  $("#s-on-t").textContent = v.bannerOn ? "On" : "Off"; $("#s-hon-t").textContent = v.honestyOn ? "On" : "Off";
  $("#s-prev").innerHTML = (v.bannerOn && v.bannerText ? `<div class="notice"><div class="wrap">${esc(v.bannerText)}</div></div>` : `<p>Banner is off.</p>`)
    + `<div class="launchbar"><div class="wrap"><span><b>$CLAPPER</b> ${v.ca ? `<code class="ca">${esc(v.ca)}</code>` : `<span class="pill">Coming soon</span>`}</span>${v.ca ? link(v.ca, "Copy") + link(v.ca, "Explorer") + link(v.ponsUrl, "Buy on Pons") + link(v.chartUrl, "Chart") : ""}${!v.ca && v.launchAt > now() ? `<span>Launch ${utc(v.launchAt)}</span>` : ""}</div></div>`
    + (v.honestyOn ? `<p class="mono">${["Running on a mainnet fork until launch", v.auditUrl ? "audit report" : "not audited", "source", v.honestyNote].filter(Boolean).map(esc).join(" &middot; ")}</p>` : "")
    + `<p>${v.xHandle ? "X @" + esc(v.xHandle.replace(/^@/, "")) : "X: soon"}. ${v.telegram ? "Telegram. " : ""}${v.repoUrl ? "Repository." : "GitHub: soon."}</p>`;
  const c = Object.keys(changed()).length;
  msg("#s-msg", c ? `${c} unsaved change${c === 1 ? "" : "s"}.` : "Nothing changed.");
}
$("#s-form").addEventListener("input", () => saved && preview());
$("#s-undo").addEventListener("click", () => saved && fill(saved));
$("#s-form").addEventListener("submit", (e) => {
  e.preventDefault();
  busy($("#s-go"), async () => {
    try { fill(await call("settings", changed())); msg("#s-msg", "Saved. Open pages follow within 15 seconds."); } catch (err) { msg("#s-msg", err.message, true); }
  });
});

// ---------------------------------------------------------------- status cards
const CARDS = ["built", "notBuilt", "notDone"];
const line = (x) => (x.href ? `${x.t} | ${x.href}` : x.t);
const parse = (s) => s.split("\n").map((l) => l.trim()).filter(Boolean).map((l) => { const i = l.lastIndexOf(" | "); return i < 0 ? { t: l, href: "" } : { t: l.slice(0, i).trim(), href: l.slice(i + 3).trim() }; });
function fillBoard(b) { board = b; CARDS.forEach((k) => ($("#b-" + k).value = b[k].map(line).join("\n"))); }
$("#b-form").addEventListener("input", () => msg("#b-msg", "Unsaved changes."));
$("#b-form").addEventListener("submit", (e) => {
  e.preventDefault();
  busy($("#b-go"), async () => {
    try { fillBoard(await call("board", Object.fromEntries(CARDS.map((k) => [k, parse($("#b-" + k).value)])))); msg("#b-msg", "Saved. Live on the next page view."); } catch (err) { msg("#b-msg", err.message, true); }
  });
});
addEventListener("beforeunload", (e) => { if (saved && (Object.keys(changed()).length || $("#b-msg").textContent === "Unsaved changes.")) e.preventDefault(); });

// ---------------------------------------------------------------- rail, clock, boot
const spy = new IntersectionObserver((es) => es.forEach((e) => e.isIntersecting && $$(".ad-rail a").forEach((a) => a.classList.toggle("on", a.hash === "#" + e.target.id))), { rootMargin: "-30% 0px -65% 0px" });
$$(".ad-sec").forEach((s) => spy.observe(s));
const clock = () => ($("#b-utc").textContent = new Date().toISOString().slice(11, 19));
clock(); setInterval(clock, 1000);
kinds();
(async () => {
  const s = await fetch("/api/admin/session").then((r) => r.json());
  if (!s.data.authed) return leave();
  csrf = s.data.csrf;
  const go = () => load().catch((e) => { $("#ad-label").textContent = "The admin API did not answer: " + e.message; });
  await go();
  setInterval(() => document.hidden || go(), 15_000);
})();
