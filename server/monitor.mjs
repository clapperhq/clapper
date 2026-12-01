// One sample a minute: is the fork answering, is the keeper beating, which mainnet endpoint answers and how far each is
// behind. Samples go to data/uptime.jsonl and survive restarts. A minute without a sample after the first one counts as
// down, because the server was not running. Also the recent errors log (data/errors.jsonl).
import fs from "node:fs";
import path from "node:path";

const KEEP_S = 7 * 86400, MIN = 60;
const readLines = (f) => { try { return fs.readFileSync(f, "utf8").split("\n").filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean); } catch { return []; } };

export function createErrorLog(dir, max = 200) {
  const file = path.join(dir, "errors.jsonl");
  let list = readLines(file).slice(-max);
  const write = () => fs.writeFileSync(file, list.map((x) => JSON.stringify(x)).join("\n") + (list.length ? "\n" : ""));
  return {
    add(source, message) {
      const t = Math.floor(Date.now() / 1000), msg = String(message || "").slice(0, 200);
      const hit = list.findLast((x) => x.source === source && x.msg === msg && t - x.last < 3600);
      if (hit) { hit.n++; hit.last = t; list = list.filter((x) => x !== hit).concat(hit); } else list.push({ t, last: t, n: 1, source, msg });
      list = list.slice(-max);
      try { write(); } catch {}
    },
    list: (n = 50) => list.slice(-n).reverse(),
  };
}

/** Uptime over [from, now] as a list of buckets. `null` = before the first sample ever taken. Pure, tested. */
export function summarize(samples, now, hours = 24, buckets = 48) {
  const start = now - hours * 3600, size = (hours * 3600) / buckets, first = samples[0]?.t ?? now;
  const out = Array.from({ length: buckets }, (_, i) => {
    const a = start + i * size, b = a + size, from = Math.max(a, first), to = Math.min(b, now);
    if (to - from < MIN) return { t: Math.round(a), up: null };
    const ok = samples.filter((s) => s.t >= a && s.t < b && s.ok).length;
    return { t: Math.round(a), up: Math.min(1, ok / Math.floor((to - from) / MIN)) };
  });
  const span = Math.max(0, now - Math.max(start, first)), okAll = samples.filter((s) => s.t >= start && s.t <= now && s.ok).length;
  const expected = Math.floor(span / MIN);
  return { since: samples[0]?.t ?? null, hours, expected, ok: Math.min(okAll, expected), uptime: expected ? Math.min(1, okAll / expected) : null, buckets: out };
}

export function createMonitor({ dir, forkHead, probe, keeper, errors, everyMs = 60_000 }) {
  const file = path.join(dir, "uptime.jsonl");
  let samples = readLines(file).filter((s) => s.t > Date.now() / 1000 - KEEP_S), last = null, busy = false, added = 0;
  async function sample() {
    if (busy) return;
    busy = true;
    const t = Math.floor(Date.now() / 1000);
    try {
      const [f, rpc] = await Promise.all([forkHead().catch((e) => { errors?.add("fork", e.message); return null; }), probe()]);
      const k = keeper();
      const keeperAge = k.lastRun ? t - k.lastRun : null;
      if (k.lastError) errors?.add("keeper", k.lastError);
      for (const n of ["official", "mirror"]) if (rpc[n]?.error) errors?.add("rpc " + n, rpc[n].error);
      last = { t, fork: f, rpc, keeperAge };
      const s = { t, ok: !!f, k: keeperAge != null && keeperAge < 300, o: !!rpc.official?.block, m: !!rpc.mirror?.block, b: rpc.official?.block || rpc.mirror?.block || 0 };
      samples.push(s);
      fs.appendFileSync(file, JSON.stringify(s) + "\n");
      if (++added % 720 === 0) { samples = samples.filter((x) => x.t > t - KEEP_S); fs.writeFileSync(file, samples.map((x) => JSON.stringify(x)).join("\n") + "\n"); }
    } catch (e) { errors?.add("monitor", e.message); } finally { busy = false; }
  }
  return {
    sample, last: () => last,
    start() { sample(); setInterval(sample, everyMs).unref(); },
    uptime(now = Math.floor(Date.now() / 1000)) {
      const day = summarize(samples, now, 24, 48), week = summarize(samples, now, 168, 7), recent = samples.filter((s) => s.t > now - 86400);
      const share = (k) => (recent.length ? recent.filter((s) => s[k]).length / recent.length : null);
      return { source: "one sample a minute by this server, stored in data/uptime.jsonl; minutes without a sample count as down", day, week: { uptime: week.uptime, expected: week.expected, ok: week.ok, buckets: week.buckets }, keeper24h: share("k"), official24h: share("o"), mirror24h: share("m"), samples24h: recent.length };
    },
  };
}
