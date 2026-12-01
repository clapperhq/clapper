// Shared chrome for every page: launch bar, nav, toast, reveal-on-scroll, API + format helpers.
export const $ = (s, el = document) => el.querySelector(s);
export const $$ = (s, el = document) => [...el.querySelectorAll(s)];
export const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;

export async function api(path, opts) {
  const r = await fetch("/api/v1" + path, opts);
  const j = await r.json();
  if (!j.ok) throw new Error(j.error || "request failed");
  return j.data;
}

export const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

/** USDG base units (6 dec, string|bigint) -> "1,234.56" */
export function usdg(v, dp = 2) {
  const n = Number(BigInt(v ?? 0)) / 1e6;
  return n.toLocaleString("en-US", { minimumFractionDigits: dp, maximumFractionDigits: dp });
}
export function price(v, dec = 8) {
  const n = Number(BigInt(v)) / 10 ** dec;
  return fmtNum(n);
}
export function fmtNum(n) {
  return n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: n >= 1 ? 2 : 4 });
}
export const pct = (p) => (p == null ? "no stakes yet" : (p * 100).toFixed(1) + "%");
export const utc = (s) => new Date(s * 1000).toISOString().replace("T", " ").slice(0, 16) + " UTC";
export const short = (a) => (a ? a.slice(0, 6) + "…" + a.slice(-4) : "");
export function until(s) {
  let d = Math.max(0, Math.floor(s - Date.now() / 1000));
  const h = Math.floor(d / 3600), m = Math.floor((d % 3600) / 60), sec = d % 60;
  if (h >= 48) return Math.floor(h / 24) + "d " + (h % 24) + "h";
  return (h ? h + "h " : "") + String(m).padStart(2, "0") + "m " + String(sec).padStart(2, "0") + "s";
}
export const EXPLORER = "https://robinhoodchain.blockscout.com";

let toastT;
export function toast(msg, err = false) {
  const t = $("#toast");
  if (!t) return;
  t.textContent = msg;
  t.classList.toggle("err", err);
  t.classList.add("show");
  clearTimeout(toastT);
  toastT = setTimeout(() => t.classList.remove("show"), 4200);
}

function launchBar() {
  // the bar itself is filled by the server from the site settings
  document.addEventListener("click", (e) => { const b = e.target.closest?.("[data-copy]"); if (b) navigator.clipboard.writeText(b.dataset.copy).then(() => toast("Copied"), () => toast("Could not copy", true)); });
}

function nav() {
  const here = location.pathname.replace(/\/$/, "") || "/";
  $$("#nav a").forEach((a) => { const h = a.getAttribute("href"); if (h === here || (here.startsWith("/market/") && h === "/markets") || (here.startsWith("/docs/") && h === "/docs")) a.setAttribute("aria-current", "page"); });
  const t = $("#navtoggle");
  t?.addEventListener("click", () => {
    const open = $("#nav").classList.toggle("open");
    t.setAttribute("aria-expanded", String(open));
  });
}

const GO = { o: "/overview", m: "/markets", c: "/create", p: "/portfolio", a: "/activity", s: "/status", d: "/docs" };
/** Ctrl K opens search, / focuses it too, G then a letter jumps to a page. Ignored while typing. */
function keys() {
  const search = () => import("./palette.js").then((p) => p.open());
  $("#kopen")?.addEventListener("click", search);
  let g = 0;
  addEventListener("keydown", (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") { e.preventDefault(); return search(); }
    if (e.ctrlKey || e.metaKey || e.altKey || e.target.closest?.("input,select,textarea,dialog")) return;
    if (e.key === "/") { e.preventDefault(); return search(); }
    if (e.key === "g") { g = Date.now(); return; }
    if (Date.now() - g < 1200 && GO[e.key]) location.href = GO[e.key];
  });
}

/** The contour layer drifts a little with scroll and pointer. One transform per frame at most. */
function backdrop() {
  const el = $(".bg .g1");
  if (!el || reduced || !matchMedia("(pointer: fine)").matches) return;
  let x = 0, y = 0, q = false;
  const go = () => { if (q) return; q = true; requestAnimationFrame(() => { q = false; el.style.transform = `translate3d(${(x * -14).toFixed(1)}px,${(y * -10 - Math.min(40, scrollY * 0.008)).toFixed(1)}px,0)`; }); };
  addEventListener("pointermove", (e) => { x = e.clientX / innerWidth - 0.5; y = e.clientY / innerHeight - 0.5; go(); }, { passive: true });
  addEventListener("scroll", go, { passive: true });
}

