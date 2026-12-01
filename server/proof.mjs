// Everything a stranger needs to check a claim: numbers with their source, contract proof (deploy tx, bytecode match, feed
// per market), the settlement check (fork round against the same round on mainnet), buy and burn history, fork tx lookup.
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { decodeEventLog, encodeFunctionData, keccak256 } from "viem";
import { ABI, DEPLOYED, ERC20_ABI, FEED_ABI } from "./abi.mjs";
import { FEEDS, byAddress, feedReader, forkFeed } from "./feeds.mjs";
import * as F from "./fork.mjs";
import { aggOf, phaseOf } from "./rounds.mjs";
import { wouldBeYes } from "./payout.mjs";

const EXPLORER = "https://robinhoodchain.blockscout.com";
const OFFICIAL_RPC = "https://rpc.mainnet.chain.robinhood.com";
const usd = (v, dp = 2) => (Number(BigInt(v)) / 1e6).toLocaleString("en-US", { minimumFractionDigits: dp, maximumFractionDigits: dp });
const readJson = (p) => { try { return JSON.parse(fs.readFileSync(path.join(F.ROOT, p), "utf8")); } catch { return null; } };

/** lcov totals for the two contracts. */
export function coverage(file = path.join(F.ROOT, "contracts", "lcov.info")) {
  try {
    let use = false; const t = { LF: 0, LH: 0, BRF: 0, BRH: 0 };
    for (const l of fs.readFileSync(file, "utf8").split("\n")) {
      if (l.startsWith("SF:")) use = /src[\\/]Clapper/.test(l);
      const m = use && l.match(/^(LF|LH|BRF|BRH):(\d+)/);
      if (m) t[m[1]] += +m[2];
    }
    return { linesHit: t.LH, lines: t.LF, branchesHit: t.BRH, branches: t.BRF };
  } catch { return null; }
}

/** Runtime code on chain against the compiled artifact, with the immutable slots blanked in both. */
export function sameCode(onchain, artifact) {
  let a = onchain.slice(2).toLowerCase(), b = artifact.object.slice(2).toLowerCase();
  for (const refs of Object.values(artifact.immutableReferences || {})) for (const { start, length } of refs) {
    const z = "0".repeat(length * 2);
    a = a.slice(0, start * 2) + z + a.slice((start + length) * 2);
    b = b.slice(0, start * 2) + z + b.slice((start + length) * 2);
  }
  return a.length > 0 && a === b;
}

