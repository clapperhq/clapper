// Per-market art: /emblem/:id.svg and /og/market/:id.png (1200x630), drawn from the live pool.
import fs from "node:fs";
import path from "node:path";
import { Resvg } from "@resvg/resvg-js";
import { emblemSvg } from "../packages/clapper/src/emblem.js";
import { ROOT } from "./fork.mjs";

const fontFiles = ["Anybody", "Geist", "GeistMono"].map((f) => path.join(ROOT, "server", "fonts", f + ".ttf"));
const inner = (s) => s.replace(/^<svg[^>]*>/, "").replace(/<\/svg>$/, "");
export const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const asset = (rel) => { try { return fs.readFileSync(path.join(ROOT, "web", rel), "utf8"); } catch { return ""; } };
const cache = new Map(); // id -> { key, buf }

function wrap(s, max) {
  const out = [""];
  for (const w of s.split(" ")) {
    const line = (out.at(-1) + " " + w).trim();
    if (line.length > max && out.at(-1)) out.push(w);
    else out[out.length - 1] = line;
  }
  return out.slice(0, 2);
}

export function ogSvg(m) {
  const y = BigInt(m.yesPool), n = BigInt(m.noPool), t = y + n;
  const usd = (v) => (Number(v) / 1e6).toLocaleString("en-US", { maximumFractionDigits: 0 });
  const p = t ? Number((y * 1000n) / t) / 10 : null, bar = 620;
  const tick = /^[A-Z]+$/.test(m.feed.symbol || "") ? asset(`assets/tickers/${m.feed.symbol}.svg`) : "";
  const wm = asset("img/wordmark.svg"), box = /viewBox="([^"]+)"/.exec(wm)?.[1] || "0 0 1 1";
  const lines = wrap(m.title, 18).map((l, i) => `<text x="68" y="${292 + i * 82}" font-family="Anybody" font-size="78" letter-spacing="-3" fill="#ECEFEA">${esc(l)}</text>`).join("");
  const pool = p == null
    ? `<rect x="72" y="452" width="${bar}" height="8" fill="#252B29"/><text x="72" y="500" font-family="Geist Mono" font-size="22" fill="#A1A8A3">Pool opens at 0. The first stake sets the odds.</text>`
    : `<rect x="72" y="452" width="${bar}" height="8" fill="#C38E58"/><rect x="72" y="452" width="${(bar * p) / 100}" height="8" fill="#5FC4A1"/><text x="72" y="500" font-family="Geist Mono" font-size="22" fill="#5FC4A1">YES ${p.toFixed(1)}%  ${usd(y)}</text><text x="692" y="500" text-anchor="end" font-family="Geist Mono" font-size="22" fill="#C38E58">${usd(n)}  ${(100 - p).toFixed(1)}% NO</text>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 630"><rect width="1200" height="630" fill="#070908"/><g stroke="#ECEFEA" stroke-opacity=".09"><path d="M72 0V630M808 0V630M1128 0V630M0 96H1200M0 534H1200"/></g>
<svg x="72" y="34" width="190" height="28" viewBox="${box}">${inner(wm)}</svg>
<svg x="72" y="136" width="60" height="60" viewBox="0 0 32 32">${inner(tick)}</svg><text x="152" y="176" font-family="Geist Mono" font-size="26" fill="#A1A8A3">${esc(m.feed.symbol)}  market #${m.id}</text>
${lines}${pool}
<text x="72" y="590" font-family="Geist Mono" font-size="20" fill="#A1A8A3">Settles ${new Date(m.settleTime * 1000).toISOString().slice(0, 16).replace("T", " ")} UTC from a Chainlink round</text>
<svg x="798" y="145" width="340" height="340" viewBox="-120 -120 240 240">${inner(emblemSvg(m))}</svg></svg>`;
}

export function ogPng(m) {
  const key = `${m.yesPool}/${m.noPool}/${m.settleTime}`, hit = cache.get(m.id);
  if (hit?.key === key) return hit.buf;
  const buf = new Resvg(ogSvg(m), { font: { fontFiles, loadSystemFonts: false, defaultFontFamily: "Geist" } }).render().asPng();
  if (cache.size > 200) cache.clear();
  cache.set(m.id, { key, buf });
  return buf;
}

/** Serves /emblem/:id.svg and /og/market/:id.png. Returns false when the path is neither or the market is unknown. */
export function serveArt(res, url, indexer) {
  const svg = url.pathname.match(/^\/emblem\/(\d+)\.svg$/), img = url.pathname.match(/^\/og\/market\/(\d+)\.png$/);
  const m = (svg || img) && indexer.market((svg || img)[1]);
  if (!m) return false;
  res.writeHead(200, { "content-type": svg ? "image/svg+xml" : "image/png", "cache-control": "no-cache" });
  res.end(svg ? emblemSvg(m, { title: m.title }) : ogPng(m));
  return true;
}

/** The market page with this market's own title, description and preview image in its head. */
export function withMarketHead(html, m, siteUrl) {
  const t = esc(`${m.title} | Clapper`), d = esc(m.question), set = (s, prop, v) => s.replace(new RegExp(`(property="${prop}" content=")[^"]*`), (_, a) => a + v);
  let s = html.replace(/<title>[^<]*/, () => `<title>${t}`);
  s = set(s, "og:title", t);
  s = set(s, "og:description", d);
  s = s.replace(/(rel="canonical" href=")[^"]*/, (_, a) => `${a}${esc(siteUrl)}/market/${m.id}`);
  s = set(s, "og:url", `${esc(siteUrl)}/market/${m.id}`);
  return set(s, "og:image", `${esc(siteUrl)}/og/market/${m.id}.png`);
}
