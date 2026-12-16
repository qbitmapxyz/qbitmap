// Qbitmap logo, drawn the way the hero sphere is drawn: a lit sphere, ordered (Bayer 4×4) one-bit dither, a rose seam
// (the public key, once it is out) and one thread leaving the sphere at the lower right, which turns the O into a Q.
// Output: SVG strings on a pixel grid (crispEdges), so the mark is literally a bitmap.
import { writeFileSync, mkdirSync } from 'node:fs';

const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5].map((v) => (v + 0.5) / 16);
const INK = '#f4f4f1', ACC = '#ff5c8a', BG = '#000';
const norm = (v) => { const l = Math.hypot(...v); return v.map((x) => x / l); };

// grid N cells; returns Map "i,j" -> colour
export function sphere(N, { tail = 'rose', seam = true, gap = 0.05, lip = 0.07, tailLen = 0.2, thick = 2, cx = N * 0.46, cy = N * 0.46, R = N * 0.36, density = 1 } = {}) {
  const px = new Map();
  const L = norm([-0.55, -0.62, 0.56]);
  const S = norm([0.55, 0.5, 0.67]); // seam plane: its visible arc hugs the upper-left rim, as on the hero
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const nx = (i + 0.5 - cx) / R, ny = (j + 0.5 - cy) / R, r2 = nx * nx + ny * ny;
    if (r2 > 1) continue;
    const nz = Math.sqrt(1 - r2);
    const ndl = Math.max(0, nx * L[0] + ny * L[1] + nz * L[2]);
    let lum = (ndl * 0.8 + 0.16 + ndl ** 14 * 0.5) * density;
    if (r2 > 0.8) lum = Math.max(lum, 0.75 * (r2 - 0.8) / 0.2); // rim light: the silhouette stays a circle
    if (seam) {
      const sd = nx * S[0] + ny * S[1] + nz * S[2];
      if (Math.abs(sd) < gap) continue; // the open seam
      if (Math.abs(sd) < gap + lip && nz > 0.02) { px.set(i + ',' + j, ACC); continue; }
    }
    if (lum > BAYER[(j & 3) * 4 + (i & 3)]) px.set(i + ',' + j, INK);
  }
  if (tail) {
    // the thread: from just past the rim at 45° down-right to the corner, two cells thick, square end
    const col = tail === 'rose' ? ACC : INK;
    const a = Math.PI / 4, start = R + 1, end = R + 1 + N * tailLen;
    for (let s = start; s <= end; s += 0.25) {
      const x = cx + Math.cos(a) * s, y = cy + Math.sin(a) * s;
      for (const [dx, dy] of (thick > 1 ? [[0, 0], [1, 0], [0, 1]] : [[0, 0]])) { const i = Math.floor(x) + dx, j = Math.floor(y) + dy; if (i < N && j < N) px.set(i + ',' + j, col); }
    }
    const k = thick + 1, e = Math.min(N - k, Math.floor(cx + Math.cos(a) * end) - 1);
    for (let dj = 0; dj < k; dj++) for (let di = 0; di < k; di++) px.set((e + di) + ',' + (e + dj), col);
  }
  return px;
}

export function toSvg(px, N, { bg = BG, size = null } = {}) {
  const byCol = {};
  for (const [k, c] of px) { const [i, j] = k.split(',').map(Number); (byCol[c] ||= []).push([i, j]); }
  let body = '';
  for (const [c, cells] of Object.entries(byCol)) {
    // merge horizontal runs per row: fewer nodes, no seams
    const rows = {};
    for (const [i, j] of cells) (rows[j] ||= []).push(i);
    let d = '';
    for (const [j, is] of Object.entries(rows)) { is.sort((a, b) => a - b); let s = is[0], p = is[0]; for (const i of [...is.slice(1), Infinity]) { if (i === p + 1) { p = i; continue; } d += `M${s} ${j}h${p - s + 1}v1h-${p - s + 1}z`; s = p = i; } }
    body += `<path fill="${c}" d="${d}"/>`;
  }
  const wh = size ? ` width="${size}" height="${size}"` : '';
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${N} ${N}"${wh} shape-rendering="crispEdges">${bg ? `<rect width="${N}" height="${N}" fill="${bg}"/>` : ''}${body}</svg>`;
}

