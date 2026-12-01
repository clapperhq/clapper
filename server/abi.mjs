// ABIs and bytecode from the Foundry build (contracts/out). Also written to web/abi.json for the browser and /docs.
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1")), "..");
const art = (name) => JSON.parse(fs.readFileSync(path.join(ROOT, "contracts", "out", `${name}.sol`, `${name}.json`), "utf8"));
const markets = art("ClapperMarkets");
const reserve = art("ClapperFeeReserve");

export const ABI = { markets: markets.abi, reserve: reserve.abi };
export const BYTECODE = { markets: markets.bytecode.object, reserve: reserve.bytecode.object };
export const DEPLOYED = { markets: markets.deployedBytecode, reserve: reserve.deployedBytecode };
export const FEED_ABI = [
  { type: "function", name: "latestRoundData", stateMutability: "view", inputs: [], outputs: [{ type: "uint80", name: "roundId" }, { type: "int256", name: "answer" }, { type: "uint256", name: "startedAt" }, { type: "uint256", name: "updatedAt" }, { type: "uint80", name: "answeredInRound" }] },
  { type: "function", name: "getRoundData", stateMutability: "view", inputs: [{ type: "uint80", name: "roundId" }], outputs: [{ type: "uint80", name: "roundId" }, { type: "int256", name: "answer" }, { type: "uint256", name: "startedAt" }, { type: "uint256", name: "updatedAt" }, { type: "uint80", name: "answeredInRound" }] },
  { type: "function", name: "phaseAggregators", stateMutability: "view", inputs: [{ type: "uint16" }], outputs: [{ type: "address" }] },
  { type: "function", name: "decimals", stateMutability: "view", inputs: [], outputs: [{ type: "uint8" }] },
];
export const ERC20_ABI = [
  { type: "function", name: "balanceOf", stateMutability: "view", inputs: [{ type: "address" }], outputs: [{ type: "uint256" }] },
  { type: "function", name: "allowance", stateMutability: "view", inputs: [{ type: "address" }, { type: "address" }], outputs: [{ type: "uint256" }] },
  { type: "function", name: "approve", stateMutability: "nonpayable", inputs: [{ type: "address" }, { type: "uint256" }], outputs: [{ type: "bool" }] },
];

/** solc standard JSON input rebuilt from the compiler metadata, what Sourcify and Blockscout take for verification. */
export function standardJson(name) {
  const meta = (name === "ClapperMarkets" ? markets : reserve).metadata, { compilationTarget, ...settings } = meta.settings;
  const sources = Object.fromEntries(Object.keys(meta.sources).map((p) => [p, { content: fs.readFileSync(path.join(ROOT, "contracts", p), "utf8") }]));
  return { language: "Solidity", sources, settings: { ...settings, outputSelection: { "*": { "*": ["abi", "evm.bytecode", "evm.deployedBytecode", "metadata"] } } } };
}

export function writeBrowserAbi() {
  const web = path.join(ROOT, "web");
  for (const d of ["abi", "source"]) fs.mkdirSync(path.join(web, d), { recursive: true });
  for (const [n, a] of [["ClapperMarkets", ABI.markets], ["ClapperFeeReserve", ABI.reserve]]) {
    fs.writeFileSync(path.join(web, "abi", n + ".json"), JSON.stringify(a, null, 2));
    fs.writeFileSync(path.join(web, "source", n + ".standard.json"), JSON.stringify(standardJson(n)));
  }
  for (const f of ["ClapperMarkets.sol", "ClapperFeeReserve.sol", "Interfaces.sol"]) fs.copyFileSync(path.join(ROOT, "contracts", "src", f), path.join(web, "source", f));
  fs.writeFileSync(path.join(ROOT, "web", "abi.json"), JSON.stringify({ ClapperMarkets: ABI.markets, ClapperFeeReserve: ABI.reserve, feed: FEED_ABI, erc20: ERC20_ABI }));
}
