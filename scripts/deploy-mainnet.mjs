// Mainnet deploy plan for Robinhood Chain (4663). By default it only reads: checks, gas estimate in ETH and USD, and the
// verification commands. It sends a transaction only with all three of: --broadcast, DEPLOY_PRIVATE_KEY in the
// environment, and CONFIRM_MAINNET_DEPLOY="deploy clapper to 4663". Deploying is the owner's decision.
//   node scripts/deploy-mainnet.mjs              plan
import fs from "node:fs";
import path from "node:path";
import { createWalletClient, custom, encodeDeployData, formatEther } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { ABI, BYTECODE, ERC20_ABI, DEPLOYED, FEED_ABI } from "../server/abi.mjs";
import { FEEDS, bySymbol, feedReader } from "../server/feeds.mjs";
import { initRpc, rpc } from "../server/rpc.mjs";
import { sameCode } from "../server/proof.mjs";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1")), "..");
const USDG = "0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168", ROUTER = "0xCaf681a66D020601342297493863E78C959E5cb2";
const OUT = path.join(ROOT, "config", "mainnet.json");
const PROBE = "0x00000000000000000000000000000000c1a99e01";
const broadcast = process.argv.includes("--broadcast");
let bad = 0;
const check = (name, ok, note = "") => { if (!ok) bad++; console.log(`${ok ? "ok  " : "FAIL"} ${name}${note ? "  " + note : ""}`); };

await initRpc();
const chainId = Number(await rpc("eth_chainId"));
check("chain id is 4663", chainId === 4663, String(chainId));
check("not deployed before (config/mainnet.json absent)", !fs.existsSync(OUT));
for (const [n, a] of [["USDG", USDG], ["Uniswap v3 SwapRouter02", ROUTER]]) check(`${n} has code`, (await rpc("eth_getCode", [a, "latest"])).length > 2, a);
const feeds = FEEDS.feeds.map((f) => f.address);
const seen = await Promise.all(FEEDS.feeds.map((f) => feedReader(f.address, rpc).latest().catch(() => null)));
check("every feed answers latestRoundData", seen.every((r) => r && r.answer > 0n), `${seen.filter(Boolean).length} of ${feeds.length}`);
const fork = JSON.parse(fs.readFileSync(path.join(ROOT, "config", "fork.json"), "utf8"));
check("feed list equals the one tested on the fork", JSON.stringify(fork.feeds.map((x) => x.toLowerCase()).sort()) === JSON.stringify(feeds.map((x) => x.toLowerCase()).sort()));
const tests = fs.existsSync(path.join(ROOT, "config", "test-report.json")) ? JSON.parse(fs.readFileSync(path.join(ROOT, "config", "test-report.json"), "utf8")) : {};
check("forge tests recorded and green", tests.forge?.passed > 0 && tests.forge?.failed === 0 && !tests.forge?.skipped, tests.forge ? `${tests.forge.passed} passed on ${tests.forge.at}` : "run node scripts/record-tests.mjs");

const key = broadcast ? process.env.DEPLOY_PRIVATE_KEY : null, account = key ? privateKeyToAccount(key) : null, from = account?.address || PROBE;
const d1 = encodeDeployData({ abi: ABI.reserve, bytecode: BYTECODE.reserve, args: [USDG, ROUTER] });
const d2 = (reserve) => encodeDeployData({ abi: ABI.markets, bytecode: BYTECODE.markets, args: [USDG, reserve, feeds] });
const est = (data) => rpc("eth_estimateGas", [{ from, data }]).then(BigInt);
const [g1, g2, price] = [await est(d1), await est(d2(PROBE)), BigInt(await rpc("eth_gasPrice"))];
const ethFeed = bySymbol.ETH, eth = Number((await feedReader(ethFeed.address, rpc).latest()).answer) / 10 ** ethFeed.decimals;
const cost = (g) => `${formatEther(g * price)} ETH, ${(Number(formatEther(g * price)) * eth).toFixed(4)} USD`;
console.log(`\nGas price ${Number(price) / 1e9} gwei. ETH ${eth} USD from the Chainlink ETH feed on chain 4663.`);
console.log(`ClapperFeeReserve  ${g1} gas  ${cost(g1)}`);
console.log(`ClapperMarkets     ${g2} gas  ${cost(g2)}`);
console.log(`Total              ${g1 + g2} gas  ${cost(g1 + g2)}`);
console.log("Fund the deployer with three times the total. The estimate includes the L1 data share of this block and moves with it.");

