// Builds data/assistant-knowledge.md from the site's own pages and READMEs when the server starts. The assistant may
// answer from this text and the live facts, and from nothing else.
import fs from "node:fs";
import path from "node:path";

const PAGES = [["index", "/"], ["rules", "/rules"], ["docs", "/docs"], ["cli", "/docs/cli"], ["markets", "/markets"], ["market", "/market/:id"], ["create", "/create"], ["portfolio", "/portfolio"], ["overview", "/overview"], ["activity", "/activity"], ["status", "/status"], ["verify", "/verify"]];

export function htmlText(html) {
  const main = html.match(/<main[\s\S]*<\/main>/)?.[0] || html;
  return main.replace(/<(script|style|svg)[\s\S]*?<\/\1>/g, "").replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<a [^>]*href="(\/[^"]*)"[^>]*>([\s\S]*?)<\/a>/g, "$2 ($1)")
    .replace(/<h[1-4][^>]*>/g, "\n### ").replace(/<(li|dt|tr)[^>]*>/g, "\n- ").replace(/<\/(td|th|dt|label|span)>/g, " ")
    .replace(/<\/(p|div|section|h[1-4]|pre)>/g, "\n").replace(/<[^>]+>/g, "")
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&").replace(/[ \t]+/g, " ").replace(/\n\s*\n+/g, "\n").trim();
}

export const FACTS = `## Product summary
Clapper is a site for pool (parimutuel) markets on stocks, ETFs and crypto. A person stakes USDG on YES or NO before lock. After settle time anyone submits the first Chainlink round, the contract checks it and picks the side. The winning side splits the whole pool minus a 2% fee. One empty side at lock, or no round within 6 hours of settle time, voids the market and refunds every stake in full with no fee.
There is no MCP server for Clapper today. There is a CLI and an SDK (the clapper package) and a REST API.
Keyboard: Ctrl K searches. G then O, M, C, P, A, S or D jumps to overview, markets, create, portfolio, activity, status or docs.`;

export function buildKnowledge({ root, out }) {
  const read = (p) => { try { return fs.readFileSync(path.join(root, p), "utf8"); } catch { return ""; } };
  const parts = ["# Clapper knowledge", FACTS];
  for (const [f, url] of PAGES) { const h = read(`web/${f}.html`); if (h) parts.push(`## Page ${url}\n${htmlText(h)}`); }
  for (const f of ["README.md", "CHANGELOG.md", "packages/clapper/README.md"]) { const t = read(f); if (t) parts.push(`## File ${f}\n${t}`); }
  const text = parts.join("\n\n").slice(0, 120_000);
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, text);
  return text;
}
