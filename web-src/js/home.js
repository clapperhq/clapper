import { $, $$, api, boot, esc, usdg, price, fmtNum, utc, until, short, reduced, events, EXPLORER } from "./lib/site.js";
import { KIND, chip, curated, marketRow, oddsPair, plainQ, poolBar, poolOf, skeleton, spark, strikeOf, ticker, tickerSrc, usd, when } from "./lib/ui.js";

import { netCard } from "./netcard.js";
boot();
const nowS = () => Math.floor(Date.now() / 1000);
let markets = [], feeds = {};
$("#ring-list").innerHTML = skeleton(6);

// ---------------------------------------------------------------- the orb (lazy, desktop + capable devices only)
let orb = null;
const canGL = () => !reduced && !navigator.connection?.saveData && (navigator.hardwareConcurrency || 8) > 4 && matchMedia("(min-width: 1024px) and (pointer: fine)").matches && !!window.WebGLRenderingContext && "transferControlToOffscreen" in HTMLCanvasElement.prototype;
const splitLabel = (v) => { $("#stage").setAttribute("aria-pressed", String(v)); if (!orb) $("#stage img").src = v ? "/img/orb-split.webp" : "/img/orb-whole.webp"; };
function loadOrb() {
  if (!canGL()) {
    // still image: a tap swaps between the two poses, so the orb still splits
    let v = false;
    const flip = () => splitLabel((v = !v));
    $("#stage").addEventListener("click", flip);
    $("#stage").addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); flip(); } });
    return;
  }
  let pct = -1;
  const onScroll = () => { const p = Math.round((scrollY / Math.max(1, document.documentElement.scrollHeight - innerHeight)) * 100); if (p !== pct) $("#hud-s").textContent = String((pct = p)).padStart(3, "0") + "%"; };
  import("./orb.js").then(({ createOrb }) => createOrb($$(".orb-a"), { onSplit: splitLabel, onScroll })).then((o) => { orb = o; $("#hud").classList.add("on"); shareOrb(); }).catch(() => {});
}
addEventListener("load", () => ("requestIdleCallback" in window ? requestIdleCallback(loadOrb, { timeout: 2500 }) : setTimeout(loadOrb, 1200)));
function pulse() {
  orb?.pulse();
  const r = document.createElement("span");
  r.className = "ripple";
  $("#stage").appendChild(r);
  setTimeout(() => r.remove(), 2600);
}

// ---------------------------------------------------------------- price tape
const tapeItems = () => Object.values(feeds).filter((f) => f.live);
function tape() {
  const c = (v) => (v == null ? "" : `${v >= 0 ? "+" : "\u2212"}${Math.abs(v * 100).toFixed(2)}%`);
  const items = tapeItems().map((f) => `<span class="tape-item">${ticker(f.symbol, 18)}<b>${esc(f.symbol)}</b><span>${fmtNum(f.live.price)}</span><span>${c(f.live.change24h)}</span></span>`).join("");
  $("#tape").innerHTML = items + items;
}

// ---------------------------------------------------------------- stats
async function stats() {
  const s = await api("/stats");
  $("#st-open").textContent = s.openMarkets;
  $("#st-staked").textContent = usdg(s.usdgStakedLive, 0);
  $("#st-settled").textContent = s.settled;
  $("#st-feeds").textContent = `${s.feedsLive}/${s.feedsVerified}`;
}

