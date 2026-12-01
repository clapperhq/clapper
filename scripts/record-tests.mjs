// Runs the test suites and records what they printed in config/test-report.json, which /api/v1/tests serves.
// node scripts/record-tests.mjs [forge] [npm] [outsider]
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1")), ".."), OUT = path.join(ROOT, "config", "test-report.json");
const num = (s, r) => Number(s.match(r)?.[1] ?? NaN);
const SUITES = {
  forge: { command: "npm run test:forge", args: ["scripts/forge-test.mjs"], read: (s) => ({ passed: num(s, /(\d+) tests? passed, \d+ failed, \d+ skipped \(/), failed: num(s, /tests? passed, (\d+) failed/), skipped: num(s, /failed, (\d+) skipped \(/) }) },
  npm: { command: "npm test", args: ["--test", ...fs.readdirSync(path.join(ROOT, "test")).filter((f) => f.endsWith(".test.mjs")).map((f) => "test/" + f)], read: (s) => ({ passed: num(s, /(?:ℹ|#) pass (\d+)/), failed: num(s, /(?:ℹ|#) fail (\d+)/) }) },
  outsider: { command: "npm run outsider", args: ["test/outsider.mjs"], read: (s) => ({ passed: num(s, /outsider: (\d+) passed/), failed: num(s, /passed, (\d+) failed/) }) },
};
let bad = 0;
for (const k of process.argv.slice(2).length ? process.argv.slice(2) : Object.keys(SUITES)) {
  const t = SUITES[k], r = spawnSync(process.execPath, t.args, { cwd: ROOT, encoding: "utf8", env: { ...process.env, NO_COLOR: "1" }, maxBuffer: 1 << 26 });
  const text = (r.stdout + r.stderr).replace(/\x1b\[[0-9;]*m/g, ""), n = t.read(text);
  fs.mkdirSync(path.join(ROOT, ".tmp"), { recursive: true });
  fs.writeFileSync(path.join(ROOT, ".tmp", `record-${k}.log`), text);
  if (!Number.isInteger(n.passed) || !Number.isInteger(n.failed)) { console.log(`${k}: could not read a result, see .tmp/record-${k}.log`); bad++; continue; }
  if (n.failed || r.status) bad++;
  const all = fs.existsSync(OUT) ? JSON.parse(fs.readFileSync(OUT, "utf8")) : {};
  all[k] = { command: t.command, at: new Date().toISOString(), ...n, exit: r.status };
  fs.writeFileSync(OUT, JSON.stringify(all, null, 2));
  console.log(k, JSON.stringify(all[k]));
}
process.exit(bad ? 1 : 0);
