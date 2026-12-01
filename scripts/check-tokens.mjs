// Reads USDG (decimals, symbol, EIP-2612 permit support) and the DEX router (factory, WETH9) on mainnet. Read-only.
import { encodeFunctionData, decodeFunctionResult, parseAbi } from "viem";
import { initRpc, rpc } from "../server/rpc.mjs";
const USDG = "0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168", ROUTER = "0xcaf681a66d020601342297493863e78c959e5cb2";
const ABI = parseAbi(["function decimals() view returns (uint8)", "function symbol() view returns (string)", "function name() view returns (string)",
  "function DOMAIN_SEPARATOR() view returns (bytes32)", "function nonces(address) view returns (uint256)", "function version() view returns (string)",
  "function factory() view returns (address)", "function WETH9() view returns (address)", "function totalSupply() view returns (uint256)"]);
await initRpc();
const c = async (to, fn, args = []) => { try { return decodeFunctionResult({ abi: ABI, functionName: fn, data: await rpc("eth_call", [{ to, data: encodeFunctionData({ abi: ABI, functionName: fn, args }) }, "latest"]) }); } catch (e) { return "ERR " + (e.message || e).slice(0, 60); } };
for (const fn of ["name", "symbol", "decimals", "totalSupply", "DOMAIN_SEPARATOR", "version"]) console.log("USDG", fn, String(await c(USDG, fn)));
console.log("USDG nonces(0x1)", String(await c(USDG, "nonces", ["0x0000000000000000000000000000000000000001"])));
console.log("USDG code bytes", ((await rpc("eth_getCode", [USDG, "latest"])).length - 2) / 2);
for (const fn of ["factory", "WETH9"]) console.log("ROUTER", fn, String(await c(ROUTER, fn)));
console.log("chainId", Number(await rpc("eth_chainId")));
