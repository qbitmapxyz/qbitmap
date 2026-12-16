// p50/p95 of full scans in one warm process (like the server). usage: node scripts/bench.mjs addr...
import { scan } from '../lib/scan.mjs';
import { rpc } from '../lib/rpc.mjs';
import { RPC } from '../lib/chain.mjs';
await rpc(RPC, 'eth_chainId'); // warm the connection, as the server does at boot
const addrs = process.argv.slice(2), times = [];
for (let round = 0; round < 3; round++) for (const a of addrs) { const t = performance.now(); try { await scan(a); } catch {} times.push(performance.now() - t); }
times.sort((a, b) => a - b);
const q = (p) => Math.round(times[Math.min(times.length - 1, Math.floor(p * times.length))]);
console.log(`n=${times.length} p50=${q(0.5)}ms p95=${q(0.95)}ms max=${q(1)}ms`);
