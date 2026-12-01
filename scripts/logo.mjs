// Draws the Clapper logo set into logo/ and web/img: wordmark (drawn paths), mark, favicons, OG card, direction sheet.
// node scripts/logo.mjs
import fs from "node:fs";
import { Resvg } from "@resvg/resvg-js";

const BG = "#070908", INK = "#ECEFEA", G = "#5FC4A1", B = "#C38E58", S = "#A1A8A3";
const fontFiles = ["Anybody", "Geist", "GeistMono"].map((f) => `server/fonts/${f}.ttf`);
export const png = (svg, width) => new Resvg(svg, { fitTo: { mode: "width", value: width }, font: { fontFiles, loadSystemFonts: false, defaultFontFamily: "Geist" } }).render().asPng();
const f = (n) => +n.toFixed(2);

// A disc of radius R cut by vertical lines; each slice shifts by dy.
function slice(x0, x1, dy, R, fill) {
  const h = (x) => Math.sqrt(Math.max(0, R * R - x * x));
  return `<path fill="${fill}" d="M${f(x0)} ${f(dy - h(x0))}A${R} ${R} 0 0 1 ${f(x1)} ${f(dy - h(x1))}V${f(dy + h(x1))}A${R} ${R} 0 0 1 ${f(x0)} ${f(dy + h(x0))}Z"/>`;
}
function disc(R, cuts, gap, shift, fills) {
  return cuts.slice(0, -1).map((c, i) => slice(c * R + (i ? gap / 2 : 0), cuts[i + 1] * R - (i < cuts.length - 2 ? gap / 2 : 0), shift[i] * R, R, fills[i])).join("");
}
// CHOSEN: the orb in five slices. Three are one side of the pool; two lift away and carry the accent: the other side.
const orb = (R) => disc(R, [-1, -0.62, -0.24, 0.16, 0.56, 1], R * 0.085, [0, 0, 0, -0.16, -0.16], [INK, INK, INK, G, G]);
const small = (R) => disc(R, [-1, 0.16, 1], R * 0.16, [0.06, -0.14], [INK, G]); // two pools only, readable at 16 px
const NS = 'xmlns="http://www.w3.org/2000/svg"';
const box = (inner, bg = BG) => `<svg ${NS} viewBox="-32 -32 64 64">${bg ? `<rect x="-32" y="-32" width="64" height="64" fill="${bg}"/>` : ""}${inner}</svg>`;

// WORDMARK: cap height 40, stroke 3.4, letters drawn as strokes with hand-set advances. The A has no crossbar: it holds
// the split disc instead.
const P = '<path d="M1.7 40V1.7H15.5A10.6 10.6 0 0 1 15.5 22.9H1.7"/>';
const LETTERS = [
  ['<path d="M35.2 8.6A18.3 18.3 0 1 0 35.2 31.4"/>', 46.5],
  ['<path d="M1.7 0V38.3H24"/>', 34.5],
  ['<path d="M1.6 40L18.6 3.4L35.6 40"/>', 48],
  [P, 40], [P, 40.5],
  ['<path d="M25 1.7H1.7V38.3H25M1.7 20H22"/>', 38.5],
  ['<path d="M1.7 40V1.7H15.5A10.6 10.6 0 0 1 15.5 22.9H1.7M14.2 22.9L27 40"/>', 28],
];
let x = 0, letters = "", ax = 0;
LETTERS.forEach(([p, adv], i) => { if (i === 2) ax = x; letters += `<g transform="translate(${f(x)} 0)">${p}</g>`; x += adv; });
const cx = ax + 18.6;
const word = `<g fill="none" stroke="${INK}" stroke-width="3.4">${letters}</g><path fill="${INK}" d="M${f(cx - 0.9)} 25.6a5.9 5.9 0 0 0 0 11.8z"/><path fill="${G}" d="M${f(cx + 0.9)} 23.8a5.9 5.9 0 0 1 0 11.8z"/>`;
const wordmark = `<svg ${NS} viewBox="-1 -1 ${f(x + 2)} 42" role="img" aria-label="Clapper">${word}</svg>`;

