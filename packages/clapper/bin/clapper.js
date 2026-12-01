#!/usr/bin/env node
// clapper: read markets, quote, stake, claim and watch odds. Sends are dry runs unless --yes is given.
import { createClapper, DEFAULT_URL, emblemAscii, formatUsdg } from "../src/index.js";

const BANNER = `     ___
 ___|   |   CLAPPER
|   |   |   pool markets, settled by Chainlink
|___|   |
    |___|`;
const HELP = `${BANNER}

  clapper markets [--open] [--symbol NVDA] [--json]
  clapper market <id> [--json]
  clapper quote <id> yes|no <amount> [--json]
  clapper stake <id> yes|no <amount> [--yes]
  clapper claim <id> [--address 0x..] [--yes]
  clapper portfolio <address> [--json]
  clapper watch <id>
  clapper status [--json]

  --url <url>           server to talk to, or CLAPPER_URL (default ${DEFAULT_URL})
  CLAPPER_PRIVATE_KEY   signs stake and claim with --yes. Read from the environment only.`;

const argv = process.argv.slice(2), flags = {}, pos = [];
const VALUE = new Set(["url", "symbol", "address"]), BOOL = new Set(["open", "json", "yes", "help", "version"]);
const color = process.stdout.isTTY && !process.env.NO_COLOR;
const paint = (c) => (s) => (color ? `\x1b[${c}m${s}\x1b[0m` : String(s));
const green = paint("38;5;79"), bronze = paint("38;5;173"), dim = paint(2), bold = paint(1);
const out = (s = "") => console.log(s);
const json = (v) => out(JSON.stringify(v, (k, x) => (typeof x === "bigint" ? x.toString() : x), 2));
const utc = (s) => new Date(s * 1000).toISOString().replace("T", " ").slice(0, 16) + " UTC";
const ago = (s) => (s < 90 ? `${s} s` : s < 5400 ? `${Math.round(s / 60)} min` : `${(s / 3600).toFixed(1)} h`);
const row = (k, v) => out(`  ${dim(k.padEnd(11))}${v}`);

function until(t) {
  const d = Math.max(0, t - Math.floor(Date.now() / 1000)), h = Math.floor(d / 3600);
  return h >= 48 ? `${Math.floor(h / 24)}d ${h % 24}h` : `${h}h ${String(Math.floor((d % 3600) / 60)).padStart(2, "0")}m`;
}
function bar(m, w = 24) {
  const y = m.odds.yesProb;
  return y == null ? dim(".".repeat(w)) : green("#".repeat(Math.round(y * w))) + bronze("=".repeat(w - Math.round(y * w)));
}
const odds = (m) => (m.odds.yesProb == null ? "no stakes" : `${(m.odds.yesProb * 100).toFixed(1)}% YES`);
const state = (m) => (m.phase === "settled" ? `${m.outcomeYes ? "YES" : "NO"} won` : m.phase === "void" ? "refunded" : m.phase === "open" ? `locks in ${until(m.lockTime)}` : m.phase);
const pool = (m) => BigInt(m.yesPool) + BigInt(m.noPool);
function side(s) {
  if (s !== "yes" && s !== "no") throw new Error("pick a side: yes or no");
  return s === "yes";
}
function need(n, usage) {
  if (pos.length < n + 1) throw new Error(`usage: clapper ${usage}`);
}

