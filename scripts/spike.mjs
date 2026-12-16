// Stage-2 spike: run the real scan on addresses and print a compact result + timings.
// usage: npm run spike -- 0xabc... 0xdef...   (add --json to dump full reports to research/spike/)
import { scan } from '../lib/scan.mjs';
import { mkdirSync, writeFileSync } from 'node:fs';

const args = process.argv.slice(2);
const json = args.includes('--json');
const addrs = args.filter((a) => a.startsWith('0x'));
if (json) mkdirSync('research/spike', { recursive: true });
const usd = (n) => (n == null ? '—' : '$' + n.toLocaleString('en-US', { maximumFractionDigits: 2 }));

for (const a of addrs) {
  const t = performance.now();
  try {
    const r = await scan(a);
    const ms = Math.round(performance.now() - t);
    console.log(`\n${a}  ${r.kind}  grade ${r.grade ?? 'No score'} (${r.score ?? '—'})  ${ms}ms  [${Object.entries(r.timings).map(([k, v]) => k + ':' + v).join(' ')}]`);
    console.log(`  nonce ${r.key.nonce}  exposed ${r.key.exposed}  delegate ${r.key.delegate ? (r.key.delegate.name || r.key.delegate.address) + (r.key.delegate.verified ? ' (verified)' : ' (unverified)') : '-'}`);
    console.log(`  holdings ${usd(r.totalUsd)} in ${r.holdings.length} assets (${r.unpriced} unpriced): ${r.holdings.slice(0, 4).map((h) => `${h.symbol} ${usd(h.usd)}`).join(', ')}`);
    console.log(`  headline: ${r.headline.exposedPct ?? '—'}% behind a public key · ${r.headline.movablePct ?? '—'}% (${usd(r.headline.movableUsd)}) movable by others`);
    for (const x of r.authorities.slice(0, 5)) console.log(`  · ${x.kind} ${x.token.symbol} → ${x.spenderName || x.spender} [${x.spenderType}${x.verified ? ', verified' : ''}] ${x.unlimited ? 'UNLIMITED' : x.amount} at-risk ${usd(x.atRiskUsd)}`);
    console.log(`  factors: ${r.factors.map((f) => `${f.label} ${f.points}/${f.max}`).join(' · ')}`);
    console.log(`  first fix: ${r.fixes[0]?.text || '(none)'}`);
    if (json) writeFileSync(`research/spike/${a.toLowerCase()}.json`, JSON.stringify(r, null, 2));
  } catch (e) { console.log(`\n${a}  ERROR ${e.message}`); }
}
