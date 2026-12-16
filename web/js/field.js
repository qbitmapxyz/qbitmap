// The one-bit field: your wallet as a dithered sphere, every authority as a thread of ink reaching into it.
// Rendered into a low-res pixel buffer (one cell = 3 CSS px) with 4×4 ordered dithering: every cell is ink or nothing.
const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5].map((v) => (v + 0.5) / 16);
const ease = (t) => 1 - Math.pow(1 - t, 3);
const INK = 0xfff1f4f4, ACC = 0xff8a5cff, BLACK = 0xff000000; // ABGR (little-endian ImageData)

// Value noise texture wrapped on the sphere (longitude × latitude) so rotation is visible as drifting "terrain".
const TW = 256, TH = 128, TEX = new Float32Array(TW * TH);
(function noise() {
  const g = (n) => { const r = new Float32Array(n * n); for (let i = 0; i < r.length; i++) r[i] = Math.random(); return r; };
  const oct = [[8, 0.55], [16, 0.28], [32, 0.17]];
  for (const [n, amp] of oct) {
    const G = g(n);
    for (let y = 0; y < TH; y++) for (let x = 0; x < TW; x++) {
      const fx = (x / TW) * n, fy = (y / TH) * (n / 2), x0 = fx | 0, y0 = fy | 0, tx = fx - x0, ty = fy - y0;
      const at = (i, j) => G[((j % n) * n) + (i % n)];
      const sx = tx * tx * (3 - 2 * tx), sy = ty * ty * (3 - 2 * ty);
      const a = at(x0, y0) + (at(x0 + 1, y0) - at(x0, y0)) * sx, b = at(x0, y0 + 1) + (at(x0 + 1, y0 + 1) - at(x0, y0 + 1)) * sx;
      TEX[y * TW + x] += (a + (b - a) * sy) * amp;
    }
  }
})();

