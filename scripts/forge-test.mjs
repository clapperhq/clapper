// forge test with the mainnet-fork tests switched on. Uses the read-only proxy from `npm run fork` (:8561).
import { tool } from "./tool.mjs";
import { spawnSync } from "node:child_process";
const FORK_RPC = process.env.FORK_RPC || "http://127.0.0.1:8561";
const up = await fetch(FORK_RPC, { method: "POST", body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_chainId", params: [] }) }).then((r) => r.ok, () => false);
if (!up) console.log("No proxy on " + FORK_RPC + ": the 3 mainnet-fork tests will be reported as skipped. Start `npm run fork` for all 61.");
const r = spawnSync(tool("forge"), ["test", ...process.argv.slice(2)], { cwd: new URL("../contracts", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1"), env: { ...process.env, ...(up ? { FORK_RPC } : {}) }, stdio: "inherit" });
process.exit(r.status ?? 1);