// ---------------------------------------------------------------- hero: one real open market, its pools drive the orb
let sideM = null;
const strikeText = (m) => strikeOf(m).text;
function shareOrb() { if (sideM && orb) orb.share(sideM.odds.yesProb ?? 0.5); }
function renderSide() {
  const m = sideM;
  if (!m) { $("#sd-title").textContent = "No open market right now. The keeper opens the next ones within a minute."; return; }
  $("#sd-title").innerHTML = `<a href="/market/${m.id}">${esc(plainQ(m))}</a> Market #${m.id} on the local fork.`;
  $("#sd-kind").textContent = `${m.feed.symbol} ${KIND[m.kind].toLowerCase()}`;
  $("#sd-strike").textContent = strikeText(m);
  $("#sd-yes").textContent = usdg(m.yesPool) + " USDG";
  $("#sd-no").textContent = usdg(m.noPool) + " USDG";
  const l = feeds[m.feed.symbol]?.live;
  $("#sd-px").textContent = l ? usd(l.price) : "no price";
  $("#hud-q").textContent = m.title;
  const y = m.odds.yesProb;
  $("#hud-y").textContent = y == null ? "YES 0" : `YES ${(y * 100).toFixed(1)}%`;
  $("#hud-n").textContent = y == null ? "NO 0" : `NO ${(100 - y * 100).toFixed(1)}%`;
  shareOrb();
}
setInterval(() => {
  if (document.hidden) return;
  if (sideM) $("#sd-lock").textContent = until(sideM.lockTime);
  $$("[data-until]").forEach((el) => (el.textContent = until(+el.dataset.until)));
}, 1000);

