// Multicall3.aggregate3 for many static calls in one eth_call (deployed at the same address on every chain we read).
import { ethCall } from './rpc.mjs';

export const MULTICALL3 = '0xcA11bde05977b3631167028862bE2a173976CA11';
const h = (n, w = 64) => n.toString(16).padStart(w, '0');

/** calls: [{ target, data }] (data hex). → [{ ok, data }] */
export async function multicall(url, calls) {
  const n = calls.length;
  const parts = calls.map((c) => {
    const d = c.data.replace(/^0x/, '');
    const len = d.length / 2;
    const padded = d.padEnd(Math.ceil(len / 32) * 64, '0');
    return h(BigInt(c.target)) + h(1) + h(0x60) + h(len) + padded;
  });
  let off = 32 * n; const offsets = [];
  for (const p of parts) { offsets.push(h(off)); off += p.length / 2; }
  const data = '0x82ad56cb' + h(0x20) + h(n) + offsets.join('') + parts.join('');
  const out = (await ethCall(url, MULTICALL3, data)).slice(2);
  const at = (byte) => parseInt(out.slice(byte * 2, byte * 2 + 64), 16);
  const base = at(0); const m = at(base); const start = base + 32;
  const res = [];
  for (let i = 0; i < m; i++) {
    const t = start + at(start + 32 * i);
    const ok = at(t) === 1; const bo = t + at(t + 32); const bl = at(bo);
    res.push({ ok, data: '0x' + out.slice((bo + 32) * 2, (bo + 32 + bl) * 2) });
  }
  return res;
}

/** Many calls: split into batches of `size`, at most `concurrency` in flight (measured on RH Chain 2026-12-15:
 * 3,280 allowance calls take ~0.7 s at 1000 × 6, against ~8 s when every 500-call batch fires at once and hits 429s). */
export async function multicallMany(url, calls, { size = 1000, concurrency = 6 } = {}) {
  const chunks = [];
  for (let i = 0; i < calls.length; i += size) chunks.push({ i, c: calls.slice(i, i + size) });
  const out = new Array(calls.length);
  let next = 0;
  const work = async () => {
    while (next < chunks.length) {
      const { i, c } = chunks[next++];
      const res = await multicall(url, c);
      res.forEach((r, j) => { out[i + j] = r; });
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, chunks.length) }, work));
  return out;
}
