// Ctrl K: search markets and pages. Loaded the first time it is opened.
import { $, api, esc } from "./site.js";
import { curated, oddsPair, plainQ, ticker } from "./ui.js";

const PAGES = [["Overview", "/overview", "G O"], ["Markets", "/markets", "G M"], ["Create a market", "/create", "G C"], ["Portfolio", "/portfolio", "G P"], ["Activity", "/activity", "G A"], ["Status", "/status", "G S"], ["Docs and API", "/docs", "G D"], ["CLI and SDK", "/docs/cli", ""], ["Rules", "/rules", ""]];
let box, list = [], at = 0, rows = [];

function build() {
  box = document.createElement("dialog");
  box.className = "kdlg";
  box.setAttribute("aria-label", "Search markets and pages");
  box.innerHTML = `<input id="kq" type="text" placeholder="NVDA, BTC, Portfolio" autocomplete="off" aria-label="Search" role="combobox" aria-expanded="true" aria-controls="kl"><div id="kl" role="listbox" aria-label="Results"></div><p class="mono soft"><kbd>Up</kbd> <kbd>Down</kbd> to move, <kbd>Enter</kbd> to open, <kbd>Esc</kbd> to close</p>`;
  document.body.append(box);
  $("#kq", box).addEventListener("input", paint);
  box.addEventListener("click", (e) => { if (e.target === box) box.close(); });
  box.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); at = (at + (e.key === "ArrowDown" ? 1 : rows.length - 1)) % Math.max(1, rows.length); mark(); }
    if (e.key === "Enter" && rows[at]) { e.preventDefault(); location.href = rows[at].href; }
  });
}
function mark() {
  [...$("#kl", box).querySelectorAll("a")].forEach((a, i) => { a.setAttribute("aria-selected", String(i === at)); if (i === at) a.scrollIntoView({ block: "nearest" }); });
}
function paint() {
  const q = $("#kq", box).value.trim().toLowerCase();
  const ms = curated(list.filter((m) => !["settled", "void"].includes(m.phase) || q)).filter((m) => !q || (m.feed.symbol + " " + plainQ(m) + " #" + m.id).toLowerCase().includes(q)).slice(0, 7);
  const ps = PAGES.filter(([n]) => !q || n.toLowerCase().includes(q));
  rows = [...ms.map((m) => ({ href: `/market/${m.id}`, html: `${ticker(m.feed.symbol, 24)}<span>${esc(plainQ(m))}</span><span class="num pair">${oddsPair(m)}</span>` })), ...ps.map(([n, href, key]) => ({ href, html: `<i class="tk"></i><span>${n}</span><kbd>${key}</kbd>` }))];
  at = 0;
  $("#kl", box).innerHTML = rows.map((r) => `<a role="option" href="${r.href}">${r.html}</a>`).join("") || `<p class="empty">Nothing matches. Try a ticker.</p>`;
  mark();
}
export async function open() {
  if (!box) build();
  if (box.open) return;
  box.showModal();
  $("#kq", box).value = "";
  paint();
  list = await api("/markets").catch(() => list);
  paint();
}
