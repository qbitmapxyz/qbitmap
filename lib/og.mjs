// Share image for one scan result (1200×630 PNG), drawn the same way as the site: a one-bit ordered-dither sphere made
// from the wallet's own data, and text in a 5×7 pixel face. No image library: an indexed 3-colour PNG built by hand.
import { deflateSync } from 'node:zlib';

const W = 1200, H = 630, C = 2, GW = W / C, GH = H / C; // drawn on a 600×315 grid of 2-px cells
const PAL = [[0, 0, 0], [244, 244, 241], [255, 92, 138], [122, 122, 116]]; // black, ink, accent, mute
const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5].map((v) => (v + 0.5) / 16);

// 5×7 glyphs, one 5-bit row per entry (bit 4 = leftmost column).
const F = {
  A: [14, 17, 17, 31, 17, 17, 17], B: [30, 17, 17, 30, 17, 17, 30], C: [14, 17, 16, 16, 16, 17, 14], D: [28, 18, 17, 17, 17, 18, 28],
  E: [31, 16, 16, 30, 16, 16, 31], F: [31, 16, 16, 30, 16, 16, 16], G: [14, 17, 16, 23, 17, 17, 15], H: [17, 17, 17, 31, 17, 17, 17],
  I: [14, 4, 4, 4, 4, 4, 14], J: [7, 2, 2, 2, 2, 18, 12], K: [17, 18, 20, 24, 20, 18, 17], L: [16, 16, 16, 16, 16, 16, 31],
  M: [17, 27, 21, 21, 17, 17, 17], N: [17, 17, 25, 21, 19, 17, 17], O: [14, 17, 17, 17, 17, 17, 14], P: [30, 17, 17, 30, 16, 16, 16],
  Q: [14, 17, 17, 17, 21, 18, 13], R: [30, 17, 17, 30, 20, 18, 17], S: [15, 16, 16, 14, 1, 1, 30], T: [31, 4, 4, 4, 4, 4, 4],
  U: [17, 17, 17, 17, 17, 17, 14], V: [17, 17, 17, 17, 17, 10, 4], W: [17, 17, 17, 21, 21, 21, 10], X: [17, 17, 10, 4, 10, 17, 17],
  Y: [17, 17, 17, 10, 4, 4, 4], Z: [31, 1, 2, 4, 8, 16, 31],
  0: [14, 17, 19, 21, 25, 17, 14], 1: [4, 12, 4, 4, 4, 4, 14], 2: [14, 17, 1, 2, 4, 8, 31], 3: [31, 2, 4, 2, 1, 17, 14],
  4: [2, 6, 10, 18, 31, 2, 2], 5: [31, 16, 30, 1, 1, 17, 14], 6: [6, 8, 16, 30, 17, 17, 14], 7: [31, 1, 2, 4, 8, 8, 8],
  8: [14, 17, 17, 14, 17, 17, 14], 9: [14, 17, 17, 15, 1, 2, 12],
  ' ': [0, 0, 0, 0, 0, 0, 0], '%': [24, 25, 2, 4, 8, 19, 3], $: [4, 15, 20, 14, 5, 30, 4], '.': [0, 0, 0, 0, 0, 12, 12],
  ',': [0, 0, 0, 0, 12, 4, 8], '-': [0, 0, 0, 31, 0, 0, 0], ':': [0, 12, 12, 0, 12, 12, 0], '/': [0, 1, 2, 4, 8, 16, 0],
  '·': [0, 0, 0, 12, 12, 0, 0], "'": [12, 4, 8, 0, 0, 0, 0], '?': [14, 17, 1, 2, 4, 0, 4], '!': [4, 4, 4, 4, 4, 0, 4],
  '=': [0, 0, 31, 0, 31, 0, 0], x: [0, 0, 17, 10, 4, 10, 17], '(': [2, 4, 8, 8, 8, 4, 2], ')': [8, 4, 2, 2, 2, 4, 8], '+': [0, 4, 4, 31, 4, 4, 0], '–': [0, 0, 0, 31, 0, 0, 0], '…': [0, 0, 0, 0, 0, 0, 21],
};

