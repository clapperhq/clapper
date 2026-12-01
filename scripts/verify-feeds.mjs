// Reads every candidate Chainlink feed on Robinhood Chain mainnet (description, decimals, latestRoundData,
// phaseId, previous round) and writes only the feeds that answer to config/feeds.json.
// Candidates come from Chainlink's public feed directory (config/chainlink-directory.json), filtered to our set.
import fs from "node:fs";
import { encodeFunctionData, decodeFunctionResult, parseAbi } from "viem";
import { initRpc, rpc } from "../server/rpc.mjs";

const ABI = parseAbi([
  "function description() view returns (string)",
  "function decimals() view returns (uint8)",
  "function latestRoundData() view returns (uint80,int256,uint256,uint256,uint80)",
  "function getRoundData(uint80) view returns (uint80,int256,uint256,uint256,uint80)",
  "function phaseId() view returns (uint16)",
]);
const EXPLORER = "https://robinhoodchain.blockscout.com/address/";

// symbol -> [asset class, directory name]
const WANT = {
  BTC: ["crypto", "BTC / USD"], ETH: ["crypto", "ETH / USD"], LINK: ["crypto", "LINK / USD"],
  SPY: ["etf", "Robinhood SPY / USD"], QQQ: ["etf", "Robinhood QQQ / USD"], GLD: ["etf", "GLD / USD"],
  SLV: ["etf", "Robinhood SLV / USD"], USO: ["etf", "Robinhood USO / USD"], EWY: ["etf", "Robinhood EWY / USD"],
  NVDA: ["stock", "Robinhood NVDA / USD"], TSLA: ["stock", "Robinhood TSLA / USD"], AAPL: ["stock", "Robinhood AAPL / USD"],
  MSFT: ["stock", "Robinhood MSFT / USD"], AMZN: ["stock", "Robinhood AMZN / USD"], META: ["stock", "Robinhood META / USD"],
  GOOGL: ["stock", "Robinhood GOOGL / USD"], AMD: ["stock", "Robinhood AMD / USD"], COIN: ["stock", "Robinhood COIN / USD"],
  MSTR: ["stock", "Robinhood MSTR / USD"], PLTR: ["stock", "Robinhood PLTR / USD"],
};

const call = async (to, functionName, args = []) => decodeFunctionResult({
  abi: ABI, functionName,
  data: await rpc("eth_call", [{ to, data: encodeFunctionData({ abi: ABI, functionName, args }) }, "latest"]),
});

await initRpc();
const dir = JSON.parse(fs.readFileSync(new URL("../config/chainlink-directory.json", import.meta.url)));
const block = Number(await rpc("eth_blockNumber"));
const out = [];
const rejected = [];
for (const [symbol, [asset, name]] of Object.entries(WANT)) {
  const entry = dir.find((d) => d.name === name);
  if (!entry) { rejected.push({ symbol, reason: "not in directory" }); continue; }
  const address = entry.proxyAddress;
  try {
    const description = await call(address, "description");
    const decimals = Number(await call(address, "decimals"));
    const [roundId, answer, , updatedAt] = await call(address, "latestRoundData");
    const phaseId = Number(await call(address, "phaseId"));
    if (answer <= 0n || updatedAt === 0n) throw new Error("no answer");
    const aggRound = roundId & ((1n << 64n) - 1n);
    let prevUpdatedAt = null;
    if (aggRound > 1n) prevUpdatedAt = Number((await call(address, "getRoundData", [roundId - 1n]))[3]);
    out.push({
      symbol, asset, name: entry.assetName || symbol, description, address, decimals, phaseId,
      hours: asset === "crypto" ? "24/7" : "us_equities",
      check: { block, roundId: roundId.toString(), answer: answer.toString(), price: Number(answer) / 10 ** decimals,
        updatedAt: Number(updatedAt), prevUpdatedAt },
      explorer: EXPLORER + address,
    });
    console.log("ok ", symbol.padEnd(5), description.padEnd(24), (Number(answer) / 10 ** decimals).toFixed(2).padStart(10),
      new Date(Number(updatedAt) * 1000).toISOString(), "phase", phaseId);
  } catch (e) {
    rejected.push({ symbol, address, reason: String(e.shortMessage || e.message).slice(0, 120) });
    console.log("FAIL", symbol, address, e.message);
  }
}
fs.writeFileSync(new URL("../config/feeds.json", import.meta.url), JSON.stringify({
  chainId: 4663, verifiedAt: new Date().toISOString(), block, source: "Chainlink feed directory (feeds-robinhood-mainnet.json), every entry read on chain",
  feeds: out, rejected,
}, null, 2));
console.log(`\n${out.length} feeds verified at block ${block}, ${rejected.length} rejected`);
