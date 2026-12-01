// THE ORB: one sphere cut into eleven lathe-turned slices on a single fixed canvas behind the page. It has five poses
// (whole, split, louvre, fan, stack); the page says which two to blend and where on screen the orb sits. The slices are
// two groups, YES and NO, divided by the live pool share of the featured market. Runs in a worker (orb-worker.js).
import * as THREE from "three";

const N = 11, R = 1, W = (2 * R) / N;
const CHROME = new THREE.Color(0xd9dcd8), BRONZE = new THREE.Color(0xd39a5f), VERD = new THREE.Color(0x7fd6b6);
const breathe = () => new Promise((r) => setTimeout(r, 0));
const mix = (a, b, t) => a + (b - a) * t;

/** Dark studio baked once: two soft boxes, thin strips, one verdigris panel, one warm panel. */
function studio(renderer) {
  const s = new THREE.Scene();
  s.background = new THREE.Color(0x030404);
  const panel = (w, h, x, y, z, color, power) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(power), side: THREE.DoubleSide }));
    m.position.set(x, y, z);
    m.lookAt(0, 0, 0);
    s.add(m);
  };
  panel(5, 3, -3.5, 5, 4, 0xfff4e6, 5);
  panel(0.5, 9, 6, 1, 3.5, 0xffffff, 13);
  panel(0.35, 8, -6.5, 0, 1.5, 0xffffff, 8);
  panel(7, 0.4, 0, -3.2, 5, 0xffd9ae, 3.4);
  panel(3, 5, 5.5, -1, -4.5, 0x5fc4a1, 7);
  panel(2.4, 4, -5, -2, -4, 0xc38e58, 4);
  const pm = new THREE.PMREMGenerator(renderer);
  const env = pm.fromScene(s, 0.025).texture;
  pm.dispose();
  return env;
}

/** Turning marks: noise along the profile only, so every groove is a ring around the slice's own axis. */
function grooves() {
  const w = 4, h = 512, d = new Uint8Array(w * h * 4);
  let s = 41, low = 0.5;
  const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  for (let y = 0; y < h; y++) {
    low += (rnd() - 0.5) * 0.34;
    low = Math.max(0.1, Math.min(0.9, low));
    const v = 150 + (low * 0.6 + rnd() * 0.4) * 105;
    for (let x = 0; x < w; x++) { const i = (y * w + x) * 4; d[i] = d[i + 1] = d[i + 2] = v; d[i + 3] = 255; }
  }
  const t = new THREE.DataTexture(d, w, h);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 8;
  t.needsUpdate = true;
  return t;
}

/** One slice of the sphere, centred on its own middle, axis along X. */
function sliceGeometry(i) {
  const x0 = -R + i * W + W * 0.12, x1 = -R + (i + 1) * W - W * 0.12, xm = (x0 + x1) / 2, bev = 0.012;
  const rad = (x) => Math.sqrt(Math.max(0.0001, R * R - x * x));
  const pts = [];
  const line = (a, b, n) => { for (let k = 0; k <= n; k++) pts.push(new THREE.Vector2(mix(a[0], b[0], k / n), mix(a[1], b[1], k / n))); };
  const r0 = rad(x0), r1 = rad(x1), hole = Math.min(0.1, r0 * 0.5, r1 * 0.5); // a turned centre bore
  line([hole, x0], [Math.max(hole, r0 - bev), x0], 18);
  for (let k = 0; k <= 14; k++) { const x = mix(x0 + bev * 0.5, x1 - bev * 0.5, k / 14); pts.push(new THREE.Vector2(rad(x), x)); }
  line([Math.max(hole, r1 - bev), x1], [hole, x1], 18);
  line([hole, x1], [hole, x0], 2);
  const flat = pts.map((p) => new THREE.Vector2(p.x, p.y - xm));
  const g = new THREE.LatheGeometry(flat, 120).toNonIndexed();
  g.deleteAttribute("normal");
  g.rotateZ(-Math.PI / 2);
  // analytic normals: faces point along the axis, the rim is the sphere, so edges stay crisp
  const p = g.attributes.position, nrm = new Float32Array(p.count * 3), a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  for (let k = 0; k < p.count; k += 3) {
    a.fromBufferAttribute(p, k); b.fromBufferAttribute(p, k + 1); c.fromBufferAttribute(p, k + 2);
    const fn = b.clone().sub(a).cross(c.clone().sub(a)).normalize();
    [a, b, c].forEach((v, j) => {
      let n = fn;
      const rr = Math.hypot(v.y, v.z);
      if (Math.abs(fn.x) < 0.985 && rr > hole + 0.005) { n = new THREE.Vector3(v.x + xm, v.y, v.z).normalize(); if (n.dot(fn) < 0) n.negate(); }
      nrm.set([n.x, n.y, n.z], (k + j) * 3);
    });
  }
  g.setAttribute("normal", new THREE.BufferAttribute(nrm, 3));
  return { g, xm };
}

