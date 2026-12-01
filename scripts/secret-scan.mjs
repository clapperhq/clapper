// Secret scan of every file git would publish and of every version in the history. Writes SECURITY-SCAN.md.
// Prints file, line and rule, never the value. Also looks for the exact values in this machine's .env and ADMIN-PASSWORD.txt.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."), SELF = "SECURITY-SCAN.md", ID = "CLAPPER <dev@clapper.invalid>";
const git = (...a) => execFileSync("git", a, { cwd: ROOT, maxBuffer: 1 << 29, stdio: ["ignore", "pipe", "ignore"] });
const lines = (...a) => git(...a).toString().split("\n").filter(Boolean);
const sha = (v) => createHash("sha256").update(v).digest("hex").slice(0, 12);
const at = (p) => path.join(ROOT, p);

// the first ten run on binary files too
const RULES = [
  ["Anthropic key", /sk-ant-[\w-]{16,}/g],
  ["OpenAI style key", /\bsk-(?:proj-)?[A-Za-z0-9]{24,}/g],
  ["AWS key id", /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/g],
  ["Google key", /\bAIza[\w-]{35}/g],
  ["GitHub token", /\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_\w{40,})/g],
  ["Slack token", /\bxox[abprs]-[\w-]{10,}/g],
  ["npm token", /\bnpm_[A-Za-z0-9]{36}/g],
  ["Telegram bot token", /\b\d{8,10}:AA[\w-]{33}/g],
  ["PEM private key", /-----BEGIN [A-Z ]*PRIVATE KEY-----/g],
  ["64 hex value", /(?<![0-9a-fA-F])(?:0x)?[0-9a-fA-F]{64}(?![0-9a-fA-F])/g],
  ["JWT", /\beyJ[\w-]{10,}\.eyJ[\w-]{10,}\.[\w-]{10,}/g],
  ["URL with a password", /\bhttps?:\/\/[^\s/:@"'`]+:[^\s/@"'`]+@/g],
  ["Secret assigned", /(?:password|passwd|secret|api_?key|private_?key|mnemonic|access_?token)["']?\s*[:=]\s*["'][^"'$`\s]{8,}["']/gi],
  ["Filled env line", /^[A-Z0-9_]*(?:PASSWORD|SECRET|API_KEY|PRIVATE_KEY|TOKEN)[ ]*=[ ]*[^\s$]{6,}/gm],
  ["Email", /\b[\w.+-]+@[\w-]+(?:\.[\w-]+)*\.[a-z]{2,}\b/gi],
  ["User folder", /[\\/]Users[\\/]+\w+|\/home\/\w+/g],
];
// Reviewed matches: file, rule, value pattern or the id of the value, reason.
const OK = [
  [/^config\/fork\.json$/, "64 hex value", /./, "deploy transaction hashes on the local fork"],
  [/./, "Email", /@(?:clapper\.invalid|[\w.-]+\.test|anthropic\.com)$/i, "neutral identity, reserved test domain or the co-author line"],
];
const allowFile = at("scripts/secret-scan-allow.json");
if (fs.existsSync(allowFile)) for (const x of JSON.parse(fs.readFileSync(allowFile, "utf8"))) OK.push([{ test: (f) => f === x.file }, x.rule, { test: (v) => sha(v) === x.id }, x.why]);

const own = new Set();
if (fs.existsSync(at(".env"))) for (const l of fs.readFileSync(at(".env"), "utf8").split(/\r?\n/)) { const m = l.match(/^\s*\w*(?:PASSWORD|KEY|SECRET|TOKEN)\w*\s*=\s*"?(.*?)"?\s*$/); if (m?.[1].length > 7) own.add(m[1]); }
if (fs.existsSync(at("ADMIN-PASSWORD.txt"))) for (const l of fs.readFileSync(at("ADMIN-PASSWORD.txt"), "utf8").split(/\s+/)) if (l.length > 7) own.add(l);

const bad = new Map(), allowed = new Map();
function scan(where, buf, note = "") {
  const t = buf.toString("latin1");
  for (const v of own) if (t.includes(v)) bad.set(`${where}|own`, `${where}${note}: exact value from .env or ADMIN-PASSWORD.txt`);
  for (const [rule, re] of t.includes("\0") ? RULES.slice(0, 10) : RULES) for (const m of t.matchAll(re)) {
    const ok = OK.find((o) => o[0].test(where) && o[1] === rule && o[2].test(m[0])), line = t.slice(0, m.index).split("\n").length;
    if (ok) allowed.set(`${where}|${rule}|${ok[3]}`, `${where}: ${rule}, ${ok[3]}`);
    else bad.set(`${where}|${rule}|${line}`, `${where}:${line}${note}: ${rule} (id ${sha(m[0])})`);
  }
}

const files = git("ls-files", "-co", "--exclude-standard", "-z").toString().split("\0").filter((f) => f && f !== SELF && fs.existsSync(at(f)));
for (const f of files) scan(f, fs.readFileSync(at(f)));

let commits = 0, blobs = 0, names = new Set();
commits = lines("rev-list", "--all").length;
if (commits) {
  const nameOf = new Map();
  for (const l of lines("rev-list", "--all", "--objects")) { const i = l.indexOf(" "); if (i > 0 && !nameOf.has(l.slice(0, i))) nameOf.set(l.slice(0, i), l.slice(i + 1)); }
  // every object in the store, so blobs and commits nothing points at any more count too
  for (const l of lines("cat-file", "--batch-all-objects", "--batch-check")) {
    const [id, type] = l.split(" ");
    if (type === "blob") { blobs++; const n = nameOf.get(id) || `unreachable ${id.slice(0, 8)}`; if (n !== SELF) scan(n, git("cat-file", "-p", id), " (history)"); }
    if (type === "commit" || type === "tag") scan(`${type} ${id.slice(0, 8)}`, git("cat-file", "-p", id));
  }
  names = new Set(lines("log", "--all", "--format=%an <%ae>%n%cn <%ce>"));
  for (const n of names) if (n !== ID) bad.set("id" + n, "a commit has another identity than the neutral one");
  for (const n of new Set(lines("log", "--all", "--name-only", "--format="))) if (/^(data|\.tmp|shots|kit|ref-[^/]*|node_modules)\/|(^|\/)(\.env(?!\.example)|ADMIN-PASSWORD)|\.(log|jsonl|pem|key)$/.test(n)) bad.set("f" + n, `${n}: a private file is in the history`);
}
const list = (m) => [...m.values()].map((x) => "- " + x).join("\n") || "None.";
fs.writeFileSync(at(SELF), `# Security scan

Written by \`npm run secrets\` (scripts/secret-scan.mjs), ${new Date().toISOString().slice(0, 16).replace("T", " ")} UTC.

- Result: **${bad.size ? bad.size + " problem(s)" : "clean, 0 problems"}**
- Tree: ${files.length} files that git tracks or would track. Ignored files are not published and not scanned.
- History at scan time: ${commits} commit(s), ${blobs} file versions, every object in the store. The commit that adds this report comes after the scan.
- Commit identities: ${[...names].join(", ") || "no commits yet"}
- Exact values compared: ${own.size} secret value(s) from this machine's .env and ADMIN-PASSWORD.txt. No value is printed here.

## Rules

${RULES.map(([n]) => "- " + n).join("\n")}
- Private files by name (.env, ADMIN-PASSWORD, data, logs, journals, keys)
- A commit identity other than the neutral one

## Problems

${list(bad)}

## Matches reviewed and allowed

${list(allowed)}
`);
console.log([...bad.values()].join("\n") || `clean: ${files.length} files, ${commits} commits, ${blobs} file versions, ${own.size} own values`);
process.exit(bad.size ? 1 : 0);