/** Tooltips for terms: shown on hover, focus and tap, one bubble for the page. */
function tips() {
  let b = null;
  const show = (el) => {
    b ||= document.body.appendChild(Object.assign(document.createElement("div"), { className: "tipbox" }));
    b.textContent = el.dataset.tip;
    b.hidden = false;
    const r = el.getBoundingClientRect(), w = b.offsetWidth, h = b.offsetHeight;
    b.style.left = Math.max(12, Math.min(innerWidth - w - 12, r.left)) + "px";
    b.style.top = (r.bottom + h + 10 > innerHeight ? r.top - h - 8 : r.bottom + 8) + "px";
  };
  for (const t of ["pointerover", "focusin", "click"]) document.addEventListener(t, (e) => { const el = e.target.closest?.("[data-tip]"); if (el) show(el); else if (b && t !== "focusin") b.hidden = true; });
  document.addEventListener("focusout", () => { if (b) b.hidden = true; });
  addEventListener("scroll", () => { if (b) b.hidden = true; }, { passive: true });
}

/** data-num="key" shows a number, data-src="key" links to where it comes from, with the source and block as tooltip. */
export async function sources() {
  if (!$("[data-num],[data-src]")) return;
  const s = await api("/sources");
  $$("[data-num]").forEach((e) => { const v = s[e.dataset.num]; if (v && e.textContent !== v.text) e.textContent = v.text; });
  $$("[data-src]").forEach((e) => { const v = s[e.dataset.src]; if (!v) return; e.href = v.url; e.dataset.tip = v.source; e.setAttribute("aria-label", "Source: " + v.source); });
}

/** Every 15 s: did the admin change the CA, a link or the banner? Then refill those parts without a reload. */
function liveSite() {
  const meta = $('meta[name="site-rev"]');
  if (!meta || !$("[data-site]")) return;
  const poll = async () => {
    if (document.hidden) return;
    const s = await fetch("/site.json", { cache: "no-store" }).then((r) => r.json());
    if (!s.rev || s.rev === meta.content) return;
    (await import("./live-site.js")).apply(s);
    meta.content = s.rev;
  };
  const go = () => poll().catch(() => {});
  setInterval(go, 15_000);
  document.addEventListener("visibilitychange", go);
}

/** App pages show the fork block in the rail. */
function block() {
  const el = $("#rail-block");
  if (!el) return;
  const go = () => document.hidden || fetch("/rpc", { method: "POST", headers: { "content-type": "application/json" }, body: '{"jsonrpc":"2.0","id":1,"method":"eth_blockNumber","params":[]}' }).then((r) => r.json()).then((j) => { el.textContent = "block " + Number(j.result).toLocaleString("en-US"); }).catch(() => { el.textContent = "fork not answering"; });
  setTimeout(go, 600);
  setInterval(go, 15_000);
}

export function reveal(root = document) {
  const els = $$(".rise", root);
  if (reduced || !("IntersectionObserver" in window)) { els.forEach((e) => e.classList.add("in")); return; }
  const io = new IntersectionObserver((es) => es.forEach((e) => { if (e.isIntersecting) { e.target.classList.add("in"); io.unobserve(e.target); } }), { rootMargin: "0px 0px -8% 0px" });
  els.forEach((e) => io.observe(e));
}

export function boot() {
  if (!reduced) document.documentElement.classList.add("js");
  launchBar();
  nav();
  keys();
  backdrop();
  tips();
  block();
  liveSite();
  reveal();
  setTimeout(() => sources().catch(() => {}), 900);
  setInterval(() => document.hidden || sources().catch(() => {}), 30_000);
  import("./wallet.js").then((w) => w.initConnect());
  const help = () => setTimeout(() => ("requestIdleCallback" in window ? requestIdleCallback(() => import("../assistant.js"), { timeout: 4000 }) : import("../assistant.js")), 1500);
  if (document.readyState === "complete") help(); else addEventListener("load", help);
}

/** Server-sent events with auto-reconnect. handlers: { stake, settle, void, claim, market } */
export function events(handlers) {
  if (!("EventSource" in window)) return;
  const es = new EventSource("/api/v1/events");
  for (const [k, fn] of Object.entries(handlers)) es.addEventListener(k, (e) => fn(JSON.parse(e.data)));
  return es;
}