// pose(i, share) -> { p: [x, y, z], r: [x, y, z], s }. yes = this slice belongs to the YES group
const POSES = {
  whole: (i, c) => ({ p: [c.x * 1.02, 0, 0], r: [0, 0, 0], s: 1, tint: 0.16, glow: 0 }),
  split: (i, c) => ({ p: [c.x * 1.04 + (c.yes ? -0.2 - (1 - c.share) * 0.16 : 0.2 + c.share * 0.16), c.yes ? 0.12 : -0.12, 0], r: [c.yes ? -0.2 : 0.2, 0, 0], s: c.yes ? 0.86 + c.share * 0.26 : 0.86 + (1 - c.share) * 0.26, tint: 0.85, glow: 0 }),
  louvre: (i, c) => ({ p: [c.u * 1.42, Math.sin(c.u * 3.1) * 0.06, 0], r: [0, 0.82, 0], s: 0.94, tint: 0.4, glow: 0 }),
  fan: (i, c) => { const a = c.u * 1.12; return { p: [Math.sin(a) * 1.12, Math.cos(a) * 1.12 - 0.72, c.u * 0.2], r: [0, 0.5, -a], s: 0.72, tint: 0.6, glow: 0 }; },
  stack: (i, c) => ({ p: [0, -c.u * 1.22, 0], r: [0, 0, -Math.PI / 2], s: 0.98, tint: 1, glow: c.yes === c.win ? 1 : 0, f: 0.74 / Math.max(0.36, Math.sqrt(1 - c.x * c.x)) }),
};

