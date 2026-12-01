// Fills a built HTML page per request: site settings (token bar, banner, links) and live numbers, so a reader without
// JavaScript sees the same values. The <!--site:x--> markers and data-num="key" come from web-src.
import { createHash } from "node:crypto";
import { esc } from "./og.mjs";
import { LIVE, honesty, liveParts } from "./links.mjs";

export { honesty };

export function boardHtml(b) {
  const col = (k, title) => `<div class="bcard ${k}"><h3><i aria-hidden="true"></i>${title}</h3><ul>${b[k].map((x) => `<li>${x.href ? `<a href="${esc(x.href)}"${/^https/.test(x.href) ? ' rel="noopener"' : ""}>${esc(x.t)}</a>` : esc(x.t)}</li>`).join("") || `<li class="soft">Nothing on this list.</li>`}</ul></div>`;
  return `<div class="board">${col("built", "Built")}${col("notBuilt", "Not built yet")}${col("notDone", "Not done yet")}</div>`;
}

const PUBLIC = ["ca", "xHandle", "repoUrl", "siteUrl", "ponsUrl", "chartUrl", "telegram", "bannerOn", "bannerText", "honestyOn", "honestyNote", "auditUrl", "launchAt"];
/** What GET /site.json answers. rev changes when anything in it does, and every page carries the rev it was made from. */
export function publicSite(s, { fork = true } = {}) {
  const site = Object.fromEntries(PUBLIC.map((k) => [k, s[k] ?? null]));
  const rev = createHash("sha256").update(JSON.stringify([site, fork])).digest("hex").slice(0, 12);
  return { rev, x: s.xHandle ? "https://x.com/" + s.xHandle : "", github: s.repoUrl, ca: s.ca, fork, site };
}

export function parts(s, o = {}) {
  return {
    ...liveParts(s, o),
    board: o.board ? boardHtml(o.board) : "",
    tw: s.xHandle ? `<meta name="twitter:site" content="@${esc(s.xHandle)}">` : "",
    rev: `<meta name="site-rev" content="${publicSite(s, o).rev}">`,
  };
}

export function render(html, site, values, { origin = "", fork = true, board = null } = {}) {
  const p = parts(site, { fork, board });
  return html.replace(/<!--site:(\w+)-->/g, (_, k) => (LIVE[k] ? `<${LIVE[k]} class="ds" data-site="${k}">${p[k]}</${LIVE[k]}>` : p[k] ?? ""))
    .replace(/(<(\w+)[^>]*\bdata-num="(\w+)"[^>]*>)([^<]*)(?=<\/\2>)/g, (m, open, _t, k) => (values[k]?.text == null ? m : open + esc(values[k].text)))
    .replaceAll("__ORIGIN__", esc(origin)).replaceAll("__SITE__", esc(site.siteUrl));
}
