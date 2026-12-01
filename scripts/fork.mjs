// npm run fork: read-only mainnet proxy (:8561) + anvil fork of Robinhood Chain mainnet (:8560), then
//   - first run: deploy ClapperFeeReserve + ClapperMarkets with the verified feeds and seed a "fork run": markets on the
//     most recent real US close and 00:00 UTC crypto close, staked by fork accounts, settled with the real Chainlink
//     rounds, winners claimed. The fork clock is rewound to do this (anvil_setTime), then returned to wall time.
//   - later runs: re-fork at the newest mainnet block and replay data/journal.jsonl (same addresses, same history).
// Never touches mainnet state. `--fresh` wipes the journal and deploys again.
import { tool } from "./tool.mjs";
import { spawn } from "node:child_process";
import fs from "node:fs";
import { startMainnetProxy } from "./rpc-proxy.mjs";
import { ABI, writeBrowserAbi } from "../server/abi.mjs";
import * as F from "../server/fork.mjs";
import { FEEDS, bySymbol, forkFeed } from "../server/feeds.mjs";
import { findFirstRoundAtOrAfter, findRoundAt } from "../server/rounds.mjs";
import { prevUsClose, niceStrike, toFeedUnits, HOUR, DAY } from "../server/schedule.mjs";

const ANVIL = tool("anvil");
const fresh = process.argv.includes("--fresh");
const log = (m) => console.log(`[fork] ${m}`);

const PORT = new URL(F.FORK_URL).port, PROXY_PORT = +new URL(F.MAINNET_PROXY).port;
fs.rmSync(F.DATA + "/fork.pid", { force: true }); // present only while a fully replayed fork is up, serve.mjs waits for it
await startMainnetProxy(PROXY_PORT);
log("mainnet proxy (read-only) on :" + PROXY_PORT);
const anvil = spawn(ANVIL, ["--fork-url", F.MAINNET_PROXY, "--port", PORT, "--chain-id", "4663", "--auto-impersonate", "--silent", "--timeout", "60000"], { stdio: "inherit" });
process.on("SIGINT", () => { anvil.kill(); process.exit(0); });
process.on("exit", () => anvil.kill());
for (let i = 0; ; i++) {
  try { await F.rpc("eth_chainId"); break; } catch { if (i > 120) throw new Error("anvil did not start"); await new Promise((t) => setTimeout(t, 500)); }
}
log(`anvil fork on :${PORT} at block ${Number(await F.rpc("eth_blockNumber"))}`);
writeBrowserAbi();

if (fresh && fs.existsSync(F.JOURNAL)) fs.rmSync(F.JOURNAL);
if (fs.existsSync(F.JOURNAL) && F.deployment()) {
  await F.refresh(log);
} else {
  if (fs.existsSync(F.JOURNAL)) fs.rmSync(F.JOURNAL);
  await seed();
}
log(`ready: ClapperMarkets ${F.deployment().ClapperMarkets.address}`);
fs.writeFileSync(F.DATA + "/fork.pid", String(process.pid));