export function createProof({ indexer, prices, keeper, mainnetRpc, deployment, nowS, site }) {
  const dep = deployment(), MK = dep.ClapperMarkets.address, RS = dep.ClapperFeeReserve.address;
  const mk = (f, a) => F.call(MK, ABI.markets, f, a), rs = (f, a) => F.call(RS, ABI.reserve, f, a);
  let deployCache = null, chainCache = null, codeCache = null;

  const netLabel = () => (/fork/.test(dep.network) ? "Running on a mainnet fork until launch" : "Robinhood Chain mainnet");

  async function chain() {
    if (chainCache && Date.now() - chainCache.at < 1500) return chainCache.v;
    const block = Number(await F.rpc("eth_blockNumber"));
    const [count, settled, voided, fees, staked, feeds, feeBps, minStake, bal, burnedUsdg, burnedToken, token] = await Promise.all([
      mk("marketCount"), mk("settledCount"), mk("voidCount"), mk("totalFees"), mk("totalStaked"), mk("feedCount"), mk("FEE_BPS"), mk("MIN_STAKE"),
      F.call(F.USDG, ERC20_ABI, "balanceOf", [RS]), rs("totalUsdgBurned"), rs("totalTokenBurned"), rs("token"),
    ]);
    const v = { block, count, settled, voided, fees, staked, feeds, feeBps, minStake, bal, burnedUsdg, burnedToken, token };
    chainCache = { at: Date.now(), v };
    return v;
  }

  async function burns() {
    const from = (F.readForkState().forkBlock || 0) + 1;
    const logs = await F.rpc("eth_getLogs", [{ address: RS, fromBlock: "0x" + from.toString(16), toBlock: "latest" }]);
    const out = [];
    for (const l of logs) {
      let ev;
      try { ev = decodeEventLog({ abi: ABI.reserve, data: l.data, topics: l.topics }); } catch { continue; }
      if (ev.eventName !== "BoughtAndBurned") continue;
      out.push({ tx: l.transactionHash, link: "/api/v1/tx/" + l.transactionHash, block: Number(BigInt(l.blockNumber)), caller: ev.args.caller, usdgIn: ev.args.usdgIn.toString(), tokenOut: ev.args.tokenOut.toString() });
    }
    return out.reverse();
  }

  /** Every figure the pages print, its value, where it comes from and a link to check it. */
  async function numbers() {
    const c = await chain(), tests = readJson("config/test-report.json"), cov = coverage();
    const ms = indexer.markets().map((m) => indexer.publicMarket(m, nowS()));
    const live = ms.filter((m) => ["open", "locked", "due"].includes(m.phase)), sum = (l) => l.reduce((s, m) => s + BigInt(m.yesPool) + BigInt(m.noPool), 0n);
    const at = `Local fork, block ${c.block.toLocaleString("en-US")}.`;
    const fresh = Object.values(prices.live).filter((p) => Date.now() / 1000 - p.updatedAt < 26 * 3600).length;
    const call = (f, where = "ClapperMarkets") => `${where}.${f}() by eth_call. ${at}`;
    const n = (value, text, source, url) => ({ value: typeof value === "bigint" ? value.toString() : value, text: String(text), source, url });
    const open = ms.filter((m) => m.phase === "open").length;
    const o = {
      openMarkets: n(open, open, `Markets whose getMarket(id).state is OPEN and whose lock time is ahead. ${at}`, "/api/v1/markets?state=open"),
      stakedLive: n(sum(live), usd(sum(live), 0), `yesPool + noPool of every live market. Test USDG from fork accounts. ${at}`, "/api/v1/markets?state=live"),
      settled: n(c.settled, c.settled, call("settledCount"), "/api/v1/markets?state=settled"),
      voided: n(c.voided, c.voided, call("voidCount"), "/api/v1/markets?state=void"),
      markets: n(c.count, c.count, call("marketCount"), "/api/v1/markets"),
      stakedAll: n(c.staked, usd(c.staked, 0), call("totalStaked"), "/api/v1/stats"),
      fees: n(c.fees, usd(c.fees), call("totalFees"), "/api/v1/stats"),
      reserve: n(c.bal, usd(c.bal), `USDG.balanceOf(ClapperFeeReserve) by eth_call. ${at}`, "/api/v1/contracts"),
      burned: n(c.burnedUsdg, usd(c.burnedUsdg), call("totalUsdgBurned", "ClapperFeeReserve"), "/api/v1/burns"),
      feedsLive: n(fresh, `${fresh}/${FEEDS.feeds.length}`, "Feeds whose latestRoundData() on mainnet is under 26 hours old, out of the checked list.", "/api/v1/feeds"),
      feedCount: n(c.feeds, c.feeds, call("feedCount"), "/api/v1/feeds"),
      feePct: n(c.feeBps, `${Number(c.feeBps) / 100}%`, call("FEE_BPS"), "/api/v1/proof"),
      keeperLast: n(keeper.status().lastRun, keeper.status().lastRun ? new Date(keeper.status().lastRun * 1000).toISOString().slice(11, 19) + " UTC" : "not yet", "Keeper heartbeat of this server.", "/status"),
    };
    if (cov) o.coverage = n(cov.linesHit / cov.lines, `${cov.linesHit}/${cov.lines} lines, ${cov.branchesHit}/${cov.branches} branches`, "forge coverage, contracts/lcov.info, the two Clapper contracts.", "/api/v1/tests");
    if (tests) {
      for (const k of ["forge", "npm", "outsider"]) if (tests[k]) o[k + "Passed"] = n(tests[k].passed, tests[k].passed, `${tests[k].command}, ${tests[k].passed} passed and ${tests[k].failed} failed on ${tests[k].at.slice(0, 16).replace("T", " ")} UTC.`, "/api/v1/tests");
    }
    return o;
  }

  /** The deploy transactions on the current fork. A fork refresh replays them, so the recorded hash can go stale. */
  async function deployTxs() {
    const forkBlock = F.readForkState().forkBlock || 0;
    if (deployCache?.forkBlock === forkBlock) return deployCache.v;
    const want = { [MK.toLowerCase()]: "ClapperMarkets", [RS.toLowerCase()]: "ClapperFeeReserve" }, v = {};
    for (const [a, name] of Object.entries(want)) {
      const r = await F.rpc("eth_getTransactionReceipt", [dep[name].tx]).catch(() => null);
      if (r?.contractAddress?.toLowerCase() === a) v[name] = { tx: r.transactionHash, block: Number(BigInt(r.blockNumber)) };
    }
    const head = Number(await F.rpc("eth_blockNumber"));
    for (let b = forkBlock + 1; b <= Math.min(head, forkBlock + 60) && Object.keys(v).length < 2; b++) {
      const blk = await F.rpc("eth_getBlockByNumber", ["0x" + b.toString(16), true]);
      for (const t of blk?.transactions || []) if (!t.to) {
        const r = await F.rpc("eth_getTransactionReceipt", [t.hash]);
        const name = want[r?.contractAddress?.toLowerCase()];
        if (name) v[name] = { tx: t.hash, block: b };
      }
    }
    if (Object.keys(v).length === 2) deployCache = { forkBlock, v };
    return v;
  }
  async function codes() {
    if (codeCache) return codeCache;
    const [a, b] = await Promise.all([F.rpc("eth_getCode", [MK, "latest"]), F.rpc("eth_getCode", [RS, "latest"])]);
    const one = (code, art) => ({ bytes: (code.length - 2) / 2, keccak256: keccak256(code), matchesSource: sameCode(code, art) });
    return (codeCache = { ClapperMarkets: one(a, DEPLOYED.markets), ClapperFeeReserve: one(b, DEPLOYED.reserve) });
  }
  const sha = (p) => { try { return createHash("sha256").update(fs.readFileSync(path.join(F.ROOT, p))).digest("hex"); } catch { return null; } };

  async function proof(origin) {
    const [c, tx, code] = await Promise.all([chain(), deployTxs(), codes()]), main = readJson("config/mainnet.json");
    const one = (name, file) => ({
      address: dep[name].address, deployTx: tx[name]?.tx || null, deployBlock: tx[name]?.block || null, deployTxLink: tx[name] ? `${origin}/api/v1/tx/${tx[name].tx}` : null,
      network: "local fork of chain 4663, not visible on Blockscout",
      source: `${origin}/source/${file}`, sourceSha256: sha("contracts/src/" + file), abi: `${origin}/abi/${name}.json`, standardJson: `${origin}/source/${name}.standard.json`, runtimeCode: code[name],
      mainnet: main?.[name] ? { address: main[name].address, deployTx: main[name].tx, verifiedSource: `${EXPLORER}/address/${main[name].address}?tab=contract` } : null,
    });
    return {
      label: netLabel(), live: !!main, chainId: 4663, explorer: EXPLORER, forkBlock: F.readForkState().forkBlock, block: c.block,
      contracts: { ClapperMarkets: one("ClapperMarkets", "ClapperMarkets.sol"), ClapperFeeReserve: one("ClapperFeeReserve", "ClapperFeeReserve.sol") },
      mainnetDependencies: { USDG: `${EXPLORER}/address/${dep.usdg}`, uniswapRouter: `${EXPLORER}/address/${dep.router}` },
      token: { symbol: "CLAPPER", address: site.get().ca || null, reserveToken: /^0x0+$/.test(c.token) ? null : c.token },
      keeper: { address: dep.keeper, note: "holds no role in the contracts; createMarket, settle and voidStale are open to anyone" },
      adminPower: "none over staked USDG: no owner, pause, upgrade or withdraw function. The deployer can call ClapperFeeReserve.setToken one time.",
      compiler: { solc: "0.8.28", optimizerRuns: 200, evmVersion: "cancun" },
      totals: { markets: Number(c.count), settled: Number(c.settled), voided: Number(c.voided), feesUsdg: c.fees.toString(), stakedUsdg: c.staked.toString(), usdgBurned: c.burnedUsdg.toString(), funds: "test USDG written to fork accounts" },
      feeds: FEEDS.feeds.map((f) => ({ symbol: f.symbol, address: f.address, explorer: f.explorer })),
      markets: indexer.markets().map((m) => ({ id: m.id, symbol: m.feed.symbol, chainlinkFeed: m.feed.address, feedExplorer: m.feed.explorer, state: m.chainState, createTx: m.createdTx, settleRound: m.settleRound === "0" ? null : m.settleRound, settleTx: m.settleTx, verify: `${origin}/verify?id=${m.id}` })),
      checkIt: { page: `${origin}/verify`, sources: `${origin}/api/v1/sources`, tests: `${origin}/api/v1/tests` },
      notDone: ["contracts are not on mainnet", "no outside audit", "$CLAPPER is not launched unless token.address is set"].filter((x, i) => !(i === 0 && main) && !(i === 2 && site.get().ca)),
    };
  }

  /** One settlement re-read from scratch. The same round is read on the fork and on mainnet. */
  async function settlement(id) {
    const m = indexer.market(id);
    if (!m) return null;
    const base = { id: m.id, question: m.question, rule: m.rule, state: m.chainState, voidReason: m.voidReason, chainlinkFeed: m.feed.address, feedExplorer: m.feed.explorer, lockTime: m.lockTime, settleTime: m.settleTime, createTx: m.createdTx, settleTx: m.settleTx, contract: MK };
    if (m.chainState !== "SETTLED") return { ...base, checkable: false };
    const rid = BigInt(m.settleRound);
    const prev = async (feed) => (aggOf(rid) > 1n ? feed.round(rid - 1n) : phaseOf(rid) > 1 ? feed.prevPhaseLatest(phaseOf(rid) - 1) : null);
    const fork = forkFeed(m.feed.address), main = feedReader(m.feed.address, mainnetRpc);
    const [fr, fp] = await Promise.all([fork.round(rid), prev(fork)]);
    const [mr, mp] = await Promise.all([main.round(rid), prev(main)]).catch(() => [null, null]);
    const shape = (r) => r && { roundId: r.roundId.toString(), answer: r.answer.toString(), updatedAt: r.updatedAt };
    const pool = BigInt(m.yesPool) + BigInt(m.noPool), fee = (pool * (await mk("FEE_BPS"))) / 10000n;
    const yes = wouldBeYes(m.kindId, m.a, m.b, m.settlePrice);
    const data = encodeFunctionData({ abi: FEED_ABI, functionName: "getRoundData", args: [rid] });
    const checks = [
      { name: "The round on the fork equals the round on mainnet", pass: mr ? !!fr && fr.answer === mr.answer && fr.updatedAt === mr.updatedAt : null },
      { name: "The stored price is that round's answer", pass: !!fr && fr.answer.toString() === m.settlePrice },
      { name: "The round was published at or after settle time", pass: !!fr && fr.updatedAt >= m.settleTime },
      { name: "The round before it was published before settle time", pass: fp ? fp.updatedAt < m.settleTime : aggOf(rid) === 1n && phaseOf(rid) === 1 },
      { name: "The outcome follows from the rule and the price", pass: yes === m.outcomeYes },
      { name: "The payout pool is both pools minus the fee", pass: (pool - fee).toString() === m.payoutPool },
    ];
    return {
      ...base, checkable: true, settleRound: m.settleRound, outcomeYes: m.outcomeYes, settlePrice: m.settlePrice, decimals: m.feed.decimals, pool: pool.toString(), fee: fee.toString(), payoutPool: m.payoutPool,
      rounds: { fork: shape(fr), forkPrevious: shape(fp), mainnet: shape(mr), mainnetPrevious: shape(mp) },
      checks, pass: checks.every((c) => c.pass !== false), mainnetRead: !!mr,
      askMainnetYourself: `curl -s ${OFFICIAL_RPC} -H 'content-type: application/json' -d '${JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_call", params: [{ to: m.feed.address, data }, "latest"] })}'`,
      mainnetMirror: "https://robinhood-rpc.publicnode.com",
    };
  }

  async function tx(hash) {
    const [t, r] = await Promise.all([F.rpc("eth_getTransactionByHash", [hash]), F.rpc("eth_getTransactionReceipt", [hash])]);
    if (!t || !r) return null;
    const names = { [MK.toLowerCase()]: ["ClapperMarkets", ABI.markets], [RS.toLowerCase()]: ["ClapperFeeReserve", ABI.reserve], [F.USDG.toLowerCase()]: ["USDG", null] };
    return {
      network: "local fork of chain 4663, this hash is not on Blockscout", hash, block: Number(BigInt(r.blockNumber)), status: r.status === "0x1" ? "success" : "reverted", from: t.from, to: t.to, toName: names[t.to?.toLowerCase()]?.[0] || null, created: r.contractAddress, gasUsed: Number(BigInt(r.gasUsed)),
      events: r.logs.map((l) => {
        const [name, abi] = names[l.address.toLowerCase()] || [null, null];
        try { const e = decodeEventLog({ abi, data: l.data, topics: l.topics }); return { contract: name, event: e.eventName, args: JSON.parse(JSON.stringify(e.args, (k, v) => (typeof v === "bigint" ? v.toString() : v))) }; } catch { return { contract: name || l.address, topics: l.topics, data: l.data }; }
      }),
    };
  }

  function lastSettlement() {
    const m = indexer.markets().filter((x) => x.chainState === "SETTLED").sort((a, b) => b.settledAtBlockTime - a.settledAtBlockTime || b.id - a.id)[0];
    return m ? { id: m.id, question: m.question, outcomeYes: m.outcomeYes, round: m.settleRound, updatedAt: m.settleUpdatedAt, price: m.settlePrice, decimals: m.feed.decimals, symbol: m.feed.symbol, feedExplorer: m.feed.explorer, tx: m.settleTx, at: m.settledAtBlockTime, settler: m.settler } : null;
  }
  const tests = () => ({ ...(readJson("config/test-report.json") || { note: "not recorded yet" }), coverage: coverage() });
  const positionsOf = () => new Set(indexer.markets().flatMap((m) => [...m.stakers])).size;

  return { chain, numbers, proof, settlement, tx, burns, lastSettlement, tests, netLabel, accounts: positionsOf, byAddress };
}