const COMMANDS = {
  async markets(c) {
    const list = await c.markets({ open: flags.open, symbol: flags.symbol });
    list.sort((a, b) => (pool(a) === pool(b) ? a.lockTime - b.lockTime : pool(a) > pool(b) ? -1 : 1));
    if (flags.json) return json(list);
    if (!list.length) return out("No market matches.");
    const w = Math.max(...list.map((m) => m.title.length));
    for (const m of list) out(`${dim(("#" + m.id).padStart(4))}  ${m.title.padEnd(w)}  ${bar(m, 12)}  ${odds(m).padEnd(10)}  ${formatUsdg(pool(m), 0).padStart(6)} USDG  ${state(m)}`);
  },
  async market(c) {
    need(1, "market <id>");
    const m = await c.market(pos[1]);
    if (flags.json) return json(m);
    const art = emblemAscii(m, { cols: 26, rows: 11 }).split("\n").map((l) => l.padEnd(30).replace(/#+/g, green).replace(/=+/g, bronze));
    const info = [bold(m.title), dim(`market #${m.id}, ${m.phase}`), "", `YES  ${formatUsdg(m.yesPool)} USDG`, `NO   ${formatUsdg(m.noPool)} USDG`, bar(m), odds(m), m.phase === "open" ? `locks in ${until(m.lockTime)}` : state(m)];
    for (let i = 0; i < Math.max(art.length, info.length); i++) out(((art[i] ?? " ".repeat(30)) + (info[i] ?? "")).trimEnd());
    out();
    row("rule", m.rule);
    row("settles", utc(m.settleTime));
    if (m.odds.yesMultiple) row("pays", `YES ${m.odds.yesMultiple.toFixed(2)}x, NO ${m.odds.noMultiple?.toFixed(2) ?? "."}x`);
    if (m.phase === "settled") row("round", `${m.settleRound}, ${utc(m.settleUpdatedAt)}`);
    if (m.phase === "void") row("void", m.voidReason);
  },
  async quote(c) {
    need(3, "quote <id> yes|no <amount>");
    const q = await c.quote(pos[1], side(pos[2]), pos[3]);
    if (flags.json) return json({ id: q.market.id, yes: q.yes, amount: q.amount, payout: q.payout, refundOnly: q.refundOnly, fee: q.fee, yesShare: q.yesShare, phase: q.market.phase });
    showQuote(q);
    if (q.market.phase !== "open") out(dim(`  Staking is over: the market is ${q.market.phase}.`));
  },
  async stake(c) {
    need(3, "stake <id> yes|no <amount> [--yes]");
    const r = await c.stake(pos[1], side(pos[2]), pos[3], { send: !!flags.yes });
    if (flags.json) return json({ id: r.market.id, yes: r.yes, amount: r.amount, payout: r.payout, sent: r.sent, approveTx: r.approveTx, tx: r.tx });
    showQuote(r);
    if (!r.sent) return out(dim("  Dry run, nothing sent. Add --yes to send."));
    if (r.approveTx) row("approve", r.approveTx);
    row("stake", r.tx);
  },
  async claim(c) {
    need(1, "claim <id> [--address 0x..] [--yes]");
    const r = await c.claim(pos[1], { send: !!flags.yes, address: flags.address });
    if (flags.json) return json(r);
    row("market", `#${r.id} ${r.title}`);
    row("claimable", `${formatUsdg(r.claimable)} USDG`);
    if (r.sent) row("claim", r.tx);
    else out(dim("  Dry run, nothing sent. Add --yes to send."));
  },
  async portfolio(c) {
    need(1, "portfolio <address>");
    const list = await c.portfolio(pos[1]);
    if (flags.json) return json(list);
    if (!list.length) return out("No stakes on this account.");
    for (const p of list) out(`${dim(("#" + p.id).padStart(4))}  ${p.title.padEnd(26)}  YES ${formatUsdg(p.yes).padStart(8)}  NO ${formatUsdg(p.no).padStart(8)}  ${p.phase.padEnd(8)}  ${p.claimed ? "claimed" : formatUsdg(p.claimable) + " claimable"}`);
  },
  async watch(c) {
    need(1, "watch <id>");
    const line = (m) => out(`${dim(new Date().toISOString().slice(11, 19))}  ${m.title}  ${bar(m)}  ${odds(m).padEnd(10)}  ${formatUsdg(pool(m), 0)} USDG  ${state(m)}`);
    line(await c.market(pos[1]));
    const ac = new AbortController();
    process.on("SIGINT", () => { ac.abort(); process.exit(0); });
    for await (const e of c.events({ signal: ac.signal })) if (String(e.args?.id) === pos[1]) line(await c.market(pos[1]));
    throw new Error("the event stream closed");
  },
  async status(c) {
    const s = await c.status();
    if (flags.json) return json(s);
    out(BANNER + "\n");
    row("server", `${c.url}, up ${ago(s.uptimeSec)}`);
    row("fork", `block ${s.fork.block.toLocaleString("en-US")}, ${utc(s.fork.time)}`);
    row("mainnet", s.mainnet.block ? `block ${s.mainnet.block.toLocaleString("en-US")}` : "not read yet");
    row("markets", `${s.stats.openMarkets} open, ${s.stats.settled} settled, ${s.stats.voided} void`);
    row("pools", `${formatUsdg(s.stats.usdgStakedLive)} test USDG live`);
    row("feeds", `${s.stats.feedsLive} of ${s.stats.feedsVerified} live`);
    row("keeper", s.keeper.lastError || "no error");
  },
};
function showQuote(q) {
  row("market", `#${q.market.id} ${q.market.title}`);
  row("stake", `${formatUsdg(q.amount)} USDG on ${q.yes ? green("YES") : bronze("NO")}`);
  if (q.refundOnly) return row("returns", "a full refund, unless someone takes the other side");
  row("returns", `${formatUsdg(q.payout)} USDG if ${q.yes ? "YES" : "NO"} wins, 0 if it loses`);
  row("pool after", `${(q.yesShare * 100).toFixed(1)}% YES, fee ${formatUsdg(q.fee)} taken off`);
}

try {
  for (let i = 0; i < argv.length; i++) {
    const m = /^--([a-z]+)(?:=(.*))?$/.exec(argv[i]);
    if (!m) { pos.push(argv[i]); continue; }
    if (BOOL.has(m[1])) flags[m[1]] = true;
    else if (VALUE.has(m[1])) { flags[m[1]] = m[2] ?? argv[++i]; if (!flags[m[1]]) throw new Error(`--${m[1]} needs a value`); }
    else throw new Error(`unknown option --${m[1]}`);
  }
  if (flags.help || !pos.length || pos[0] === "help") out(HELP);
  else if (!Object.hasOwn(COMMANDS, pos[0])) throw new Error(`unknown command "${pos[0]}". Run clapper --help.`);
  else await COMMANDS[pos[0]](createClapper({ url: flags.url || process.env.CLAPPER_URL || DEFAULT_URL, privateKey: process.env.CLAPPER_PRIVATE_KEY }));
} catch (e) {
  console.error("clapper: " + e.message);
  process.exitCode = 1;
}
