// Generative emblem for a market: a solid cut into slices, the orb's family. The market id seeds the slice count, the
// stagger and the angle; the asset class sets the silhouette; the live pool sets how many slices are YES (verdigris) and
// how many are NO (bronze). Same input, same drawing. String output only: SVG and ASCII.

const RAMP = { yes: ["#12382D", "#5FC4A1", "#D5F3E7", "#2A7F65"], no: ["#2E1F12", "#C38E58", "#F2D9BB", "#6E4A28"], empty: ["#171B1A", "#555E5A", "#AEB6B1", "#262C2A"] };
const SILHOUETTE = {
  stock: (u) => Math.sqrt(Math.max(0, 1 - u * u)), // disc
  crypto: (u) => Math.max(0.04, Math.min(0.94, (1 - Math.abs(u)) * 1.6 + 0.1)), // faceted
  etf: (u) => Math.max(0.05, 1 - Math.pow(Math.abs(u), 3.2)), // barrel
  commodity: (u) => Math.max(0.05, 1 - Math.abs(u) * 0.92), // diamond
};
const COMMODITY = new Set(["GLD", "SLV", "USO"]);

function rng(seed) {
  let a = (Math.imul(Number(seed) + 1, 2654435761) + 0x9e3779b9) >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Geometry shared by every renderer. `m` is a market from the API (id, feed, yesPool, noPool). */
export function emblemGeometry(m) {
  const r = rng(m.id ?? 0);
  const y = BigInt(m.yesPool ?? 0), n = BigInt(m.noPool ?? 0), total = y + n;
  const share = total === 0n ? null : Number((y * 10000n) / total) / 10000;
  const cls = COMMODITY.has(m.feed?.symbol) ? "commodity" : m.feed?.asset || "stock";
  const count = 8 + Math.floor(r() * 6), amp = 0.03 + r() * 0.16, freq = 0.5 + r() * 1.7, phase = r() * 6.283, alt = r() < 0.4;
  const angle = [-30, -15, 0, 15, 30, 45][Math.floor(r() * 6)];
  const gap = 0.22 + r() * 0.2, w = 2 / count, sil = SILHOUETTE[cls] || SILHOUETTE.stock;
  const slices = Array.from({ length: count }, (_, i) => {
    const u = -1 + w * (i + 0.5);
    return { u, w: w * (1 - gap), hL: sil(u - w * 0.32), hR: sil(u + w * 0.32), dy: amp * (alt ? (i % 2 ? 1 : -1) : Math.sin(phase + i * freq)) };
  });
  return { cls, share, angle, slices, split: share == null ? null : share * count }; // the slice at `split` is cut at the exact share
}

/** SVG string. */
export function emblemSvg(m, { size = 240, title = "" } = {}) {
  const g = emblemGeometry(m), R = 92, id = "e" + (m.id ?? 0);
  const f = (v) => v.toFixed(1);
  const grad = (k) => { const c = RAMP[k]; return `<linearGradient id="${id}${k}"><stop stop-color="${c[0]}"/><stop offset=".34" stop-color="${c[1]}"/><stop offset=".46" stop-color="${c[2]}"/><stop offset=".6" stop-color="${c[1]}"/><stop offset="1" stop-color="${c[3]}"/></linearGradient>`; };
  let body = "";
  g.slices.forEach((s, i) => {
    const x0 = (s.u - s.w / 2) * R, wd = s.w * R, y = s.dy * R, h = (t) => (s.hL + (s.hR - s.hL) * t) * R;
    const part = (k, a, b) => { body += `<path fill="url(#${id}${k})" d="M${f(x0 + wd * a)} ${f(y - h(a))}L${f(x0 + wd * b)} ${f(y - h(b))}V${f(y + h(b))}L${f(x0 + wd * a)} ${f(y + h(a))}Z"/>`; };
    if (g.split == null) return part("empty", 0, 1);
    const t = Math.max(0, Math.min(1, g.split - i));
    if (t > 0) part("yes", 0, t);
    if (t < 1) part("no", t, 1);
  });
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-120 -120 240 240" width="${size}" height="${size}"${title ? ` role="img" aria-label="${title}"` : ' aria-hidden="true"'}><defs>${(g.split == null ? ["empty"] : ["yes", "no"]).map(grad).join("")}</defs><g transform="rotate(${g.angle})">${body}</g></svg>`;
}

/** The same emblem for a terminal. YES slices draw as #, NO as =, an empty pool as dots. */
export function emblemAscii(m, { cols = 34, rows = 15 } = {}) {
  const g = emblemGeometry(m), a = (-g.angle * Math.PI) / 180, out = [];
  for (let r = 0; r < rows; r++) {
    let line = "";
    for (let c = 0; c < cols; c++) {
      const X = ((c + 0.5) / cols) * 2.4 - 1.2, Y = ((r + 0.5) / rows) * 2.4 - 1.2;
      const x = X * Math.cos(a) - Y * Math.sin(a), y = X * Math.sin(a) + Y * Math.cos(a);
      const i = g.slices.findIndex((s) => Math.abs(x - s.u) <= s.w / 2 + 0.012), s = g.slices[i];
      if (!s || Math.abs(y - s.dy) > (s.hL + s.hR) / 2) line += " ";
      else line += g.split == null ? "." : i + (x - (s.u - s.w / 2)) / s.w <= g.split ? "#" : "=";
    }
    out.push(line.replace(/\s+$/, ""));
  }
  return out.join("\n").replace(/^\n+|\n+$/g, "");
}
