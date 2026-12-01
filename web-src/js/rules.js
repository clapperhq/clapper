import { $, $$, boot, usdg, utc, short } from "./lib/site.js";
import { abis, contracts, read } from "./lib/chain.js";

boot();
const hours = (s) => (s % 86400n === 0n ? `${s / 86400n} days` : `${s / 3600n} hour${s === 3600n ? "" : "s"}`);
(async () => {
  await new Promise((r) => setTimeout(r, 200)); // let the page paint first
  try {
    const [A, C] = await Promise.all([abis(), contracts()]);
    const mk = C.ClapperMarkets.address, rs = C.ClapperFeeReserve.address;
    const M = (f) => read(mk, A.ClapperMarkets, f);
    const [feeds, min, max, stake, fee, stale, bal, token] = await Promise.all([M("feedCount"), M("MIN_DURATION"), M("MAX_DURATION"), M("MIN_STAKE"), M("FEE_BPS"), M("STALE_WINDOW"), read(C.usdg, A.erc20, "balanceOf", [rs]), read(rs, A.ClapperFeeReserve, "token")]);
    const v = { feeds, min: hours(min), max: hours(max), stake: usdg(stake), fee: `${Number(fee) / 100}%`, stale: hours(stale), reserve: usdg(bal), token: /^0x0+$/.test(token) ? "not set" : token };
    $$("[data-r]").forEach((e) => (e.textContent = v[e.dataset.r]));
    $("#r-state").textContent = `Read from ${short(mk)} and ${short(rs)} on the local fork, ${utc(Date.now() / 1000)}`;
  } catch (e) { $("#r-state").textContent = "Could not read the contracts: " + e.message; }
})();
