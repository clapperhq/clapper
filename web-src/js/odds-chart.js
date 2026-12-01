// Odds history: the YES share after each real stake, as a step line. One series, so the end label names it.
import { esc, utc } from "./lib/site.js";

const H = 220, P = { l: 44, r: 16, t: 24, b: 28 };
export function oddsChart(el, m) {
  const h = m.history;
  if (!h.length) { el.innerHTML = `<p class="empty">The line starts with the first stake.</p>`; return; }
  const W = Math.max(320, Math.min(760, el.clientWidth || 720)); // drawn at real size so labels stay readable on phones
  const share = (x) => { const y = BigInt(x.yesPool); return Number((y * 10000n) / (y + BigInt(x.noPool))) / 100; };
  const X = (i) => P.l + ((i + 0.5) / (h.length + 0.5)) * (W - P.l - P.r), Y = (v) => P.t + (1 - v / 100) * (H - P.t - P.b);
  let d = "";
  h.forEach((s, i) => { d += i ? `H${X(i).toFixed(1)}V${Y(share(s)).toFixed(1)}` : `M${X(i).toFixed(1)} ${Y(share(s)).toFixed(1)}`; });
  d += `H${W - P.r}`;
  const last = share(h.at(-1));
  const grid = [0, 50, 100].map((v) => `<line x1="${P.l}" x2="${W - P.r}" y1="${Y(v)}" y2="${Y(v)}" class="g"/><text x="${P.l - 8}" y="${Y(v) + 4}" text-anchor="end">${v}%</text>`).join("");
  const dots = h.map((s, i) => `<circle cx="${X(i).toFixed(1)}" cy="${Y(share(s)).toFixed(1)}" r="4"/>`).join("");
  el.innerHTML = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(`YES share over ${h.length} stakes, now ${last.toFixed(1)} percent`)}">${grid}
    <line class="x" opacity="0" y1="${P.t}" y2="${H - P.b}" x1="-9" x2="-9"/><path d="${d}"/>${dots}<text x="${W - P.r}" y="${(Y(last) - 8).toFixed(1)}" text-anchor="end" class="end">YES ${last.toFixed(1)}%</text>
    <text x="${P.l}" y="${H - 6}">first stake ${utc(h[0].t).slice(5, 16)}</text><text x="${W - P.r}" y="${H - 6}" text-anchor="end">latest ${utc(h.at(-1).t).slice(5, 16)} UTC</text></svg><p class="mono soft chart-tip">Point at the line to read a stake.</p>`;
  const svg = el.querySelector("svg"), tip = el.querySelector(".chart-tip"), x = el.querySelector(".x");
  svg.addEventListener("pointermove", (e) => {
    const r = svg.getBoundingClientRect(), px = ((e.clientX - r.left) / r.width) * W;
    const i = Math.max(0, Math.min(h.length - 1, Math.round(((px - P.l) / (W - P.l - P.r)) * (h.length + 0.5) - 0.5))), s = h[i];
    x.setAttribute("x1", X(i)); x.setAttribute("x2", X(i)); x.setAttribute("opacity", 1);
    tip.textContent = `${utc(s.t)}: ${s.yes ? "YES" : "NO"} +${(Number(s.amount) / 1e6).toLocaleString("en-US")} USDG, YES at ${share(s).toFixed(1)}%`;
  });
}