export async function createScene(canvas, { dpr = 1 }) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: "high-performance" });
  renderer.setPixelRatio(Math.min(1.5, dpr));
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 0.86;
  renderer.setClearColor(0x000000, 0);
  const scene = new THREE.Scene();
  await breathe();
  scene.environment = studio(renderer);
  const camera = new THREE.PerspectiveCamera(24, 1, 0.1, 60);
  camera.position.z = 12;
  const key = new THREE.DirectionalLight(0xfff1dd, 0.9), rim = new THREE.DirectionalLight(0x5fc4a1, 1.8);
  key.position.set(-3, 4, 5);
  rim.position.set(4, -1, -4);
  scene.add(key, rim);

  const tex = grooves(), bump = tex.clone();
  tex.repeat.set(1, 1.6);
  bump.repeat.set(1, 1.6);
  bump.needsUpdate = true;
  const orb = new THREE.Group(), spin = new THREE.Group();
  orb.add(spin);
  scene.add(orb);
  const slices = [];
  for (let i = 0; i < N; i++) {
    const { g, xm } = sliceGeometry(i);
    const m = new THREE.MeshPhysicalMaterial({ color: 0xffffff, metalness: 1, roughness: 0.46, roughnessMap: tex, bumpMap: bump, bumpScale: 0.28, anisotropy: 0.55, emissive: 0x000000, envMapIntensity: 1.15 });
    const mesh = new THREE.Mesh(g, m);
    spin.add(mesh);
    slices.push({ mesh, m, x: xm, u: (i / (N - 1)) * 2 - 1, cur: null });
    await breathe();
  }

  // a few hundred points, fixed in the studio
  const pn = 320, pp = new Float32Array(pn * 3);
  let s = 77;
  const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < pn; i++) pp.set([(rnd() - 0.5) * 16, (rnd() - 0.5) * 9, -3 - rnd() * 6], i * 3);
  const pg = new THREE.BufferGeometry();
  pg.setAttribute("position", new THREE.BufferAttribute(pp, 3));
  const stars = new THREE.Points(pg, new THREE.PointsMaterial({ color: 0xbfc8c2, size: 1.2, sizeAttenuation: false, transparent: true, opacity: 0.34 }));
  scene.add(stars);
  await renderer.compileAsync(scene, camera).catch(() => {});

  // ---------------------------------------------------------------- state
  const S = { w: 1, h: 1, a: "whole", b: "whole", t: 0, cx: 0, cy: 0, size: 400, tx: 0, ty: 0, tsize: 400, yaw: 0, pitch: 0, vyaw: 0, vpitch: 0, px: 0, py: 0, spx: 0, spy: 0, share: 0.5, shareT: 0.5, win: true, open: 0, openT: 0, pulse: 0, time: 0, first: true };
  const ease = (t) => t * t * (3 - 2 * t);
  function pose(name, i) {
    const sl = slices[i];
    return POSES[name](i, { x: sl.x, u: sl.u, share: S.share, yes: (i + 0.5) / N <= S.share, win: S.win });
  }
  const tmp = new THREE.Color();
  function step(dt) {
    S.time += dt;
    const k = 1 - Math.exp(-dt * 7), kf = 1 - Math.exp(-dt * 12);
    S.share = mix(S.share, S.shareT, 1 - Math.exp(-dt * 2.5));
    S.open = mix(S.open, S.openT, 1 - Math.exp(-dt * 6));
    S.spx = mix(S.spx, S.px, k); S.spy = mix(S.spy, S.py, k);
    S.yaw += S.vyaw * dt; S.pitch += S.vpitch * dt;
    S.vyaw *= Math.exp(-dt * 1.6); S.vpitch *= Math.exp(-dt * 1.6);
    S.pitch = mix(S.pitch, 0, 1 - Math.exp(-dt * 0.8));
    S.pulse = Math.max(0, S.pulse - dt * 0.8);
    const snap = S.first ? 1 : kf;
    S.cx = mix(S.cx, S.tx, snap); S.cy = mix(S.cy, S.ty, snap); S.size = mix(S.size, S.tsize, snap);
    slices.forEach((sl, i) => {
      // slices hand over one after another, so a pose change reads as a wave through the orb
      const lag = (i / (N - 1)) * 0.3, t = ease(Math.max(0, Math.min(1, (S.t - lag) / 0.7)));
      const A = pose(S.a, i), B = pose(S.b, i), C = pose("split", i), o = S.open;
      const g = (f) => mix(mix(f(A), f(B), t), f(C), o);
      const v = [g((q) => q.p[0]), g((q) => q.p[1]), g((q) => q.p[2]), g((q) => q.r[0]), g((q) => q.r[1]), g((q) => q.r[2]), g((q) => q.s), g((q) => q.tint), g((q) => q.glow), g((q) => q.f || 1)];
      sl.cur = sl.cur && !S.first ? sl.cur.map((c, j) => mix(c, v[j], k)) : v;
      const c = sl.cur, breath = Math.sin(S.time * 0.9 - i * 0.42) * 0.012;
      sl.mesh.position.set(c[0], c[1] + breath, c[2]);
      sl.mesh.rotation.set(c[3], c[4], c[5]);
      sl.mesh.scale.set(c[6], c[6] * c[9], c[6] * c[9]);
      const yes = (i + 0.5) / N <= S.share;
      sl.m.color.copy(tmp.copy(CHROME).lerp(yes ? VERD : BRONZE, c[7]));
      const wave = S.pulse > 0 ? Math.max(0, 1 - Math.abs((1 - S.pulse) * (N + 4) - i) / 2.5) : 0;
      sl.m.emissive.copy(yes ? VERD : BRONZE).multiplyScalar(0.16 * c[8] + wave * 0.5);
    });
    S.first = false;
    const unit = (2 * Math.tan((camera.fov * Math.PI) / 360) * camera.position.z) / S.h; // world units per CSS pixel
    orb.position.set((S.cx - S.w / 2) * unit, (S.h / 2 - S.cy) * unit, 0);
    orb.scale.setScalar((S.size * unit) / 2);
    orb.rotation.set(0.3 + S.spy * 0.16, -0.55 + S.spx * 0.24, -0.16);
    spin.rotation.set(S.pitch, S.yaw + Math.sin(S.time * 0.32) * 0.14, 0);
    stars.position.set(-S.spx * 0.12, S.spy * 0.1, 0);
    stars.material.opacity = 0.3 + Math.sin(S.time * 0.8) * 0.06;
  }
  const draw = () => renderer.render(scene, camera);

  // ---------------------------------------------------------------- loop: 30 fps when idle, 60 while something moves
  let visible = true, raf = 0, last = 0, busyUntil = 0, slow = 0;
  function loop(now) {
    raf = 0;
    if (!visible) return;
    const gap = now < busyUntil ? 14 : 31;
    if (now - last >= gap) {
      const dt = Math.min(0.05, (now - last) / 1000 || 0.016);
      if (now < busyUntil && now - last > 24 && now - last < 200) { if (++slow > 30 && renderer.getPixelRatio() > 1) { renderer.setPixelRatio(1); slow = 0; } } else slow = Math.max(0, slow - 1);
      last = now;
      step(dt);
      draw();
    }
    raf = requestAnimationFrame(loop);
  }
  const kick = (ms = 900) => { busyUntil = Math.max(busyUntil, performance.now() + ms); if (!raf && visible) raf = requestAnimationFrame(loop); };
  kick();
  return {
    resize(w, h) { if (!w || !h) return; S.w = w; S.h = h; renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix(); kick(); },
    place(o) { S.a = o.a; S.b = o.b; S.t = o.t; S.tx = o.x; S.ty = o.y; S.tsize = o.size; kick(); },
    show(v) { visible = v; if (v) kick(); },
    share(v) { S.shareT = v; kick(1600); },
    pointer(x, y) { S.px = x; S.py = y; kick(500); },
    drag(dx, dy) { S.yaw += dx * 3.4; S.pitch = Math.max(-1.1, Math.min(1.1, S.pitch + dy * 2.4)); S.vyaw = dx * 60; S.vpitch = 0; kick(2200); },
    split(v) { S.openT = v ? 1 : 0; kick(1800); },
    pulse() { S.pulse = 1; kick(2200); },
    /** Still for the fallback images: one pose, no motion, as a PNG blob. */
    async snap(name, size, share) {
      visible = false;
      stars.visible = false;
      S.share = S.shareT = share;
      Object.assign(S, { w: size, h: size, cx: size / 2, cy: size / 2, size: size * 0.6, tx: size / 2, ty: size / 2, tsize: size * 0.6, a: name, b: name, first: true, time: 0, open: 0 });
      renderer.setPixelRatio(1);
      renderer.setSize(size, size, false);
      camera.aspect = 1;
      camera.updateProjectionMatrix();
      step(0);
      draw();
      return canvas.convertToBlob({ type: "image/png" });
    },
  };
}