if (import.meta.url === `file:///${process.argv[1].replace(/\\/g, '/')}`) {
  const out = 'logos/qbitmap-v2/';
  mkdirSync(out, { recursive: true });
  const big = { cx: 64 * 0.44, cy: 64 * 0.44, R: 64 * 0.36 };
  const v = {
    'a-q-rose-64': toSvg(sphere(64, { ...big, tail: 'rose', thick: 3, gap: 0.035, lip: 0.05 }), 64),
    'b-q-ink-64': toSvg(sphere(64, { ...big, tail: 'ink', thick: 3, gap: 0.035, lip: 0.05 }), 64),
    'c-seam-64': toSvg(sphere(64, { tail: null, cx: 32, cy: 32, R: 26, gap: 0.035, lip: 0.05 }), 64),
    'a-q-rose-32': toSvg(sphere(32, { cx: 14, cy: 14, R: 11.5, tail: 'rose', thick: 2 }), 32),
    'b-q-ink-32': toSvg(sphere(32, { cx: 14, cy: 14, R: 11.5, tail: 'ink', thick: 2 }), 32),
    'c-seam-32': toSvg(sphere(32, { tail: null, cx: 16, cy: 16, R: 13 }), 32),
    'a-q-rose-16': toSvg(sphere(16, { cx: 7, cy: 7, R: 6, tail: 'rose', thick: 1, tailLen: 0.22, gap: 0.08, lip: 0.14 }), 16),
    'b-q-ink-16': toSvg(sphere(16, { cx: 7, cy: 7, R: 6, tail: 'ink', thick: 1, tailLen: 0.22, gap: 0.08, lip: 0.14 }), 16),
    'c-seam-16': toSvg(sphere(16, { tail: null, cx: 8, cy: 8, R: 6.8, gap: 0.08, lip: 0.14 }), 16),
  };
  for (const [k, s] of Object.entries(v)) writeFileSync(out + k + '.svg', s);
  writeFileSync(out + 'a-q-rose-48-clear.svg', toSvg(sphere(64, { ...big, tail: 'rose', thick: 3, gap: 0.035, lip: 0.05 }), 64, { bg: null }));
  writeFileSync(out + 'b-q-ink-48-clear.svg', toSvg(sphere(64, { ...big, tail: 'ink', thick: 3, gap: 0.035, lip: 0.05 }), 64, { bg: null }));
  writeFileSync(out + 'c-seam-48-clear.svg', toSvg(sphere(64, { tail: null, cx: 32, cy: 32, R: 26, gap: 0.035, lip: 0.05 }), 64, { bg: null }));
  console.log(Object.keys(v).join(' '));
}

// 16 px: the Bayer field turns to noise at this size, so the favicon uses a clean rim, three dither levels,
// a one-pixel rose seam inside the upper-left rim and a short tail.
export function favicon16({ tail = 'rose' } = {}) {
  const px = new Map(), N = 16, cx = 7, cy = 7, R = 6.4;
  const L = norm([-0.6, -0.65, 0.45]);
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const dx = i + 0.5 - cx, dy = j + 0.5 - cy, d = Math.hypot(dx, dy);
    if (d > R) continue;
    const ang = Math.atan2(dy, dx) * 180 / Math.PI; // 0 = right, -90 = up
    if (d > R - 0.95) { if (!(ang > 25 && ang < 65) || tail === null) px.set(i + ',' + j, INK); continue; } // rim, open where the tail leaves
    if (d > R - 1.9 && (ang < -95 || ang > 170)) { px.set(i + ',' + j, ACC); continue; } // seam
    const nx = dx / R, ny = dy / R, nz = Math.sqrt(Math.max(0, 1 - nx * nx - ny * ny));
    const ndl = nx * L[0] + ny * L[1] + nz * L[2];
    const on = ndl > 0.72 || (ndl > 0.42 && (i + j) % 2 === 0) || (ndl > 0.12 && i % 2 === 0 && j % 2 === 0);
    if (on) px.set(i + ',' + j, INK);
  }
  if (tail) { const col = tail === 'rose' ? ACC : INK; for (const [i, j] of [[11, 11], [12, 12], [12, 11], [11, 12], [13, 13], [14, 14], [13, 14], [14, 13]]) px.set(i + ',' + j, col); }
  return px;
}
