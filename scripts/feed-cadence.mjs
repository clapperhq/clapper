// For each verified feed: delay between each of the last 5 settle times (US closes or 00:00 UTC) and the first
// Chainlink round at/after it, read on mainnet. Writes cadence into config/feeds.json; feeds whose first round came
// within 6 h every time are marked dailyEligible.
import fs from "node:fs";
import { initRpc, rpc } from "../server/rpc.mjs";
import { feedReader } from "../server/feeds.mjs";
import { findFirstRoundAtOrAfter } from "../server/rounds.mjs";
import { prevUsClose, DAY } from "../server/schedule.mjs";

await initRpc();
const file = new URL("../config/feeds.json", import.meta.url);
const cfg = JSON.parse(fs.readFileSync(file));
const nowS = Math.floor(Date.now() / 1000);
async function check(f) {
  const r = feedReader(f.address, rpc);
  const closes = [];
  let t = nowS - 2 * 3600;
  for (let i = 0; i < 5; i++) {
    const c = f.hours === "24/7" ? Math.floor(t / DAY) * DAY : prevUsClose(t);
    closes.push(c);
    t = c - 60;
  }
  const delays = await Promise.all(closes.map(async (c) => {
    const found = await findFirstRoundAtOrAfter(r, c);
    return found ? found.round.updatedAt - c : null;
  }));
  const ok = delays.every((d) => d !== null && d <= 6 * 3600);
  f.cadence = { checkedAt: new Date().toISOString(), closes: closes.map((c) => new Date(c * 1000).toISOString()), firstRoundDelaySec: delays };
  f.dailyEligible = ok;
  console.log(f.symbol.padEnd(5), ok ? "eligible" : "SPARSE  ", delays.map((d) => (d === null ? "none" : Math.round(d / 60) + "m")).join(" "));
}
for (let i = 0; i < cfg.feeds.length; i += 5) await Promise.all(cfg.feeds.slice(i, i + 5).map(check));
fs.writeFileSync(file, JSON.stringify(cfg, null, 2));