function crc32(buf) {
  let c, crc = 0xffffffff;
  for (let n = 0; n < buf.length; n++) { c = (crc ^ buf[n]) & 0xff; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; crc = (crc >>> 8) ^ c; }
  return (crc ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
function png(grid) { // grid: Uint8Array GW×GH palette indices → W×H PNG, 2-bit indexed
  const rowBytes = W / 4, raw = Buffer.alloc((rowBytes + 1) * H);
  for (let y = 0; y < H; y++) {
    const o = y * (rowBytes + 1), gy = (y / C) | 0;
    for (let x = 0; x < W; x += 4) {
      let b = 0;
      for (let k = 0; k < 4; k++) b |= grid[gy * GW + (((x + k) / C) | 0)] << (6 - 2 * k);
      raw[o + 1 + x / 4] = b;
    }
  }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(W, 0); ihdr.writeUInt32BE(H, 4); ihdr[8] = 2; ihdr[9] = 3;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('PLTE', Buffer.from(PAL.flat())), chunk('IDAT', deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}

function text(g, s, x, y, scale, col) {
  let cx = x;
  for (const c0 of String(s)) { const ch = F[c0] ? c0 : c0.toUpperCase();
    const rows = F[ch] || F['?'];
    for (let r = 0; r < 7; r++) for (let c = 0; c < 5; c++) if (rows[r] & (16 >> c))
      for (let dy = 0; dy < scale; dy++) for (let dx = 0; dx < scale; dx++) { const px = cx + c * scale + dx, py = y + r * scale + dy; if (px >= 0 && py >= 0 && px < GW && py < GH) g[py * GW + px] = col; }
    cx += 6 * scale;
  }
  return cx - x;
}
const textWidth = (s, scale) => String(s).length * 6 * scale - scale;

// Deterministic value noise from the address, so one wallet always draws the same sphere.
function noiseFrom(seed) {
  let h = 2166136261; for (const ch of seed) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  const rnd = () => ((h = Math.imul(h ^ (h >>> 15), 2246822507) ^ Math.imul(h ^ (h >>> 13), 3266489909)) >>> 0) / 4294967296;
  const n = 12, G = Array.from({ length: n * n }, rnd);
  return (u, v) => { const x = u * n, y = v * n, x0 = Math.floor(x), y0 = Math.floor(y), tx = x - x0, ty = y - y0, at = (i, j) => G[((j % n + n) % n) * n + ((i % n + n) % n)];
    const sx = tx * tx * (3 - 2 * tx), sy = ty * ty * (3 - 2 * ty), a = at(x0, y0) + (at(x0 + 1, y0) - at(x0, y0)) * sx, b = at(x0, y0 + 1) + (at(x0 + 1, y0 + 1) - at(x0, y0 + 1)) * sx; return a + (b - a) * sy; };
}

function sphere(g, r, cx, cy, R) {
  const noise = noiseFrom(r.address || '0x');
  const density = r.grade == null ? 0 : 0.42 + Math.min(0.58, Math.log10(1 + (r.totalUsd || 0)) / 6);
  const seam = r.key?.exposed ? 1 : 0, L = [-0.5, -0.62, 0.6], N = [0.38, 0.92, 0.1], rot = 0.6, ct = Math.cos(0.3), st = Math.sin(0.3), cr = Math.cos(rot), sr = Math.sin(rot);
  for (let j = cy - R - 2; j < cy + R + 2; j++) for (let i = cx - R - 2; i < cx + R + 2; i++) {
    const nx = (i - cx) / R, ny = (j - cy) / R, r2 = nx * nx + ny * ny;
    if (r2 > 1 || i < 0 || j < 0 || i >= GW || j >= GH) continue;
    const nz = Math.sqrt(1 - r2), oy = ny * ct + nz * st, oz0 = -ny * st + nz * ct, ox = nx * cr + oz0 * sr, oz = -nx * sr + oz0 * cr;
    const lon = Math.atan2(oz, ox) / (Math.PI * 2) + 0.5, lat = Math.acos(Math.max(-1, Math.min(1, oy))) / Math.PI;
    let lum = (Math.max(0, nx * L[0] + ny * L[1] + nz * L[2]) * 0.9 + 0.08) * (0.45 + noise(lon * 2, lat) * 0.75) * density;
    if (r2 > 0.93) lum = Math.max(lum, 0.55 * (r2 - 0.93) / 0.07);
    const sd = Math.abs(ox * N[0] + oy * N[1] + oz * N[2]);
    if (sd < seam * 0.06) continue;
    if (seam && sd < 0.095 && nz > 0.05) { if ((i * 7 + j * 13) % 5 < 3) g[j * GW + i] = 2; continue; }
    if (lum > BAYER[(j & 3) * 4 + (i & 3)]) g[j * GW + i] = 1;
  }
  // authorities: dotted threads from the right edge into the sphere, rose when risky
  const auth = (r.authorities || []).slice(0, 5), n = auth.length;
  auth.forEach((a, k) => {
    const ang = (n <= 1 ? 0.42 : -0.62 + (1.5 * k) / (n - 1)) * Math.PI * 0.5, far = 420;
    const ax = cx + Math.cos(ang) * far, ay = cy - Math.sin(ang) * far, bx = cx + Math.cos(ang) * R * 0.92, by = cy - Math.sin(ang) * R * 0.92;
    const mx = (ax + bx) / 2 - Math.sin(ang) * R * 0.45, my = (ay + by) / 2 - Math.cos(ang) * R * 0.45;
    const risky = a.spenderType === 'eoa' || a.spenderType === '7702' || (a.verified === false && a.unlimited);
    for (let q = 0; q < 600; q++) { if (q % 3) continue; const u = q / 600, X = (1 - u) ** 2 * ax + 2 * (1 - u) * u * mx + u * u * bx, Y = (1 - u) ** 2 * ay + 2 * (1 - u) * u * my + u * u * by; const xi = X | 0, yi = Y | 0; if (xi >= 0 && yi >= 4 && xi < GW && yi < 262 && xi > GW * 0.5) g[yi * GW + xi] = risky ? 2 : 1; }
  });
  if (r.key?.delegate) for (let q = 0; q < 160; q += 2) { const a = (q / 160) * Math.PI * 2, X = Math.cos(a) * 1.3, Z = Math.sin(a) * 1.3; if (Z < -0.2 && Math.abs(X) < 1) continue; const xi = (cx + X * R) | 0, yi = (cy + (Z * 0.22 + X * 0.1) * R) | 0; if (xi >= 0 && yi >= 0 && xi < GW && yi < GH) g[yi * GW + xi] = r.key.delegate.verified === false ? 2 : 1; }
}

const money = (n) => (n == null ? '—' : '$' + (n >= 1e6 ? (n / 1e6).toFixed(1) + 'M' : n >= 1e4 ? Math.round(n / 1e3) + 'K' : n >= 100 ? Math.round(n).toLocaleString('en-US') : n.toFixed(2)));

export function renderOg(r, brand = 'Qbitmap') {
  const g = new Uint8Array(GW * GH);
  sphere(g, r, 450, 150, 112);
  const x = 28;
  text(g, brand, x, 24, 2, 1);
  text(g, 'QUANTUM READINESS · ROBINHOOD CHAIN WALLET', x, 46, 1, 3);
  const grade = r.grade ?? '–';
  text(g, grade, x, 74, 14, r.grade && 'DF'.includes(r.grade) ? 2 : 1);
  const lines = [];
  if (r.grade == null) lines.push(r.kind === 'contract' ? 'A CONTRACT: NO KEY OF ITS OWN' : 'NOTHING TO GRADE YET');
  else {
    lines.push(`SCORE ${r.score}/100 · HIGHER = MORE EXPOSED`);
    lines.push(r.headline?.movableUsd > 0 ? `${money(r.headline.movableUsd)} MOVABLE BY OTHERS TODAY` : 'NO ONE ELSE CAN MOVE IT TODAY');
    lines.push(r.key?.exposed ? `${money(r.totalUsd)} BEHIND A QUANTUM-EXPOSED KEY` : 'KEY NEVER SIGNED: NOT EXPOSED');
  }
  lines.forEach((l, i) => text(g, l, x, 184 + i * 16, 1, i === 1 && r.headline?.movableUsd > 0 ? 2 : 1));
  const a = r.address || '';
  text(g, `${a.slice(0, 8)}…${a.slice(-6)} · ${String(r.checkedAt || '').slice(0, 10)}`, x, 268, 1, 3);
  const foot = 'BUILT ON ROBINHOOD CHAIN · NOT AFFILIATED';
  text(g, foot, GW - 28 - textWidth(foot, 1), 286, 1, 3);
  text(g, 'READ-ONLY · NO WALLET CONNECTION', x, 286, 1, 3);
  return png(g);
}

// Default share image for the home page: the question, and a sphere with its seam open.
export function renderHomeOg(brand = 'Qbitmap') {
  const g = new Uint8Array(GW * GH);
  sphere(g, { address: 'qbitmap', grade: 'C', totalUsd: 25000, key: { exposed: true }, authorities: [{ spenderType: 'eoa', unlimited: true }, { verified: true }, { verified: true }] }, 482, 150, 108);
  const x = 28;
  text(g, brand, x, 24, 2, 1);
  text(g, 'IS YOUR', x, 72, 4, 1);
  text(g, 'WALLET READY', x, 108, 4, 1);
  text(g, 'FOR QUANTUM?', x, 144, 4, 2);
  text(g, 'PASTE A ROBINHOOD CHAIN ADDRESS: SEE WHAT SITS', x, 206, 1, 1);
  text(g, 'BEHIND A PUBLIC KEY, AND WHO CAN ALREADY MOVE IT.', x, 220, 1, 1);
  text(g, 'READ-ONLY · NO WALLET CONNECTION', x, 286, 1, 3);
  const foot = 'BUILT ON ROBINHOOD CHAIN · NOT AFFILIATED';
  text(g, foot, GW - 28 - textWidth(foot, 1), 286, 1, 3);
  return png(g);
}
