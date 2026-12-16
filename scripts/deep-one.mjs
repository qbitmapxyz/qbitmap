// Run the full-history approval walk for one address and report speed + result. usage: node scripts/deep-one.mjs 0x… [db]
import '../lib/http.mjs';
const [addr, db] = process.argv.slice(2);
if (db) process.env.APPROVALS_DB = db;
const { enqueueDeep, startDeepWorkers, deepStatus } = await import('../lib/deepscan.mjs');
const { storedApprovals } = await import('../lib/approvals.mjs');
const t0 = Date.now();
console.log(await enqueueDeep(addr));
startDeepWorkers({ workers: 1, log: (m) => console.log(m) });
const tick = setInterval(() => {
  const s = deepStatus(addr);
  const el = (Date.now() - t0) / 1000;
  console.log(`${el.toFixed(0)}s ${s.status} ${(s.progress * 100).toFixed(1)}% events ${s.events} eta ${s.progress > 0 ? Math.round(el / s.progress - el) + 's' : '?'}`);
  if (s.status === 'done') {
    clearInterval(tick);
    const p = storedApprovals(addr).pairs;
    console.log('pairs', p.length, 'distinct spenders', new Set(p.map((x) => x.spender)).size);
    for (const x of p) console.log(x.kind ? 'P2 ' : 'ERC', x.token, '→', x.spender, x.block);
    process.exit(0);
  }
}, 30_000);
