// Main-thread cost of the home page: 10 s idle on the hero, then 10 s of scrolling. node scripts/perf.mjs
import { chromium } from "playwright-core";
const b = await chromium.launch({ channel: "chrome" });
for (const [name, w, h, cpu] of [["desktop 1440", 1440, 900, 1], ["phone 390 at 4x CPU", 390, 844, 4]]) {
  const c = await b.newContext({ viewport: { width: w, height: h }, isMobile: w < 500, hasTouch: w < 500 });
  const p = await c.newPage(), s = await c.newCDPSession(p);
  await s.send("Performance.enable"); if (cpu > 1) await s.send("Emulation.setCPUThrottlingRate", { rate: cpu });
  await p.addInitScript(() => { window.__lt = []; new PerformanceObserver((l) => l.getEntries().forEach((e) => window.__lt.push(e.duration))).observe({ type: "longtask", buffered: true }); });
  await p.goto("http://127.0.0.1:5360/"); await p.waitForTimeout(6000);
  const load = await p.evaluate(() => window.__lt.splice(0).map(Math.round));
  const task = async () => Object.fromEntries((await s.send("Performance.getMetrics")).metrics.map((m) => [m.name, m.value]));
  for (const mode of ["idle", "scroll"]) {
    const a = await task();
    const fps = await p.evaluate((mode) => new Promise((ok) => { let n = 0; const t0 = performance.now(), H = document.documentElement.scrollHeight - innerHeight; (function f(t) { n++; const k = (t - t0) / 10000; if (mode === "scroll") scrollTo(0, H * Math.max(0, k)); if (k < 1) requestAnimationFrame(f); else ok(n / 10); })(t0); }), mode);
    const z = await task(); const lt = await p.evaluate(() => window.__lt.splice(0).map(Math.round));
    console.log(`${name} ${mode}: ${fps.toFixed(0)} fps, main thread busy ${(((z.TaskDuration - a.TaskDuration) / (z.Timestamp - a.Timestamp)) * 100).toFixed(1)}%, long tasks ${JSON.stringify(lt)}, heap ${(z.JSHeapUsedSize / 1e6).toFixed(1)} MB` + (mode === "idle" ? `, long tasks while loading ${JSON.stringify(load)}` : ""));
  }
  await c.close();
}
await b.close();