export function createField(canvas, { reduced = false, labels = true, interactive = true, layout = 'hero' } = {}) {
  const ctx = canvas.getContext('2d', { alpha: false });
  const buf = document.createElement('canvas'), bctx = buf.getContext('2d', { alpha: false });
  let W = 0, H = 0, C = 3, bw = 0, bh = 0, img, px32, cx = 0, cy = 0, R = 0;
  let threads = [], ring = null, waves = [], dust = [], breakMode = 0, breakTarget = 0, clipY = Infinity; // clipY: CSS px below which threads stay off (the hero copy)
  let density = 0.62, seam = 0, seamTarget = 0, rot = 0.6, tiltX = 0, tiltY = 0;
  let mouse = { x: -1e4, y: -1e4, active: false }, born = performance.now(), raf = 0, visible = true, loading = 0, loadingTarget = 0;

  function resize() {
    const r = canvas.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) { img = null; return; } // not laid out yet (hidden section): the ResizeObserver calls again
    W = r.width; H = r.height;
    const dpr = Math.min(2, devicePixelRatio || 1);
    canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.imageSmoothingEnabled = false;
    const mobile = W < 760;
    C = layout === 'center' && W < 420 ? 1.5 : mobile ? 2.5 : 3; /* small spheres get a finer grid, so they read as round */
    bw = Math.ceil(W / C); bh = Math.ceil(H / C);
    buf.width = bw; buf.height = bh;
    img = bctx.createImageData(bw, bh); px32 = new Uint32Array(img.data.buffer);
    if (layout === 'center') { cx = 0.5 * bw; cy = 0.5 * bh; R = Math.min(bw, bh) * 0.36; }
    else { cx = (mobile ? 0.56 : 0.68) * bw; cy = (mobile ? 0.17 : 0.46) * bh; R = Math.min(mobile ? bw * 0.26 : bw * 0.17, bh * (mobile ? 0.105 : 0.34)); }
    // narrow hero: the sphere fills the band between the header (≈72 px) and the copy, never touching the headline
    if (layout === 'hero' && mobile && Number.isFinite(clipY) && clipY > 160) { const top = 92 / C, bot = clipY / C; cy = (top + bot) / 2; R = Math.min(bw * 0.31, (bot - top) * 0.44); }
    dust = Array.from({ length: mobile ? 0 : Math.round(bw * bh * 0.0016) }, () => ({ i: (bw * (0.45 + Math.random() * 0.55)) | 0, j: (Math.random() * bh) | 0, k: Math.random() }));
    layoutThreads();
  }

  // Every other party is an anchor in one column at the frame's right edge, like a ledger of names;
  // its thread curves from there into the sphere. Anchors and labels can never leave the frame.
  function layoutThreads() {
    const n = threads.length, m = (layout === 'hero' && W >= 760 ? 88 : 56) / C; // wide hero: anchors keep a safe margin from the window edge
    // the column hugs the sphere's height, so a sticky stage that scrolls away never leaves a stray thread behind
    const top = Math.max(96 / C, cy - R * 1.25), bottom = Math.min(Math.min(bh, Number.isFinite(clipY) ? clipY / C : bh) - m, cy + R * 1.25);
    const order = [...threads].sort((p, q) => Number(!!p.quantum) - Number(!!q.quantum)); // the quantum thread takes the last slot
    order.forEach((t, k) => {
      t.ax = bw - m; t.ay = n === 1 ? cy : top + ((k + 0.5) * (bottom - top)) / n;
      const a = Math.atan2(t.ay - cy, t.ax - cx);
      t.bx = cx + Math.cos(a) * R * 0.94; t.by = cy + Math.sin(a) * R * 0.94;
      const len = Math.hypot(t.ax - t.bx, t.ay - t.by), bend = Math.min(R * 0.35, len * 0.22) * (t.ay < cy ? -1 : 1);
      t.mx = (t.ax + t.bx) / 2 + Math.sin(a) * bend; t.my = (t.ay + t.by) / 2 - Math.cos(a) * bend;
    });
  }
  const bez = (t, a, m, b) => (1 - t) * (1 - t) * a + 2 * (1 - t) * t * m + t * t * b;
  const put = (i, j, c) => { i |= 0; j |= 0; if (i >= 0 && j >= 0 && i < bw && j < bh) px32[j * bw + i] = c; };

  let lastActive = performance.now(), lastDrawn = 0;
  function frame(now) {
    raf = 0;
    if (!visible || !img) return;
    if (!reduced && now - lastDrawn < 31 && now - lastActive > 2500) { schedule(); return; } // idle turning needs no more than 30 fps
    lastDrawn = now;
    const t = (now - born) / 1000;
    const intro = reduced ? 1 : ease(Math.min(1, t / 1.6));
    if (!reduced) rot += 0.0022;
    seam += (seamTarget - seam) * 0.06; breakMode += (breakTarget - breakMode) * 0.08; loading += (loadingTarget - loading) * 0.08;
    const breathe = 1 + loading * 0.16 * Math.sin(t * 4.2);
    const mx = interactive ? mouse.x / C : -1e4, my = interactive ? mouse.y / C : -1e4;
    const tx = mouse.active ? ((my - cy) / bh) * 0.6 : 0, ty = mouse.active ? ((mx - cx) / bw) * 0.8 : 0;
    tiltX += (tx - tiltX) * 0.05; tiltY += (ty - tiltY) * 0.05;
    px32.fill(BLACK);

    // ripple: one solid ring of cells that dithers away as it travels
    for (const w of waves) { const age = now - w.t, rr = Math.min(age * 0.18, R * 1.6), life = 1 - age / 1400; if (life <= 0 || reduced || layout === 'center') continue; const n = Math.max(32, (rr * 7) | 0); for (let q = 0; q < n; q++) { const a = (q / n) * Math.PI * 2, X = (w.x + Math.cos(a) * rr) | 0, Y = (w.y + Math.sin(a) * rr) | 0; if (life < BAYER[(Y & 3) * 4 + (X & 3)] * 0.85 || Y * C > clipY || Y * C < 72 || (layout === 'hero' && W >= 760 && X * C < W * 0.5)) continue; /* never over the copy */ put(X, Y, ACC); put(X + Math.sign(Math.cos(a)), Y + Math.sign(Math.sin(a)), ACC); } }

    // intro: the sphere condenses out of one-bit noise
    if (intro < 1 && layout === 'hero') { const k = (1 - intro) * 0.11, sx0 = Math.max(0, (cx - R * 1.9) | 0), sx1 = Math.min(bw, (cx + R * 1.9) | 0), sy0 = Math.max((72 / C) | 0, (cy - R * 1.9) | 0), sy1 = Math.min(bh, (cy + R * 1.9) | 0); for (let j = sy0; j < sy1; j++) for (let i = sx0; i < sx1; i++) if (Math.random() < k && j * C < clipY && (i - cx) ** 2 + (j - cy) ** 2 < R * R * 3.2) put(i, j, INK); }

    // sphere: inverse-rotate each visible cell's normal into texture space
    const Rr = R * (0.86 + 0.14 * intro);
    const cr = Math.cos(rot + tiltY), sr = Math.sin(rot + tiltY), ct = Math.cos(0.3 + tiltX), st = Math.sin(0.3 + tiltX);
    const L = [-0.5, -0.62, 0.6], seamN = [0.38, 0.92, 0.1];
    const x0 = Math.max(0, (cx - Rr * 1.25) | 0), x1 = Math.min(bw, (cx + Rr * 1.25) | 0), y0 = Math.max(0, (cy - Rr * 1.25) | 0), y1 = Math.min(bh, (cy + Rr * 1.25) | 0);
    const waveR = waves.map((w) => ({ x: w.x, y: w.y, r: (now - w.t) * 0.18, life: 1 - (now - w.t) / 1400 }));
    for (let j = y0; j < y1; j++) for (let i = x0; i < x1; i++) {
      let sx = i, sy = j;
      // pointer lens: cells near the cursor sample from further away = the surface dents away from you
      const dx = i - mx, dy = j - my, dd = dx * dx + dy * dy;
            if (dd < 3600 && !reduced) { const f = (1 - dd / 3600) ** 2 * 30; sx += (dx / (Math.sqrt(dd) + 0.5)) * f; sy += (dy / (Math.sqrt(dd) + 0.5)) * f; }
      for (const w of waveR) { const wd = Math.hypot(i - w.x, j - w.y), g = Math.abs(wd - w.r); if (g < 6 && w.life > 0) { const k = (1 - g / 6) * 4 * w.life; sx += ((i - w.x) / (wd + 1)) * k; sy += ((j - w.y) / (wd + 1)) * k; } }
      const nx = (sx - cx) / Rr, ny = (sy - cy) / Rr, r2 = nx * nx + ny * ny;
      if (r2 > 1) continue;
      const nz = Math.sqrt(1 - r2);
      // view → object space (undo tilt, then spin)
      const oy = ny * ct + nz * st, oz0 = -ny * st + nz * ct;
      const ox = nx * cr + oz0 * sr, oz = -nx * sr + oz0 * cr;
      const lon = Math.atan2(oz, ox) / (Math.PI * 2) + 0.5, lat = Math.acos(Math.max(-1, Math.min(1, oy))) / Math.PI;
      const tex = TEX[((lat * (TH - 1)) | 0) * TW + ((lon * (TW - 1)) | 0)];
      const ndl = Math.max(0, nx * L[0] + ny * L[1] + nz * L[2]);
      let lum = ndl * 0.82 + (W < 760 ? 0.13 : 0.05) + Math.pow(ndl, 14) * 0.5; // diffuse + a tight highlight: reads as a lit object, not a flat grid
      lum *= 0.45 + tex * 0.75;
      lum *= density * breathe;
      if (dd < 3600 && !reduced && mouse.active) lum *= 1 + 1.9 * Math.exp(-(((Math.sqrt(dd) - 22) / 12) ** 2)) + 0.5 * (1 - dd / 3600) ** 2; if (dd < 3600 && mouse.active) lum = Math.min(lum, 0.68); if (mouse.active && !reduced && dd < 420 && ((i + j) & 1) === 0) { put(i, j, INK); continue; } /* the pointer is a torch: the cells it nears light up */
      if (r2 > 0.93) lum = Math.max(lum, 0.55 * (r2 - 0.93) / 0.07); // rim light keeps the silhouette crisp
      // seam: a great circle through the sphere; once the key is public it opens, with accent at its lips
      const sd = Math.abs(ox * seamN[0] + oy * seamN[1] + oz * seamN[2]);
      const gap = seam * 0.06;
      const b = BAYER[(j & 3) * 4 + (i & 3)];
      if (sd < gap) continue;
      if (sd < gap + 0.035 * seam && nz > 0.05) { if (((i * 7 + j * 13 + ((t * 9) | 0)) % 5) < 3) put(i, j, ACC); continue; }
      /* while a scan runs, a reading line sweeps the sphere top to bottom, the key being read, cell by cell */
      if (loading > 0.05) { const band = -0.95 + ((t * 0.55) % 1) * 1.9; if (Math.abs(ny - band) < 0.6 / Rr && (i & 1) === 0) { put(i, j, ACC); continue; } if (ny < band && ny > band - 0.25) lum *= 1 + loading * 0.8 * (1 - (band - ny) / 0.25); }
      // a click leaves a rose ring that travels out from where you pressed: the touch reads apart from the hover
      if (waveR.some((w) => w.life > 0.2 && Math.abs(Math.hypot(i - w.x, j - w.y) - w.r) < 1.7) && ((i + j) & 1) === 0) { put(i, j, ACC); continue; }
      // during the intro each cell joins at its own moment (hash), so the sphere assembles rather than scales
      if (intro < 1 && ((((i * 73856093) ^ (j * 19349663)) >>> 0) % 997) / 997 > intro * 1.1) continue;
      if (lum > b) put(i, j, INK);
    }

    // 7702 delegate: a dotted orbit = code acting with your authority
    if (ring) {
      const k = ease(Math.min(1, Math.max(0, (now - ring.t) / 900)));
      for (let q = 0; q < 200 * k; q++) {
        const a = (q / 200) * Math.PI * 2 + t * 0.3;
        const OR = layout === 'hero' && W >= 760 ? 1.17 : 1.3; /* on the wide hero the orbit stays clear of the headline */
        const X = Math.cos(a) * OR, Z = Math.sin(a) * OR;
        if (Z < -0.2 && Math.abs(X) < 1) continue; // passes behind the sphere
        if (q % 2 === 0) put(cx + X * Rr, cy + (Z * 0.22 + X * 0.1) * Rr, ring.risky ? ACC : INK);
      }
    }

    // threads: ink streams inward; thicker and denser = more dollars at risk
    for (const th of threads) {
      const vis = th.quantum ? breakMode : 1;
      if (vis < 0.02) continue;
      const grow = ease(Math.min(1, Math.max(0, (now - th.t) / 1000))) * vis;
      const cutK = th.cutAt ? Math.min(1, Math.max(0, (now - th.cutAt) / 850)) : 0;
      if (cutK >= 1) continue;
      const keep = 1 - cutK * cutK * (3 - 2 * cutK);
      const steps = Math.round(Math.hypot(th.ax - th.bx, th.ay - th.by) * 1.2), flow = (t * (0.08 + th.w * 0.12)) % 1;
      const col = th.risky ? ACC : INK, thick = th.w > 0.66 ? 2 : th.w > 0.25 ? 1 : 0;
      if (cutK > 0 && cutK < 0.45) { const k = cutK / 0.45, dx = th.ax - th.bx, dy = th.ay - th.by, L = Math.hypot(dx, dy) || 1; for (let s = 0; s < 7; s++) { const a = Math.atan2(dy, dx) + (s - 3) * 0.5, r = 2 + k * R * 0.22 * (0.6 + (s % 3) * 0.2); if ((s + (k * 10 | 0)) % 3 !== 0) put(th.bx + Math.cos(a) * r, th.by + Math.sin(a) * r, ACC); } } // the snap: a few rose grains thrown off where it let go
      if (grow > 0.05 && cutK < 0.85) for (let p = -2; p <= 2; p++) for (let q2 = -2; q2 <= 2; q2++) if (Math.abs(p) + Math.abs(q2) < 4 && th.ay * C > 72) put(th.ax + p, th.ay + q2, col); // the anchor: the other party
      for (let q = 0; q < steps * grow * keep; q++) {
        const u = q / steps;
        if ((((u - flow) * 40) % 1 + 1) % 1 > 0.55 + th.w * 0.3) continue;
        const X = bez(u, th.ax, th.mx, th.bx), Y = bez(u, th.ay, th.my, th.by);
        if (Y * C > clipY || Y * C < 72) continue;
        put(X, Y, col); if (thick) put(X + 1, Y, col); if (thick > 1) { put(X, Y + 1, col); put(X + 1, Y + 1, col); }
      }
    }

    bctx.putImageData(img, 0, 0);
    ctx.drawImage(buf, 0, 0, bw * C, bh * C);

    // labels in real type, on the full-resolution canvas
    ctx.font = '500 14px Hanken, system-ui, sans-serif'; ctx.textBaseline = 'bottom';
    const placed = [];
    for (const th of labels ? [...threads].sort((p, q) => (q.quantum ? 1 : 0) - (p.quantum ? 1 : 0)) : []) {
      if (W < 760) { /* phones: a number beside each anchor; the key under the hero names it */ if ((th.quantum && breakMode < 0.9) || (!th.label && !th.quantum) || (now - th.t) < 1000 || th.cutAt) continue; ctx.save(); ctx.font = '700 16px Hanken, system-ui, sans-serif'; ctx.textAlign = 'right'; ctx.fillStyle = th.risky ? '#ff5c8a' : '#f4f4f1'; ctx.globalAlpha = Math.min(1, (now - th.t - 1000) / 300); ctx.textAlign = 'left'; ctx.lineWidth = 4; ctx.strokeStyle = '#000'; const num = String(th.quantum ? threads.filter((x) => !x.quantum).length + 1 : threads.indexOf(th) + 1); ctx.strokeText(num, th.ax * C + 9, th.ay * C + 4); ctx.fillText(num, th.ax * C + 9, th.ay * C + 4); ctx.restore(); continue; }
      const vis = th.quantum ? breakMode : 1;
      const grow = Math.min(1, Math.max(0, (now - th.t) / 1000)) * vis;
      if ((now - th.t) < 1000 || vis < 0.9 || !th.label || th.cutAt) continue; // a label appears only once its thread has landed
      const X = th.ax * C, Y = th.ay * C; // the label names the anchor it sits beside
      ctx.globalAlpha = Math.min(1, (now - th.t - 1000) / 300) * (th.quantum ? breakMode : 1);
      ctx.fillStyle = th.risky ? '#ff5c8a' : '#f4f4f1';
      // try above the anchor, then below, on one line, then two; take the first spot that touches no ink:
      // not the sphere, not the orbit, not any thread, not another label
      const lines1 = [th.label], cut = th.label.search(/ (0x|· )/), lines2 = cut > 0 ? [th.label.slice(0, cut), th.label.slice(cut + 1).replace(/^· /, '')] : lines1;
      const hits = (x0, y0, x1, y1) => {
        const sx = cx * C, sy = cy * C, sr = R * C + 14, nx = Math.max(x0, Math.min(sx, x1)), ny = Math.max(y0, Math.min(sy, y1));
        if ((nx - sx) ** 2 + (ny - sy) ** 2 < sr * sr) return true;
        if (ring) { const OR = layout === 'hero' && W >= 760 ? 1.17 : 1.3; for (let q = 0; q < 120; q++) { const a = (q / 120) * Math.PI * 2, X = Math.cos(a) * OR, Z = Math.sin(a) * OR, px = (cx + X * Rr) * C, py = (cy + (Z * 0.22 + X * 0.1) * Rr) * C; if (px > x0 - 6 && px < x1 + 6 && py > y0 - 6 && py < y1 + 6) return true; } }
        for (const o of threads) { if (o.quantum && breakMode < 0.5) continue; for (let u = 0.04; u < 0.97; u += 0.03) { const px = bez(u, o.ax, o.mx, o.bx) * C, py = bez(u, o.ay, o.my, o.by) * C; if (px > x0 - 4 && px < x1 + 4 && py > y0 - 4 && py < y1 + 4) return true; } }
        return placed.some((p) => x0 < p.x1 + 8 && x1 + 8 > p.x0 && y0 < p.y1 + 4 && y1 + 4 > p.y0);
      };
      let spot = null;
      for (const lines of [lines1, lines2]) {
        const w = Math.max(...lines.map((s) => ctx.measureText(s).width)), hgt = lines.length * 18;
        for (const top of [Y - 12 - hgt, Y + 12]) {
          const x0 = Math.max(24, X - w + 6), y0 = Math.max(76, Math.min(clipY - 8 - hgt, top));
          if (!hits(x0, y0, x0 + w, y0 + hgt)) { spot = { lines, w, x0, y0, hgt }; break; }
        }
        if (spot) break;
      }
      if (!spot) { const w = Math.max(...lines2.map((s) => ctx.measureText(s).width)); spot = { lines: lines2, w, x0: Math.max(24, X - w + 6), y0: Math.max(76, Y + 12), hgt: lines2.length * 18, crowded: true }; }
      placed.push({ x0: spot.x0, y0: spot.y0, x1: spot.x0 + spot.w, y1: spot.y0 + spot.hgt });
      if (spot.y0 + spot.hgt > clipY - 4) continue;
      // a thin black halo instead of a box: the label reads, and the ink around it stays; right-aligned to the anchor
      // no free spot: clear a quiet plate behind the label so no thread runs through the words
      if (spot.crowded) { ctx.save(); ctx.globalAlpha = 1; ctx.fillStyle = '#000'; ctx.fillRect(spot.x0 - 6, spot.y0 + 2, spot.w + 12, spot.hgt + 2); ctx.restore(); }
      ctx.lineWidth = 4; ctx.lineJoin = 'round'; ctx.strokeStyle = '#000';
      spot.lines.forEach((s, k) => { const sw = ctx.measureText(s).width, x = spot.x0 + spot.w - sw, y = spot.y0 + 18 * (k + 1) - 2; ctx.strokeText(s, x, y); if (k) ctx.globalAlpha *= 0.8; ctx.fillText(s, x, y); });
    }
    ctx.globalAlpha = 1;
    // the dotted orbit names itself, under the sphere
    if (labels && ring?.label && W >= 760 && now - ring.t > 700) {
      // the label sits just outside the orbit's outer tip, on the orbit's own line, so it plainly names the orbit
      const OR = layout === 'hero' && W >= 760 ? 1.17 : 1.3, tipX = (cx - OR * Rr) * C, tipY = (cy - 0.1 * OR * Rr) * C;
      const w = ctx.measureText(ring.label).width, lx = tipX - 30 - w, ly = tipY + 6;
      // a short dotted leader ties the label to the orbit it names
      if (lx > 24 && ly < clipY - 8) { ctx.save(); ctx.globalAlpha = 0.7; ctx.fillStyle = ring.risky ? '#ff5c8a' : '#a8a8a1'; for (let x = lx + w + 6; x < tipX - 4; x += 4) ctx.fillRect(x, tipY - 1, 2, 2); ctx.restore(); }
      if (lx > 24 && ly < clipY - 8) { ctx.lineWidth = 4; ctx.lineJoin = 'round'; ctx.strokeStyle = '#000'; ctx.strokeText(ring.label, lx, ly); ctx.fillStyle = ring.risky ? '#ff5c8a' : '#a8a8a1'; ctx.fillText(ring.label, lx, ly); }
    }
    waves =waves.filter((w) => now - w.t < 1400);
    if ((!reduced && now - lastActive < 10000) || waves.length || loadingTarget || Math.abs(loading) > 0.01 || threads.some((th) => now - th.t < 1400 || (th.cutAt && now - th.cutAt < 1000))) schedule();
  }
  const schedule = () => { if (!raf) raf = requestAnimationFrame(frame); };
  const wake = () => { lastActive = performance.now(); schedule(); };
  document.addEventListener('visibilitychange', () => { if (!document.hidden) wake(); });

  if (interactive) addEventListener('pointermove', (e) => { const r = canvas.getBoundingClientRect(); mouse = { x: e.clientX - r.left, y: e.clientY - r.top, active: e.pointerType === 'mouse' }; if (reduced) schedule(); else if (r.bottom > 0 && r.top < innerHeight) wake(); }, { passive: true });
  document.addEventListener('pointerleave', () => { mouse = { x: -1e4, y: -1e4, active: false }; });
  if (interactive) canvas.addEventListener('pointerdown', (e) => { const r = canvas.getBoundingClientRect(); waves.push({ x: (e.clientX - r.left) / C, y: (e.clientY - r.top) / C, t: performance.now() }); wake(); });
  // a resize clears the canvas: redraw in the same frame, so the sphere never blinks out
  const redraw = () => { if (raf) { cancelAnimationFrame(raf); raf = 0; } frame(performance.now()); };
  new ResizeObserver(() => { resize(); redraw(); }).observe(canvas);
  new IntersectionObserver(([e]) => { visible = e.isIntersecting; if (visible) schedule(); }).observe(canvas);
  resize(); schedule();

  const short = (x) => x.slice(0, 6) + '…' + x.slice(-4);
  return {
    // report → shape: balance sets ink density, a public key opens the seam, authorities become threads, a delegate an orbit
    show(report, opts = {}) {
      const now = performance.now();
      density = 0.42 + Math.min(0.58, Math.log10(1 + (report.totalUsd || 0)) / 6);
      seamTarget = report.key?.exposed ? 1 : 0;
      const max = Math.max(1, ...report.authorities.map((a) => a.atRiskUsd));
      // same order as the list under the hero: revoke-first spenders lead, then by dollars
      const hotA = (a) => a.spenderType === 'eoa' || a.spenderType === '7702' || (a.control?.upgradeable && ['eoa', '7702'].includes(a.control?.upgrader?.kind)) || (a.verified === false && a.unlimited);
      threads = [...report.authorities].sort((x, y) => hotA(y) - hotA(x) || y.atRiskUsd - x.atRiskUsd).slice(0, 6).map((a) => ({ sp: (a.spender || '').toLowerCase(), w: Math.max(hotA(a) ? 0.45 : 0.15, a.atRiskUsd / max), risky: hotA(a), label: `${/^(ERC1967Proxy|TransparentUpgradeableProxy|BeaconProxy|UUPSProxy)$/i.test(a.spenderName || '') ? 'Upgradeable contract ' + short(a.spender) : a.spenderName || (a.spenderType === 'eoa' ? 'Personal wallet ' : a.verified === false ? 'Unverified contract ' : '') + short(a.spender)} · ${a.token.symbol}` }));
      // threads arrive one by one (≈90 ms apart, gaps shrinking); the risky ones land last, where the eye ends
      [...threads].sort((p, q) => Number(p.risky) - Number(q.risky) || q.w - p.w).forEach((th, i) => { th.t = now + 220 + i * 90 - i * i * 4; });
      if (report.key?.exposed && report.totalUsd > 0) threads.push({ quantum: true, t: now, w: 1, risky: true, label: 'Anyone who can break ECDSA · everything' });
      ring = report.key?.delegate ? { t: now + 150, risky: report.key.delegate.verified === false, label: report.key.delegate.verified === false ? 'Unverified 7702 code' : 'EIP-7702 code' } : null;
      if (opts.settled) { threads.forEach((th) => (th.t = now - 1600)); if (ring) ring.t = now - 1600; } // after a revoke: no second arrival, the cut is the event
      layoutThreads(); wake();
    },
    // a confirmed revoke: each revoked thread snaps at the sphere and is drawn back to its holder
    cut(spenders) {
      const now = performance.now(), set = new Set(spenders.map((x) => String(x).toLowerCase()));
      let n = 0; threads.forEach((th) => { if (th.sp && set.has(th.sp) && !th.cutAt) { th.cutAt = reduced ? now - 2000 : now + n++ * 120; } });
      wake(); return new Promise((ok) => setTimeout(ok, reduced ? 0 : 950 + n * 120));
    },
    setBreak(on) { breakTarget = on ? 1 : 0; threads.filter((x) => x.quantum).forEach((x) => (x.t = performance.now())); wake(); },
    reset() { threads = []; ring = null; seamTarget = 0; breakTarget = 0; density = 0.62; wake(); },
    setClip(y) { if (Math.abs(y - clipY) < 2) return; clipY = y; resize(); redraw(); },
    setLoading(on) { loadingTarget = on ? 1 : 0; wake(); },
    // scripted states for the scroll story: no numbers, only the shapes the result uses
    story(step) {
      const now = performance.now();
      density = 0.78; seamTarget = step === 'idle' ? 0 : 1; breakTarget = step === 'break' ? 1 : 0;
      const n = step === 'approvals' || step === 'break' ? 4 : 0;
      threads = Array.from({ length: n }, (_, i) => ({ t: now + i * 140, w: [0.9, 0.5, 0.3, 0.15][i], risky: i === 0, label: '' }));
      if (step === 'break') threads.push({ quantum: true, t: now, w: 1, risky: true, label: '' }), threads.forEach((x) => (x.risky = true));
      ring = step === 'approvals' || step === 'break' ? { t: now, risky: false } : null;
      layoutThreads(); wake();
    },
    skipIntro() { born = performance.now() - 5000; wake(); },
  };
}