// ---------------------------------------------------------------- orbit: one dot per asset, three rings
const RING = { crypto: [290, 160, 0.55], etf: [425, 250, 0.2], stock: [560, 335, 0.1] };
// on a phone the rings stand upright, so dots and labels keep a readable size
const TALL = { crypto: [200, 300], etf: [375, 570], stock: [550, 840] };
let orbitKey = "", nodes = [];
function rings() {
  const live = markets.filter((m) => ["open", "locked", "due"].includes(m.phase));
  const key = live.map((m) => m.id + m.yesPool + m.noPool + m.phase).join();
  if (key !== orbitKey) {
    orbitKey = key;
    const by = {};
    for (const m of live) (by[m.feed.symbol] ||= []).push(m);
    const top = Math.max(1, ...Object.values(by).map((ms) => ms.reduce((s, m) => s + Number(poolOf(m)), 0)));
    nodes = [];
    let g = "";
    for (const asset of Object.keys(RING)) {
      const set = Object.entries(by).filter(([, ms]) => ms[0].feed.asset === asset);
      set.forEach(([sym, all], i) => {
        const ms = curated(all), y = ms.reduce((s, m) => s + Number(m.yesPool), 0), n = ms.reduce((s, m) => s + Number(m.noPool), 0);
        const r = 15 + 13 * Math.sqrt((y + n) / top), c = 2 * Math.PI * (r + 4), src = tickerSrc(sym), k = r * 0.76;
        const arc = y + n ? `<circle class="no-arc" r="${(r + 4).toFixed(1)}"/><circle class="yes-arc" r="${(r + 4).toFixed(1)}" stroke-dasharray="${((c * y) / (y + n)).toFixed(1)} ${c.toFixed(1)}" transform="rotate(-90)"/>` : `<circle class="none-arc" r="${(r + 4).toFixed(1)}"/>`;
        nodes.push({ sym, ms, asset, a: (i / set.length) * 6.2832 + RING[asset][2] });
        g += `<a href="/market/${ms[0].id}" aria-label="${esc(sym)}: ${esc(plainQ(ms[0]))}${ms.length > 1 ? ` and ${ms.length - 1} more` : ""}"><circle class="disc" r="${r.toFixed(1)}"/>${src ? `<image href="${src}" x="${-k / 1.3}" y="${-k / 1.3}" width="${k * 1.54}" height="${k * 1.54}"/>` : ""}${arc}<text aria-hidden="true" y="${(r + 21).toFixed(1)}" text-anchor="middle">${esc(sym)}</text>${ms.length > 1 ? `<g aria-hidden="true" transform="translate(${(r * 0.86).toFixed(1)} ${(-r * 0.86).toFixed(1)})"><circle class="badge" r="9"/><text class="bt" y="4" text-anchor="middle">${ms.length}</text></g>` : ""}</a>`;
      });
    }
    $("#ring-dots").innerHTML = g;
    $$("#ring-dots a").forEach((a, i) => {
      a.addEventListener("pointerenter", () => tip(i)); a.addEventListener("focus", () => tip(i));
      a.addEventListener("pointerleave", () => tip(-1)); a.addEventListener("blur", () => tip(-1));
      nodes[i].el = a;
    });
    place();
  }
  const rows = curated(live.filter((m) => m.phase === "open")).slice(0, 6);
  $("#ring-list").innerHTML = rows.map((m) => marketRow(m, feeds)).join("") || `<p class="empty">No open market right now. The keeper opens the next ones within a minute.</p>`;
}
let turn = 0, hold = false, seen = false, lastT = 0;
const FLAT = matchMedia("(max-width: 760px)");
function fit() {
  $("#rings").setAttribute("viewBox", FLAT.matches ? "-640 -930 1280 1890" : "-600 -376 1200 784");
  $$(".tracks ellipse").forEach((e, i) => { const r = Object.values(FLAT.matches ? TALL : RING)[i]; e.setAttribute("rx", r[0]); e.setAttribute("ry", r[1]); });
}
fit();
FLAT.addEventListener("change", () => { fit(); place(); });
function place() {
  const speed = { crypto: 1, etf: -0.7, stock: 0.5 };
  for (const n of nodes) {
    const [rx, ry] = (FLAT.matches ? TALL : RING)[n.asset], a = n.a + turn * speed[n.asset];
    n.el.setAttribute("transform", `translate(${(Math.cos(a) * rx).toFixed(1)} ${(Math.sin(a) * ry).toFixed(1)})${FLAT.matches ? " scale(1.9)" : ""}`);
  }
}
function tip(i) {
  hold = i >= 0;
  const t = $("#orbit-tip");
  t.hidden = !hold;
  if (!hold) return;
  const n = nodes[i], m = n.ms[0], live = feeds[n.sym]?.live, b = $("#orbit").getBoundingClientRect(), r = n.el.querySelector(".disc").getBoundingClientRect();
  t.innerHTML = `<div class="tip-h">${ticker(n.sym, 28)}<b>${esc(plainQ(m))}</b></div><div class="tip-px">${chip(live)}${spark(live?.spark)}</div>${poolBar(m, { thin: true })}<div class="pair num">${oddsPair(m)}</div><p class="soft">${usdg(poolOf(m), 0)} USDG in the pool. Locks in ${until(m.lockTime)}.${n.ms.length > 1 ? ` ${n.ms.length - 1} more on ${esc(n.sym)}.` : ""}</p>`;
  t.style.left = Math.max(0, Math.min(b.width - 300, r.left - b.left + r.width / 2 - 150)) + "px";
  t.style.top = (r.top - b.top > b.height / 2 ? r.top - b.top - t.offsetHeight - 14 : r.bottom - b.top + 30) + "px";
}
function spinOrbit(t) {
  if (!seen || document.hidden) { lastT = 0; return; }
  if (lastT && !hold && t - lastT > 45) { turn += Math.min(0.1, (t - lastT) / 1000) * 0.02; place(); lastT = t; }
  else if (!lastT || hold) lastT = t;
  requestAnimationFrame(spinOrbit);
}
if (!reduced && matchMedia("(pointer: fine)").matches) {
  new IntersectionObserver(([e]) => { const was = seen; seen = e.isIntersecting; if (seen && !was) requestAnimationFrame(spinOrbit); }).observe($("#orbit"));
  document.addEventListener("visibilitychange", () => { if (!document.hidden && seen) { lastT = 0; requestAnimationFrame(spinOrbit); } });
}

function kindExamples(list) {
  for (const [id, kind] of [["#ex-above", "ABOVE"], ["#ex-move", "MOVE_UP"], ["#ex-range", "RANGE"]]) {
    const m = curated(list).find((x) => x.kind === kind && x.phase === "open");
    if (m) $(id).textContent = plainQ(m);
  }
}

