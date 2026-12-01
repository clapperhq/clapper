// Lighthouse (performance + accessibility) for every page, desktop and mobile (mobile = 4x CPU). node scripts/lh.mjs [paths]
import lighthouse, { desktopConfig } from "lighthouse";
import { chromium } from "playwright-core";
const pages = process.argv.slice(2).length ? process.argv.slice(2) : ["/", "/overview", "/activity", "/docs/cli", "/markets", "/market/0", "/create", "/portfolio", "/rules", "/status", "/docs"];
const b = await chromium.launch({ channel: "chrome", args: ["--remote-debugging-port=9333", ...(process.env.CHROME_ARGS || "").split(" ").filter(Boolean)] });
for (const mode of ["desktop", "mobile"]) for (const p of pages) {
  let r;
  for (let k = 0; k < 3 && r?.lhr.audits["cumulative-layout-shift"].numericValue === undefined; k++) r = await lighthouse("http://127.0.0.1:5360" + p, { port: 9333, onlyCategories: ["performance", "accessibility"], logLevel: "error" }, mode === "desktop" ? desktopConfig : undefined);
  const a = r.lhr.audits, n = (k) => Math.round(a[k].numericValue);
  const bad = Object.values(a).filter((x) => x.score === 0 && r.lhr.categories.accessibility.auditRefs.some((y) => y.id === x.id)).map((x) => x.id + ":" + (x.details?.items || []).slice(0, 3).map((i) => i.node?.selector).join(" / "));
  console.log(mode.padEnd(8), p.padEnd(11), "perf", Math.round(r.lhr.categories.performance.score * 100), "a11y", Math.round(r.lhr.categories.accessibility.score * 100), "LCP", n("largest-contentful-paint"), "TBT", n("total-blocking-time"), "CLS", a["cumulative-layout-shift"].numericValue.toFixed(3), "KB", Math.round(a["total-byte-weight"].numericValue / 1024), bad.join(" ; "));
}
await b.close();
