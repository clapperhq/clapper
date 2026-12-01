// Page side of the orb: owns the fixed canvas, reads the anchors (.orb-a with data-pose), tells orb-worker.js which two
// poses to blend and where to draw. Loaded after first paint on capable desktops; everyone else keeps the still images.
export async function createOrb(anchors, { onSplit, onMove, onScroll } = {}) {
  const canvas = document.createElement("canvas");
  canvas.className = "orb-canvas";
  canvas.setAttribute("aria-hidden", "true");
  const off = canvas.transferControlToOffscreen();
  const worker = new Worker("/js/orb-worker.js", { type: "module" });
  const call = (...c) => worker.postMessage({ call: c });
  const root = document.documentElement;
  await new Promise((ok, bad) => {
    const fail = (why) => { worker.terminate(); canvas.remove(); bad(new Error(why)); };
    worker.onerror = (e) => fail(e.message || "worker failed");
    worker.onmessage = ({ data }) => (data.failed ? fail(data.failed) : data.ready && ok());
    document.body.prepend(canvas);
    worker.postMessage({ init: { dpr: devicePixelRatio }, canvas: off }, [off]);
  });

  let boxes = [], vw = 0, vh = 0;
  function measure() {
    vw = innerWidth; vh = innerHeight;
    call("resize", vw, vh);
    boxes = anchors.map((el) => { const r = el.getBoundingClientRect(); return { pose: el.dataset.pose, scale: +(el.dataset.scale || 1), x: r.left + r.width / 2, y: r.top + scrollY + r.height / 2, size: Math.min(r.width, r.height), early: +(el.dataset.early || 0), bow: +(el.dataset.bow || 0), at: r.top + scrollY + r.height / 2 - vh * +(el.dataset.early || 0) }; }).filter((b) => b.size > 0);
    update();
  }
  function update() {
    if (!boxes.length) return;
    const mid = scrollY + vh * 0.5;
    let i = 0;
    while (i < boxes.length - 2 && boxes[i + 1].at <= mid) i++;
    const A = boxes[i], B = boxes[Math.min(i + 1, boxes.length - 1)];
    const raw = B === A ? 0 : Math.max(0, Math.min(1, (mid - A.y) / (B.at - A.y))); // it arrives early where asked to, and never leaves before its anchor is centred
    const t = Math.max(0, Math.min(1, (raw - 0.12) / 0.76)), e = t * t * (3 - 2 * t);
    // the orb leaves one anchor and arrives at the next; in between it waits at the edge of the viewport, behind the panels
    let y = A.y + (B.y - A.y) * e - scrollY;
    y = Math.max(-vh * 0.1, Math.min(vh * (1.1 + B.early), y));
    call("place", { a: A.pose, b: B.pose, t, x: A.x + (B.x - A.x) * e + Math.sin(Math.PI * e) * B.bow * vw, y, size: A.size * A.scale + (B.size * B.scale - A.size * A.scale) * e });
    onScroll?.();
  }
  let queued = false;
  const later = () => { if (!queued) { queued = true; requestAnimationFrame(() => { queued = false; update(); }); } };
  addEventListener("scroll", later, { passive: true });
  let rt;
  const again = () => { clearTimeout(rt); rt = setTimeout(measure, 120); };
  addEventListener("resize", again);
  new ResizeObserver(again).observe(document.body); // late content changes the page height, so anchors move
  document.addEventListener("visibilitychange", () => call("show", !document.hidden));

  let px = 0, py = 0, moved = false;
  addEventListener("pointermove", (e) => {
    px = e.clientX; py = e.clientY;
    if (moved) return;
    moved = true;
    requestAnimationFrame(() => { moved = false; call("pointer", (px / vw) * 2 - 1, (py / vh) * 2 - 1); onMove?.(px / vw, py / vh); });
  }, { passive: true });

  let split = false;
  const toggle = () => { split = !split; call("split", split); onSplit?.(split); };
  for (const el of anchors.filter((a) => a.matches("[role=button]"))) {
    let x = null, y = 0, far = 0;
    el.addEventListener("pointerdown", (e) => { x = e.clientX; y = e.clientY; far = 0; el.setPointerCapture(e.pointerId); });
    el.addEventListener("pointermove", (e) => {
      if (x === null) return;
      const dx = e.clientX - x, dy = e.clientY - y;
      far += Math.abs(dx) + Math.abs(dy);
      call("drag", dx / el.clientWidth, dy / el.clientHeight);
      x = e.clientX; y = e.clientY;
      if (far > 6) el.dataset.spun = "1";
    });
    for (const t of ["pointerup", "pointercancel"]) el.addEventListener(t, () => { if (x !== null && far <= 6 && t === "pointerup") toggle(); x = null; });
    el.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") { e.preventDefault(); toggle(); }
      if (e.key === "ArrowLeft" || e.key === "ArrowRight") { e.preventDefault(); call("drag", e.key === "ArrowLeft" ? -0.06 : 0.06, 0); }
    });
  }
  measure();
  root.classList.add("gl-on");
  return { share: (v) => call("share", v), pulse: () => call("pulse"), toggle };
}