// ---------------------------------------------------------------- downside arithmetic
function downside() {
  const y = +$("#dn-r").value, pool = 1000, mine = 10;
  $("#dn-v").textContent = y + "%";
  $("#dn-bar").innerHTML = `<span class="y" style="flex-basis:${y}%">${y > 11 ? `YES ${y * 10}` : ""}</span><span class="n" style="flex-basis:${100 - y}%">${y < 89 ? `NO ${1000 - y * 10}` : ""}</span>`;
  const back = ((pool + mine) * 0.98 * mine) / (y * 10 + mine);
  $("#dn-w").textContent = back.toFixed(2);
  $("#dn-w").classList.toggle("no", back < mine);
}
$("#dn-r").addEventListener("input", downside);
downside();

// ---------------------------------------------------------------- settle anatomy
const detail = new Map();
async function getDetail(id) { if (!detail.has(id)) detail.set(id, await api(`/markets/${id}`)); return detail.get(id); }
async function anatomy(kind) {
  const done = markets.filter((m) => m.kind === kind && (m.phase === "settled" || m.phase === "void")).sort((a, b) => b.settleTime - a.settleTime);
  const m0 = done.find((m) => m.phase === "settled") || done[0];
  if (!m0) { $("#an-reads").innerHTML = `<dt>status</dt><dd>No ${kind} market has settled on the fork yet.</dd>`; return; }
  const m = await getDetail(m0.id);
  const d = m.feed.decimals;
  $("#an-reads").innerHTML = [
    ["market", `<a href="/market/${m.id}">#${m.id} ${esc(m.question)}</a>`],
    ["feed", `<a href="${esc(m.feed.explorer)}" rel="noopener">${esc(m.feed.symbol)} ${short(m.feed.address)}</a>`],
    ["settleTime", utc(m.settleTime)],
    ["roundId", m.phase === "settled" ? m.settleRound : "none accepted"],
    ["updatedAt", m.phase === "settled" ? utc(m.settleUpdatedAt) : "."],
    ["answer", m.phase === "settled" ? `${m.settlePrice} (${price(m.settlePrice, d)})` : "."],
  ].map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join("");
  $("#an-rule").textContent = m.rule;
  const v = $("#an-verdict");
  if (m.phase === "void") {
    v.textContent = "VOID";
    v.className = "verdict soft";
    $("#an-pay").innerHTML = `<dt>reason</dt><dd>${esc(m.voidReason)}</dd><dt>pools</dt><dd>${usdg(m.yesPool)} YES, ${usdg(m.noPool)} NO, all refundable</dd><dt>fee</dt><dd>0</dd>`;
  } else {
    v.textContent = m.outcomeYes ? "YES wins" : "NO wins";
    v.className = "verdict " + (m.outcomeYes ? "yes" : "no");
    const win = BigInt(m.outcomeYes ? m.yesPool : m.noPool);
    const per = win ? Number((BigInt(m.payoutPool) * 10000n) / win) / 10000 : 0;
    $("#an-pay").innerHTML = `<dt>pools</dt><dd>${usdg(m.yesPool)} YES, ${usdg(m.noPool)} NO</dd><dt>fee 2%</dt><dd>${usdg(m.fee || 0)} USDG to the reserve</dd><dt>per 1 USDG</dt><dd>${per.toFixed(4)} back to winners</dd><dt>settled in</dt><dd>${m.settleTx ? short(m.settleTx) + " on the fork" : "."}</dd>`;
  }
}
function tabs() {
  $$('[role="tab"]').forEach((b) => b.addEventListener("click", () => {
    $$('[role="tab"]').forEach((x) => x.setAttribute("aria-selected", String(x === b)));
    $("#an-panel").setAttribute("aria-labelledby", b.id);
    anatomy(b.dataset.kind);
  }));
}