async function seed() {
  const L = await F.now();
  F.writeForkState({ forkBlock: Number(await F.rpc("eth_blockNumber")), seededAt: Math.floor(Date.now() / 1000), replayed: 0 });
  const sUs = prevUsClose(L - 2 * HOUR);
  const sCrypto = Math.floor((L - 2 * HOUR) / DAY) * DAY;
  const t0 = Math.min(sUs, sCrypto) - 8 * HOUR;
  await F.setTime(t0);
  const dep = await F.deploy(FEEDS.feeds.map((f) => f.address));
  const MK = dep.ClapperMarkets.address;
  log(`deployed at fork time ${new Date(t0 * 1000).toISOString()}: markets ${MK}, reserve ${dep.ClapperFeeReserve.address}`);
  for (const s of F.STAKERS) await F.faucet(s, 5_000_000_000n);

  // [symbol, kind, settle, stakes [[staker, yes, usdg]...]]; strikes come from the real price at creation time
  const plan = [
    ["NVDA", 0, sUs, [[0, true, 120], [1, false, 80], [2, true, 45], [3, false, 150], [4, true, 60]]],
    ["TSLA", 0, sUs, [[1, true, 200], [2, false, 90], [0, false, 75], [3, true, 40]]],
    ["SPY", 1, sUs, [[2, false, 300], [4, true, 110], [0, false, 60]]],
    ["AAPL", 0, sUs, [[3, true, 50]]], // one-sided: voided at lock, refunded
    ["BTC", 2, sCrypto, [[0, true, 250], [1, false, 140], [4, true, 90], [2, false, 35]]],
    ["ETH", 0, sCrypto, [[3, false, 130], [4, true, 70], [1, true, 55]]],
  ];
  const actions = [];
  plan.forEach(([sym, kind, settle, stakes], i) => {
    const createAt = settle - 7 * HOUR + i * 60;
    actions.push({ t: createAt, do: () => create(sym, kind, settle, createAt) });
    stakes.forEach(([who, yes, amt], j) => actions.push({ t: createAt + 600 + j * 1500, do: () => stake(sym, who, yes, amt) }));
  });
  actions.sort((a, b) => a.t - b.t);
  const ids = {};
  async function create(sym, kind, settle, at) {
    const f = bySymbol[sym];
    const r = await findRoundAt(forkFeed(f.address), at);
    const price = Number(r.answer) / 10 ** f.decimals;
    let a, b = 0n;
    if (kind === 0) a = toFeedUnits(niceStrike(price), f.decimals);
    else if (kind === 1) { a = r.roundId; b = 50n; } // up 0.5% from the open
    else { a = toFeedUnits(niceStrike(price * 0.99, "down"), f.decimals); b = toFeedUnits(niceStrike(price * 1.01, "up"), f.decimals); }
    await F.write(F.KEEPER, MK, ABI.markets, "createMarket", [f.address, kind, a, b, BigInt(settle - HOUR), BigInt(settle)], `seed create ${sym}`);
    ids[sym] = Number(await F.call(MK, ABI.markets, "marketCount")) - 1;
    log(`#${ids[sym]} ${sym} kind ${kind} created at ${new Date(at * 1000).toISOString()} (price then ${price})`);
  }
  async function stake(sym, who, yes, usdg) {
    const s = F.STAKERS[who];
    const amt = BigInt(usdg) * 1_000_000n;
    await F.write(s, F.USDG, [{ type: "function", name: "approve", stateMutability: "nonpayable", inputs: [{ type: "address" }, { type: "uint256" }], outputs: [{ type: "bool" }] }], "approve", [MK, amt], `seed approve`);
    await F.write(s, MK, ABI.markets, "stake", [BigInt(ids[sym]), yes, amt], `seed stake ${sym}`);
  }
  for (const a of actions) {
    if (a.t > (await F.now())) await F.setTime(a.t);
    await a.do();
  }
  // ring each market with the real first round after its settle time
  const byTime = plan.map(([sym, , settle]) => ({ sym, settle })).sort((x, y) => x.settle - y.settle);
  for (const { sym, settle } of byTime) {
    const f = bySymbol[sym];
    const id = ids[sym];
    const m = await F.call(MK, ABI.markets, "getMarket", [BigInt(id)]);
    if (m.yesPool === 0n || m.noPool === 0n) {
      if ((await F.now()) < settle - HOUR) await F.setTime(settle - HOUR);
      await F.write(F.KEEPER, MK, ABI.markets, "settle", [BigInt(id), 0n], `seed void ${sym}`);
      log(`#${id} ${sym} one-sided: voided`);
      continue;
    }
    const found = await findFirstRoundAtOrAfter(forkFeed(f.address), settle);
    if (!found) { log(`#${id} ${sym}: no round after settle yet`); continue; }
    const ringAt = Math.max(found.round.updatedAt + 30, await F.now());
    await F.setTime(ringAt);
    await F.write(F.KEEPER, MK, ABI.markets, "settle", [BigInt(id), found.round.roundId], `seed ring ${sym}`);
    const after = await F.call(MK, ABI.markets, "getMarket", [BigInt(id)]);
    log(`#${id} ${sym} rang with round ${found.round.roundId} (${new Date(found.round.updatedAt * 1000).toISOString()}), price ${Number(after.settlePrice) / 10 ** f.decimals}, ${after.state === 1 ? (after.outcomeYes ? "YES" : "NO") : "VOID"}`);
  }
  // winners on the NVDA, BTC and AAPL (refund) markets claim; the rest stay claimable
  for (const sym of ["NVDA", "BTC", "AAPL"]) {
    for (const s of F.STAKERS) {
      const c = await F.call(MK, ABI.markets, "claimable", [BigInt(ids[sym]), s]);
      if (c > 0n) await F.write(s, MK, ABI.markets, "claim", [BigInt(ids[sym])], `seed claim ${sym}`);
    }
  }
  const wall = Math.floor(Date.now() / 1000);
  await F.setTime(Math.max(wall, (await F.now()) + 1));
  log("seed done, fork clock back on wall time");
}
