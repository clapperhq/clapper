// Runs the real CLI against the running stack and stores its output for the pages (web-src/partials/cli.json).
// node scripts/capture-cli.mjs, then npm run build
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const run = (...a) => execFileSync(process.execPath, [path.join(ROOT, "packages/clapper/bin/clapper.js"), ...a], { env: { ...process.env, NO_COLOR: "1" } }).toString().replace(/\s+$/, "");
const open = JSON.parse(run("markets", "--open", "--json"));
const id = String(open.find((m) => m.feed.symbol === "NVDA" && m.kind === "ABOVE")?.id ?? open[0].id);
const settled = JSON.parse(run("markets", "--json")).find((m) => m.phase === "settled");
const shot = (cmd, out) => ({ cmd: "clapper " + cmd.join(" "), out: out ?? run(...cmd) });
const data = {
  at: new Date().toISOString().slice(0, 16).replace("T", " ") + " UTC",
  market: shot(["market", id]),
  markets: shot(["markets", "--open"], run("markets", "--open").split("\n").slice(0, 8).join("\n")),
  quote: shot(["quote", id, "yes", "10"]),
  stake: shot(["stake", id, "no", "25"]),
  settled: shot(["market", String(settled.id)]),
  status: shot(["status"]),
};
fs.writeFileSync(path.join(ROOT, "web-src", "partials", "cli.json"), JSON.stringify(data, null, 1));
console.log(Object.values(data).map((d) => d.cmd || d).join("\n"));