const og = `<svg ${NS} viewBox="0 0 1200 630"><rect width="1200" height="630" fill="${BG}"/><g stroke="${INK}" stroke-opacity=".08">${[100, 350, 600, 850, 1100].map((v) => `<path d="M${v} 0V630"/>`).join("")}<path d="M0 96H1200M0 534H1200"/></g><g transform="translate(876 325)">${orb(170)}</g><g transform="translate(100 34) scale(.66)">${word}</g><text x="96" y="300" font-family="Anybody" font-size="96" letter-spacing="-4" fill="${INK}">Call the</text><text x="96" y="396" font-family="Anybody" font-size="96" letter-spacing="-4" fill="${G}">close.</text><text x="100" y="588" font-family="Geist Mono" font-size="19" fill="${S}">Pool markets on stocks, ETFs and crypto. Settled by Chainlink.</text></svg>`;

const write = (p, d) => { fs.mkdirSync(p.split("/").slice(0, -1).join("/"), { recursive: true }); fs.writeFileSync(p, d); };
const mark = box(orb(25), null), tile = box(orb(20)), fav = box(small(27));
for (const d of ["logo", "web/img"]) { write(`${d}/wordmark.svg`, wordmark); write(`${d}/mark.svg`, mark); write(`${d}/favicon.svg`, fav); write(`${d}/og.png`, png(og, 1200)); }
write("web-src/partials/wordmark.svg", wordmark.replace('role="img" aria-label="Clapper"', 'class="wm" aria-hidden="true"'));
write("web-src/partials/mark.svg", mark.replace("<svg ", '<svg class="mk" aria-hidden="true" '));
for (const s of [16, 32, 48, 180, 192, 512]) write(`logo/favicon-${s}.png`, png(s <= 48 ? fav : tile, s));
write("web/img/favicon-32.png", png(fav, 32)); write("web/img/app-180.png", png(tile, 180)); write("web/img/app-512.png", png(tile, 512));

const dir = (px, name, g, note) => `<g transform="translate(${px} 250)">${g}</g><text x="${px - 130}" y="430" font-family="Geist Mono" font-size="15" fill="${INK}">${name}</text><text x="${px - 130}" y="456" font-family="Geist" font-size="15" fill="${S}">${note}</text>`;
const halves = disc(90, [-1, 0, 1], 12, [0.09, -0.09], [INK, G]);
const louvre = [-1, -0.6, -0.2, 0.2, 0.6].map((c, i) => slice(c * 90 + 5, (c + 0.4) * 90 - 5, 0, 90, i < 3 ? INK : B)).join("");
const sizes = [[16, 8], [32, 60], [64, 140], [128, 270]].map(([s, px]) => `<g transform="translate(${px} 60) scale(${s / 64})"><rect x="-32" y="-32" width="64" height="64" fill="#101412"/>${s <= 32 ? small(27) : orb(22)}</g>`).join("");
const sheet = `<svg ${NS} viewBox="0 0 1400 960"><rect width="1400" height="960" fill="${BG}"/><text x="90" y="80" font-family="Geist Mono" font-size="15" fill="${S}">CLAPPER MARK, THREE DIRECTIONS. CHOSEN: C</text>${dir(240, "A  Two halves", halves, "Clear, but a generic split circle")}${dir(700, "B  Louvres", louvre, "Closest to the 3D, no YES and NO in it")}${dir(1160, "C  Lifted pool", orb(90), "Five slices, the accent side lifts away")}<path d="M90 520H1310" stroke="${INK}" stroke-opacity=".15"/><g transform="translate(90 590) scale(2.1)">${word}</g><g transform="translate(90 740)">${sizes}</g><text x="90" y="920" font-family="Geist Mono" font-size="15" fill="${S}">16 and 32 px use the two-slice cut. 64 px and up use five slices.</text></svg>`;
write("logo/sheet.png", png(sheet, 1400));
console.log("logo set written");
