// Stakes test USDG from the five fork accounts on a few open markets, so the local fork shows live pools. Fork only:
// server/fork.mjs refuses any RPC that is not local. Skips markets that already hold stakes. node scripts/seed-live.mjs
import * as F from "../server/fork.mjs";
import { ABI, ERC20_ABI } from "../server/abi.mjs";
import { encodeFunctionData } from "viem";

const base = process.env.BASE || "http://127.0.0.1:5360";
const open = (await (await fetch(base + "/api/v1/markets?state=open")).json()).data;
const PLAN = { "NVDA ABOVE": [140, 95, 60, 210, 35], "BTC ABOVE": [90, 160, 75, 40], "TSLA ABOVE": [80, 45, 120], "BTC RANGE": [60, 85, 40], "QQQ ABOVE": [55, 70, 30], "NVDA MOVE_UP": [100, 130, 25], "META ABOVE": [40, 65], "PLTR ABOVE": [75, 50, 45], "GLD ABOVE": [30, 45] };
const approve = [{ type: "function", name: "approve", stateMutability: "nonpayable", inputs: [{ type: "address" }, { type: "uint256" }], outputs: [{ type: "bool" }] }];
const mk = F.deployment().ClapperMarkets.address;
for (const [k, amounts] of Object.entries(PLAN)) {
  const [symbol, kind] = k.split(" ");
  const m = open.find((x) => x.feed.symbol === symbol && x.kind === kind);
  if (!m || m.yesPool !== "0" || m.noPool !== "0") { console.log("skip", k); continue; }
  for (const [i, usd] of amounts.entries()) {
    const who = F.STAKERS[(i + m.id) % F.STAKERS.length], amt = BigInt(usd) * 1_000_000n;
    if ((await F.call(F.USDG, ERC20_ABI, "balanceOf", [who])) < amt) await F.faucet(who, 1_000_000_000n, 10n ** 18n);
    await F.send(who, F.USDG, encodeFunctionData({ abi: approve, functionName: "approve", args: [mk, amt] }), { label: "seed-live approve" });
    await F.write(who, mk, ABI.markets, "stake", [BigInt(m.id), i % 2 === 0, amt], `seed-live stake #${m.id}`);
  }
  console.log("staked", k, "#" + m.id);
}