// ---------------------------------------------------------------- fairness toggle
let fairM = null;
function fair(view) {
  $$("[data-view]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.view === view)));
  const bar = $("#fair-bar");
  if (view === "book") {
    $("#fair-text").textContent = "A bookmaker quotes you a price with its margin already inside. You stake against the house, and you never see its book.";
    bar.innerHTML = `<span class="y" style="flex-basis:100%;background:none;color:var(--bone-soft)">House book: not shown to you</span>`;
    $("#fair-src").textContent = "Nothing to read here: the odds come from the house.";
  } else {
    $("#fair-text").textContent = "Your odds are the pool ratio. The winning side splits the whole pool, minus 2%.";
    if (fairM) {
      const y = fairM.odds.yesProb ?? 0.5;
      bar.innerHTML = `<span class="y" style="flex-basis:${(y * 100).toFixed(1)}%">YES ${usdg(fairM.yesPool, 0)}</span><span class="n" style="flex-basis:${((1 - y) * 100).toFixed(1)}%">NO ${usdg(fairM.noPool, 0)}</span>`;
      $("#fair-src").textContent = `Market #${fairM.id}, ${fairM.question} YES pays ${fairM.odds.yesMultiple ?? "."}x, NO pays ${fairM.odds.noMultiple ?? "."}x. Fork run.`;
    }
  }
}

// ---------------------------------------------------------------- house rules terminal (reads the contracts)
async function terminal() {
  const { abis, read, contracts } = await import("./lib/chain.js");
  const [A, c] = await Promise.all([abis(), contracts()]);
  const mk = c.ClapperMarkets.address, rs = c.ClapperFeeReserve.address;
  const M = A.ClapperMarkets, R = A.ClapperFeeReserve, E = A.erc20;
  const lines = [`<span class="c">$ eth_call ClapperMarkets ${short(mk)} (local fork)</span>`];
  const show = (k, v, note = "") => lines.push(`<span class="k">${k.padEnd(18)}</span> ${esc(v)}${note ? ` <span class="c"># ${note}</span>` : ""}`);
  const [fee, minD, maxD, stale, minStake, feeds, count, settled, voided] = await Promise.all(["FEE_BPS", "MIN_DURATION", "MAX_DURATION", "STALE_WINDOW", "MIN_STAKE", "feedCount", "marketCount", "settledCount", "voidCount"].map((f) => read(mk, M, f)));
  show("FEE_BPS", fee, "2% of the pool, settled markets only");
  show("MIN_DURATION", minD, `${Number(minD) / 3600} h from creation to settle`);
  show("MAX_DURATION", maxD, `${Number(maxD) / 86400} days`);
  show("STALE_WINDOW", stale, `${Number(stale) / 3600} h, then void`);
  show("MIN_STAKE", minStake, `${Number(minStake) / 1e6} USDG`);
  show("feedCount", feeds, "allowlist fixed at deploy");
  show("marketCount", count);
  show("settled / void", `${settled} / ${voided}`);
  lines.push("", `<span class="c">$ eth_call ClapperFeeReserve ${short(rs)}</span>`);
  const [bal, token] = await Promise.all([read(c.usdg, E, "balanceOf", [rs]), read(rs, R, "token")]);
  show("USDG balance", usdg(bal), "fees waiting for buy and burn");
  const live = !/^0x0+$/.test(token);
  show("token", live ? token : "not set", live ? "buy and burn is on" : "buy and burn turns on at launch");
  lines.push("", `<span class="ok">ok</span> <span class="c">read at ${utc(nowS())}</span>`);
  $("#term").innerHTML = lines.join("\n");
  $("#g-admin").textContent = "functions that move USDG: claim, claimMany, settle (fee only)";
  $("#g-void").textContent = `voided on the fork so far: ${voided}`;
}

// ---------------------------------------------------------------- pinned story: one real fork market
async function story() {
  const cand = markets.filter((m) => m.phase === "settled").sort((a, b) => b.stakes - a.stakes)[0];
  if (!cand) return;
  const m = await getDetail(cand.id);
  const d = m.feed.decimals;
  $("#pin-q").textContent = `#${m.id} ${m.question}`;
  $("#sy-sub").textContent = `Market #${m.id} from the fork run, settled with the real ${m.feed.symbol} Chainlink round.`;
  $("#f0").textContent = `Opened ${utc(m.createdAt)}. Strike ${strikeText(m)}.`;
  $("#f1").textContent = `${m.history.length} stakes from fork accounts, ${usdg(BigInt(m.yesPool) + BigInt(m.noPool))} USDG in total.`;
  $("#f2").textContent = `Locked ${utc(m.lockTime)} with YES ${usdg(m.yesPool)} and NO ${usdg(m.noPool)}.`;
  const win = BigInt(m.outcomeYes ? m.yesPool : m.noPool);
  $("#f3").textContent = `Round ${m.settleRound} at ${utc(m.settleUpdatedAt)} read ${price(m.settlePrice, d)}: ${m.outcomeYes ? "YES" : "NO"}. Each winning USDG got ${(Number((BigInt(m.payoutPool) * 10000n) / win) / 10000).toFixed(4)} back.`;
  const feed = $("#pin-feed"), bar = $("#pin-bar"), pin = $("#pin"), out = $("#pin-out-t");
  feed.innerHTML = m.history.map((h) => `<li><span>${utc(h.t).slice(11, 16)} ${short(h.user)}</span><span class="${h.yes ? "yes" : "no"}">${h.yes ? "YES" : "NO"} ${usdg(h.amount, 0)}</span></li>`).join("");
  const setBar = (y, n) => {
    const t = Number(y + n), yp = (Number(y) / t) * 100;
    bar.innerHTML = !t ? `<span class="none">Empty pool</span>` : `<span class="y" style="flex-basis:${yp.toFixed(1)}%">YES ${usdg(y, 0)}</span><span class="n" style="flex-basis:${(100 - yp).toFixed(1)}%">NO ${usdg(n, 0)}</span>`;
  };
  let timer = null;
  const show = (step) => {
    clearInterval(timer);
    const lis = $$("li", feed);
    if (step === 0) { lis.forEach((l) => l.classList.remove("on")); setBar(0n, 0n); $("#pin-t").textContent = utc(m.createdAt); pin.classList.remove("done"); out.textContent = "Waiting for settle time"; }
    if (step === 1) {
      let i = 0;
      const tick = () => {
        if (i >= m.history.length) return clearInterval(timer);
        const h = m.history[i];
        lis[i].classList.add("on");
        setBar(BigInt(h.yesPool), BigInt(h.noPool));
        $("#pin-t").textContent = utc(h.t);
        i++;
      };
      lis.forEach((l) => l.classList.remove("on"));
      tick();
      timer = setInterval(tick, reduced ? 10 : 650);
    }
    if (step >= 2) { lis.forEach((l) => l.classList.add("on")); setBar(BigInt(m.yesPool), BigInt(m.noPool)); }
    if (step === 2) { $("#pin-t").textContent = utc(m.lockTime); pin.classList.remove("done"); out.textContent = `Locked. Settle time ${utc(m.settleTime)}`; }
    if (step === 3) { $("#pin-t").textContent = utc(m.settleUpdatedAt); pin.classList.add("done"); out.textContent = `Settled: ${m.feed.symbol} ${price(m.settlePrice, d)}, ${m.outcomeYes ? "YES" : "NO"} wins, ${usdg(m.payoutPool)} USDG to winners`; }
  };
  const steps = $$(".story-step");
  const io = new IntersectionObserver((es) => es.forEach((e) => {
    if (!e.isIntersecting) return;
    steps.forEach((s) => s.classList.toggle("on", s === e.target));
    show(+e.target.dataset.step);
  }), { rootMargin: "-45% 0px -45% 0px" });
  steps.forEach((s) => io.observe(s));
  show(0);
}

// ---------------------------------------------------------------- contracts table
async function contractsTable() {
  const [c, s] = await Promise.all([api("/contracts"), api("/site")]);
  const row = (name, role, addr) => `<tr><td>${name}</td><td>${role}</td><td>Local fork of chain 4663<br><span class="soft mono">mainnet address appears at deploy</span></td><td class="mono">${addr}</td><td><a href="/source/${name}.sol">Solidity</a>, <a href="/abi/${name}.json">ABI</a>, <a href="/api/v1/proof">proof</a></td></tr>`;
  $("#ct-body").innerHTML = row("ClapperMarkets", "Markets, stakes, settle, claims", c.ClapperMarkets.address) + row("ClapperFeeReserve", "Holds the 2% fee; buy and burn after launch", c.ClapperFeeReserve.address)
    + `<tr><td>USDG</td><td>Settlement token (6 decimals, permit)</td><td>Robinhood Chain mainnet</td><td class="mono"><a href="${EXPLORER}/address/${c.usdg}" rel="noopener">${c.usdg}</a></td><td>Paxos</td></tr>` + `<tr><td>$CLAPPER</td><td>Token, bought and burned with fees after launch</td><td>${s.ca ? "Robinhood Chain mainnet" : "Not launched"}</td><td class="mono">${s.ca ? `<a href="${EXPLORER}/address/${esc(s.ca)}" rel="noopener">${esc(s.ca)}</a>` : `<span class="pill">Coming soon</span>`}</td><td></td></tr>`;
}

// ---------------------------------------------------------------- boot
async function refresh() {
  const [ms, fs] = await Promise.all([api("/markets"), api("/feeds")]);
  markets = ms;
  feeds = Object.fromEntries(fs.map((f) => [f.symbol, f]));
  sideM = curated(markets.filter((m) => m.phase === "open"))[0] || null;
  renderSide();
  rings();
  kindExamples(markets);
}
let t0 = 0;
const soon = () => { clearTimeout(t0); t0 = setTimeout(() => { refresh().catch(() => {}); stats().catch(() => {}); }, 300); };
const near = (sel, fn) => new IntersectionObserver(([e], o) => { if (e.isIntersecting) { o.disconnect(); fn(); } }, { rootMargin: "500px" }).observe($(sel));
(async () => {
  stats().catch(() => {});
  try {
    await refresh();
    tape();
    near("#settle", () => { anatomy("ABOVE").catch(() => {}); story().catch(() => {}); });
    near("#fair", () => { fairM = markets.filter((m) => m.phase === "settled").sort((a, b) => b.stakes - a.stakes)[0] || null; fair("pool"); });
  } catch (e) { $("#sd-title").textContent = "Fork not reachable. Start it with npm run fork."; $("#ring-list").innerHTML = `<p class="empty">The API did not answer: ${esc(e.message)}</p>`; }
})();
tabs();
$$("[data-view]").forEach((b) => b.addEventListener("click", () => fair(b.dataset.view)));
near("#contracts", () => { contractsTable().catch(() => {}); netCard(); setInterval(() => document.hidden || netCard(), 15_000); });
near("#term", () => terminal().catch((err) => ($("#term").textContent = "Could not read the contracts: " + err.message)));
setInterval(() => { if (!document.hidden) { refresh().catch(() => {}); stats().catch(() => {}); } }, 15_000);
setInterval(() => tape(), 60_000);
events({ settle: () => { pulse(); soon(); }, void: soon, stake: soon, market: soon });

// ---------------------------------------------------------------- nav: live section name and ten dashes
const NAMES = ["Call the close", "Markets", "Engine", "Anatomy", "Downside", "House rules", "Parimutuel", "Roadmap", "Contracts", "Settled"];
const secs = [$(".hero"), ...$$("main > .sec"), $(".final")];
const nameAt = (i) => ($("#secnav").innerHTML = `${String(i + 1).padStart(2, "0")} ${NAMES[i]}<i>${NAMES.map((_, k) => `<b class="${k <= i ? "on" : ""}"></b>`).join("")}</i>`);
nameAt(0);
const secIO = new IntersectionObserver((es) => es.forEach((e) => e.isIntersecting && nameAt(secs.indexOf(e.target))), { rootMargin: "-50% 0px -49% 0px" });
secs.forEach((x) => secIO.observe(x));
// the corner readout shows on the hero only, where nothing sits under it
new IntersectionObserver(([e]) => $("#hud").classList.toggle("mute", !e.isIntersecting), { rootMargin: "-45% 0px 0px 0px" }).observe(secs[0]);
