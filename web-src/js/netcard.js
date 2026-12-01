// The live network card: mainnet block, gas and chain id as this server last read them.
import { $, api } from "./lib/site.js";
export async function netCard() {
  const tag = $("#nc-live");
  try {
    const n = await api("/network");
    $("#nc-block").textContent = n.block ? n.block.toLocaleString("en-US") : "not read";
    $("#nc-gas").textContent = n.gasWei ? (Number(n.gasWei) / 1e9).toFixed(4) + " gwei" : "not read";
    $("#nc-chain").textContent = n.chainId ?? "not read";
    $("#nc-at").textContent = n.updatedAt ? new Date(n.updatedAt * 1000).toISOString().slice(11, 19) + " UTC" : "not yet";
    $("#nc-src").textContent = `Mainnet, read by this server from ${n.source}.`;
    tag.textContent = n.live ? "Live" : "Stale";
    tag.classList.toggle("live", n.live);
  } catch { tag.textContent = "No answer"; tag.classList.remove("live"); }
}