const verify = (r, m) => {
  const one = (a, n, args) => `forge verify-contract ${a} src/${n}.sol:${n} --chain 4663 --root contracts --compiler-version 0.8.28 --num-of-optimizations 200 --evm-version cancun --constructor-args ${args}`;
  const a1 = d1.slice(BYTECODE.reserve.length), a2 = d2(r).slice(BYTECODE.markets.length);
  return [one(r, "ClapperFeeReserve", "0x" + a1), one(m, "ClapperMarkets", "0x" + a2)].flatMap((c) => [`${c} --verifier sourcify`, `${c} --verifier blockscout --verifier-url https://robinhoodchain.blockscout.com/api/`]).join("\n\n");
};
if (!broadcast) {
  console.log(`\nChecklist
 1. Owner decides to deploy. Outside audit, or the owner accepts going without one and the site keeps saying so.
 2. npm test, npm run test:forge, npm run outsider, then node scripts/record-tests.mjs.
 3. A fresh deployer wallet, funded. It can call ClapperFeeReserve.setToken one time and nothing else.
 4. A separate keeper wallet, funded for gas. It holds no role. server/fork.mjs sends from impersonated fork accounts only, so a mainnet keeper signer still has to be written.
 5. Run this script with --broadcast. It deploys the reserve, then the markets, compares runtime code with the build and writes config/mainnet.json.
 6. Verify both contracts with the commands below.
 7. Point the API and /rpc at mainnet (today they read the fork), restart, read /api/v1/proof and check that the label changed.
 8. After the token launch: setToken once, with a Uniswap v3 path that has liquidity. It cannot be changed afterwards. Simulate buyAndBurn with eth_call first.`);
  console.log(`\nVerification, with the addresses filled in after the deploy:\n\n${verify("0x1111111111111111111111111111111111111111", "0x2222222222222222222222222222222222222222").replaceAll("0x1111111111111111111111111111111111111111", "<reserve>").replaceAll("0x2222222222222222222222222222222222222222", "<markets>").replaceAll("1".repeat(40), "<reserve without 0x>")}`);
  console.log(`\n${bad ? bad + " checks failed." : "All checks pass."} Nothing was sent.`);
  process.exit(bad ? 1 : 0);
}

// ------------------------------------------------------------------ broadcast
if (bad) { console.error("Checks failed, not sending."); process.exit(1); }
if (!account || process.env.CONFIRM_MAINNET_DEPLOY !== "deploy clapper to 4663") { console.error('Not sending: set DEPLOY_PRIVATE_KEY and CONFIRM_MAINNET_DEPLOY="deploy clapper to 4663".'); process.exit(1); }
const need = (g1 + g2) * price * 2n;
if (BigInt(await rpc("eth_getBalance", [from, "latest"])) < need) { console.error(`Not sending: ${from} needs ${formatEther(need)} ETH.`); process.exit(1); }
const chain = { id: 4663, name: "Robinhood Chain", nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 }, rpcUrls: { default: { http: [] } } };
const wallet = createWalletClient({ account, chain, transport: custom({ request: ({ method, params }) => rpc(method, params) }) });
async function deploy(name, data, gas, art) {
  const hash = await wallet.sendTransaction({ data, gas: (gas * 13n) / 10n });
  console.log(`${name} sent ${hash}`);
  for (let i = 0; i < 120; i++) {
    const r = await rpc("eth_getTransactionReceipt", [hash]);
    if (r) {
      if (r.status !== "0x1") throw new Error(`${name} reverted`);
      if (!sameCode(await rpc("eth_getCode", [r.contractAddress, "latest"]), art)) throw new Error(`${name}: code on chain differs from the build`);
      console.log(`${name} ${r.contractAddress}`);
      return { address: r.contractAddress, tx: hash, block: Number(BigInt(r.blockNumber)) };
    }
    await new Promise((t) => setTimeout(t, 1000));
  }
  throw new Error(`${name}: no receipt yet for ${hash}`);
}
const reserve = await deploy("ClapperFeeReserve", d1, g1, DEPLOYED.reserve);
const markets = await deploy("ClapperMarkets", d2(reserve.address), g2, DEPLOYED.markets);
fs.writeFileSync(OUT, JSON.stringify({ chainId: 4663, deployer: from, ClapperFeeReserve: reserve, ClapperMarkets: markets }, null, 2));
console.log(`\nWritten to config/mainnet.json. Verify with:\n\n${verify(reserve.address, markets.address)}`);
