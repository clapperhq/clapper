// Builds web/ from web-src/: each page = head + header + page body + footer, with the critical CSS inlined; JS entries
// bundled by esbuild (ESM, code splitting, minified). node scripts/build-web.mjs
import fs from "node:fs";
import path from "node:path";
import { execSync } from "node:child_process";
import { build } from "esbuild";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1")), "..");
const SRC = path.join(ROOT, "web-src"), OUT = path.join(ROOT, "web");
const read = (p) => fs.readFileSync(path.join(SRC, p), "utf8");

export const PAGES = [
  { file: "index", script: "home", path: "/", title: "Clapper: call the close", desc: "Pool markets on stocks, ETFs and crypto on Robinhood Chain. Pick a side, Chainlink settles it, winners split the pool." },
  { file: "markets", app: true, path: "/markets", title: "Markets | Clapper", desc: "Every Clapper market: daily closes, weekly moves and ranges on Chainlink feeds. Filter by asset, kind and time." },
  { file: "market", app: true, path: "/market/", title: "Market | Clapper", desc: "One Clapper market: pools, odds history from real stakes, stake YES or NO, settle info and claims." },
  { file: "create", app: true, path: "/create", title: "Create a market | Clapper", desc: "Open your own Clapper market on a verified Chainlink feed: daily close, move or range." },
  { file: "portfolio", app: true, path: "/portfolio", title: "Portfolio | Clapper", desc: "Your Clapper stakes, what you can claim, and one button to claim it all." },
  { file: "rules", path: "/rules", title: "Rules | Clapper", desc: "How Clapper markets open, lock, settle, void and pay out, read from the contracts." },
  { file: "status", app: true, path: "/status", title: "Status | Clapper", desc: "Live status of the Clapper stack: blocks, feed ages, keeper runs, markets and the fee reserve." },
  { file: "docs", path: "/docs", title: "Docs and API | Clapper", desc: "Clapper API, contract ABI, verified Chainlink feeds and how settlement works." },
  { file: "overview", app: true, path: "/overview", title: "Overview | Clapper", desc: "Open markets, pools, next locks and the latest Chainlink settlements on Clapper." },
  { file: "activity", app: true, path: "/activity", title: "Activity | Clapper", desc: "Every stake, settlement, void and claim on Clapper, as the events land." },
  { file: "cli", path: "/docs/cli", title: "CLI and SDK | Clapper", desc: "Read markets, quote, stake, claim and watch odds from a terminal with the clapper package." },
  { file: "verify", app: true, path: "/verify", title: "Verify a settlement | Clapper", desc: "Paste a market id and recompute its outcome and every payout from the chain, in your browser." },
  { file: "admin", admin: true, path: "/admin", title: "Admin | Clapper", desc: "Clapper operations." },
  { file: "admin-login", admin: true, bare: true, path: "/admin/login", title: "Sign in | Clapper", desc: "Clapper operations sign in." },
  { file: "404", path: "/404", title: "Not found | Clapper", desc: "This page does not exist." },
];

const v = Date.now().toString(36);
const critical = read("partials/critical.css").replace(/\n\s*/g, "\n").trim();
const head = read("partials/head.html"), header = read("partials/header.html"), footer = read("partials/footer.html"), headerApp = read("partials/header-app.html"), footerApp = read("partials/footer-app.html");
const headerAdmin = `<body data-page="{{script}}" class="{{cls}}"><a class="skip" href="#main">Skip to content</a>\n<div class="bg" aria-hidden="true"><i class="g1"></i><i class="g2"></i><i class="g3"></i></div>\n`;
const footerAdmin = footerApp.replace("</div>", "");
const art = { mark: read("partials/mark.svg"), wordmark: read("partials/wordmark.svg") };
const cli = JSON.parse(read("partials/cli.json")); // captured with scripts/capture-cli.mjs
const html = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/#+(?!\d)|(?<![<>=a-z])=+/g, (x) => `<span class="${x[0] === "#" ? "yes" : "no"}">${x}</span>`);
const capture = Object.fromEntries(Object.entries(cli).filter(([, v]) => v.cmd).map(([k, v]) => ["cli_" + k, `<span class="c">$ ${v.cmd}</span>

${html(v.out)}`]));
Object.assign(capture, { cli_home: capture.cli_market, cli_at: cli.at });
const fill = (s, o) => s.replace(/\{\{(\w+)\}\}/g, (_, k) => o[k] ?? "");

fs.mkdirSync(path.join(OUT, "css"), { recursive: true });
fs.mkdirSync(path.join(OUT, "js"), { recursive: true });
const entries = [];
for (const p of PAGES) {
  const bodyFile = path.join(SRC, "pages", p.file + ".html");
  if (!fs.existsSync(bodyFile)) { console.warn("skip (no body)", p.file); continue; }
  const want = p.script || p.file;
  const script = fs.existsSync(path.join(SRC, "js", want + ".js")) ? want : "plain";
  if (!entries.includes(script)) entries.push(script);
  const o = { ...p, extra: p.admin ? `<link rel="stylesheet" href="/css/admin.css?v=${v}"><meta name="robots" content="noindex,nofollow">` : "", ...art, ...capture, critical, v, script, cls: p.admin ? "is-admin" : p.app ? "is-app" : p.file === "index" ? "home" : "" };
  const page = fill(head, o) + fill(p.admin ? headerAdmin : p.app ? headerApp : header, o) + fill(fs.readFileSync(bodyFile, "utf8"), o) + fill(p.admin ? footerAdmin : p.app ? footerApp : footer, o);
  fs.writeFileSync(path.join(OUT, p.file + ".html"), page);
}
fs.writeFileSync(path.join(OUT, "css", "site.css"), ["base", "app", "home"].map((n) => read(`css/${n}.css`)).join("\n").replace(/\n\s*/g, "\n"));
fs.writeFileSync(path.join(OUT, "css", "admin.css"), read("css/admin.css").replace(/\n\s*/g, "\n"));
fs.rmSync(path.join(OUT, "js"), { recursive: true, force: true });
entries.push("orb-worker"); // worker file: fixed name, loaded by orb.js
await build({
  entryPoints: entries.map((e) => path.join(SRC, "js", e + ".js")),
  outdir: path.join(OUT, "js"), bundle: true, splitting: true, format: "esm", minify: true, target: "es2022",
  entryNames: "[name]", chunkNames: "chunks/[name]-[hash]", legalComments: "none", logLevel: "warning",
});
for (const [from, to] of [["LICENSE", "LICENSE.txt"], ["README.md", "README.md"], ["CHANGELOG.md", "CHANGELOG.md"]]) fs.copyFileSync(path.join(ROOT, from), path.join(OUT, to));
fs.copyFileSync(path.join(ROOT, "LICENSE"), path.join(ROOT, "packages", "clapper", "LICENSE"));
fs.mkdirSync(path.join(OUT, "download"), { recursive: true });
execSync(`npm pack ./packages/clapper --silent --pack-destination "${path.join(OUT, "download")}"`, { cwd: ROOT, stdio: "ignore" });
const sizes = fs.readdirSync(path.join(OUT, "js"), { recursive: true }).filter((f) => f.endsWith(".js")).map((f) => `${f} ${(fs.statSync(path.join(OUT, "js", f)).size / 1024).toFixed(1)}K`);
console.log(`built ${PAGES.length} pages, v=${v}\n` + sizes.join("\n"));
