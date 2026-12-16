// Particle vortex for the "Why keys are moving" section.
// Points circle a flat disk, drift inward, climb a funnel at the centre and leave
// along one thin jet: value leaving old keys for new ones. Drawn in the page's ink
// with a few rose points. Pointer tilts the view, a tap speeds the flow for a moment.
// It stops when off screen or when the tab is hidden; reduced motion gets a still frame.

export function createVortex(canvas, { reduced = false } = {}) {
  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) return { destroy() {} };
  const small = matchMedia('(max-width: 760px)').matches;
  const N = small ? 6000 : 14000;
  const ROSE = 0.05;
  const R_OUT = 1.9, R_IN = 0.16, TOP = 1.25;

  // per particle: r, angle, height, mode (0 disk, 1 rise, 2 jet), jet t, lane, speed, rose
  const r = new Float32Array(N), th = new Float32Array(N), z = new Float32Array(N), jt = new Float32Array(N);
  const mode = new Uint8Array(N), lane = new Float32Array(N), spd = new Float32Array(N), hot = new Uint8Array(N);
  const rnd = Math.random;
  function spawn(k, anywhere) {
    r[k] = anywhere ? R_IN + Math.pow(rnd(), 0.7) * (R_OUT - R_IN) : R_OUT * (0.72 + 0.28 * rnd());
    th[k] = rnd() * Math.PI * 2; z[k] = 0; mode[k] = 0; jt[k] = 0;
    lane[k] = (rnd() - 0.5) * 2; spd[k] = 0.75 + rnd() * 0.5; hot[k] = rnd() < ROSE ? 1 : 0;
  }
  for (let k = 0; k < N; k++) {
    spawn(k, true);
    const u = rnd();
    if (u < 0.07) { mode[k] = 1; r[k] = R_IN; z[k] = rnd() * TOP; }
    else if (u < 0.1) { mode[k] = 2; jt[k] = rnd(); }
  }

  function advance(k, dt) {
    if (mode[k] === 0) {
      const rr = r[k];
      th[k] += dt * spd[k] * 0.55 / Math.pow(rr, 1.25);
      r[k] = rr - dt * spd[k] * 0.07 * (0.5 + 0.5 / rr);
      z[k] = 0.012 / rr + lane[k] * 0.012;
      if (r[k] <= R_IN) { r[k] = R_IN; mode[k] = 1; z[k] = 0.075; }
    } else if (mode[k] === 1) {
      th[k] += dt * spd[k] * 5.2 / (1 + 2 * Math.min(1, z[k] / TOP));
      z[k] += dt * spd[k] * (0.35 + z[k] * 0.6);
      const u = Math.min(1, z[k] / TOP);
      r[k] = R_IN * (1 + 2.6 * u * u) + lane[k] * 0.02 * (1 + 3 * u);
      if (z[k] >= TOP) { mode[k] = 2; jt[k] = 0; }
    } else {
      jt[k] += dt * spd[k] * 0.45;
      if (jt[k] >= 1) spawn(k, false);
    }
  }

  let W = 0, H = 0, img, buf, accI, accR, dpr = 1;
  function size() {
    dpr = Math.min(devicePixelRatio || 1, small ? 1.5 : 1.25);
    const b = canvas.getBoundingClientRect();
    const w = Math.max(1, Math.round(b.width * dpr)), h = Math.max(1, Math.round(b.height * dpr));
    if (w === W && h === H) return;
    W = w; H = h; canvas.width = W; canvas.height = H;
    img = ctx.createImageData(W, H); buf = new Uint32Array(img.data.buffer);
    accI = new Float32Array(W * H); accR = new Float32Array(W * H);
  }

  // camera: disk seen from about 26° above, slow drift, eased toward the pointer
  let yaw = 0.4, oYaw = 0, tYaw = 0, oEl = 0, tEl = 0, boost = 0;
  const EL = 0.46, DECAY = 0.92;
  function frame(ms) {
    size();
    const dt = Math.min(0.05, ms / 1000) * (1 + boost * 2.5);
    boost *= 0.965;
    oYaw += (tYaw - oYaw) * 0.05; oEl += (tEl - oEl) * 0.05;
    yaw += ms * 0.00002;
    const el = EL + oEl, ce = Math.cos(el), se = Math.sin(el);
    const scale = Math.min(W * 0.245, H * 0.5), cx0 = W * 0.5, cy0 = H * 0.66;
    const len = W * H;
    for (let j = 0; j < len; j++) { accI[j] *= DECAY; accR[j] *= DECAY; }
    const cy = Math.cos(yaw + oYaw), sy = Math.sin(yaw + oYaw);
    for (let k = 0; k < N; k++) {
      advance(k, dt);
      let x, y, h, bright;
      if (mode[k] === 2) {
        // jet: leaves the funnel top and arcs up and to the left, fanning out
        const t = jt[k];
        x = -0.22 - R_IN * 2.4 - t * 0.95 + lane[k] * 0.06 * t; y = 0.08 * lane[k] * t; h = TOP * 0.97 + t * 0.26 - t * t * 0.16;
        bright = 0.75 * (1 - t) * (1 - t);
        // the jet is fixed to the view, not to the spinning disk
        const sx = cx0 + x * scale, syy = cy0 - h * ce * scale - y * se * scale;
        plot(sx, syy, bright, hot[k]);
        continue;
      }
      const c = Math.cos(th[k]), s = Math.sin(th[k]);
      x = r[k] * c; y = r[k] * s; h = z[k];
      let rx = x * cy - y * sy; const ry = x * sy + y * cy;
      if (mode[k] === 1) { const u = h / TOP; rx -= 0.22 * u * u; }
      // brighter on the inner disk and on the near side
      bright = (0.35 + 0.65 * Math.min(1, 0.55 / r[k])) * (0.7 + 0.3 * (ry / (r[k] + 0.001)));
      if (mode[k] === 1) bright = 0.85 - 0.45 * (h / TOP);
      plot(cx0 + rx * scale, cy0 - (h * ce - ry * se) * scale, bright, hot[k]);
    }
    for (let j = 0; j < len; j++) {
      const a = accI[j] > 1 ? 1 : accI[j], q = accR[j] > 1 ? 1 : accR[j];
      // ink #f4f4f1 plus rose #ff5c8a over black
      let R = 244 * a + 255 * q, G = 244 * a + 92 * q, B = 241 * a + 138 * q;
      if (R > 255) R = 255; if (G > 255) G = 255; if (B > 255) B = 255;
      buf[j] = 0xff000000 | (B << 16) | (G << 8) | R;
    }
    ctx.putImageData(img, 0, 0);
  }
  function plot(sx, sy, bright, isHot) {
    const px = sx | 0, py = sy | 0;
    if (px < 0 || py < 0 || px >= W || py >= H) return;
    if (isHot) accR[py * W + px] += 0.8 * bright; else accI[py * W + px] += 0.42 * bright;
  }

  let raf = 0, last = 0, running = false;
  function loop(t) {
    const ms = last ? Math.min(50, t - last) : 16; last = t;
    frame(ms);
    raf = running ? requestAnimationFrame(loop) : 0;
  }
  function start() { if (running || reduced) return; running = true; last = 0; raf = requestAnimationFrame(loop); }
  function stop() { running = false; if (raf) cancelAnimationFrame(raf); raf = 0; }

  const stage = canvas.parentElement;
  const onMove = (e) => {
    const b = stage.getBoundingClientRect();
    tYaw = ((e.clientX - b.left) / b.width - 0.5) * 1.2;
    tEl = -((e.clientY - b.top) / b.height - 0.5) * 0.35;
  };
  const onLeave = () => { tYaw = 0; tEl = 0; };
  const onTap = () => { boost = 1; if (reduced) for (let s = 0; s < 8; s++) frame(16); };
  stage.addEventListener('pointermove', onMove);
  stage.addEventListener('pointerleave', onLeave);
  stage.addEventListener('pointerdown', onTap);

  const io = new IntersectionObserver(([e]) => (e.isIntersecting && !document.hidden ? start() : stop()), { rootMargin: '100px' });
  io.observe(canvas);
  const onVis = () => { if (document.hidden) stop(); else { const b = canvas.getBoundingClientRect(); if (b.bottom > 0 && b.top < innerHeight) start(); } };
  document.addEventListener('visibilitychange', onVis);
  const ro = new ResizeObserver(() => { if (!running) { size(); for (let s = 0; s < 30; s++) frame(16); } });
  ro.observe(canvas);

  // first paint: run the trails in so the shape is there before it moves
  size(); for (let s = 0; s < 30; s++) frame(16);

  return { destroy() { stop(); io.disconnect(); ro.disconnect(); document.removeEventListener('visibilitychange', onVis); stage.removeEventListener('pointermove', onMove); stage.removeEventListener('pointerleave', onLeave); stage.removeEventListener('pointerdown', onTap); } };
}
