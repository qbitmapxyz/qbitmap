// Pre-checks the contracts most scans touch (most-approved spenders + 7702 delegates seen in real scans) and writes
// lib/known.json, so a scan doesn't wait on Sourcify for them. Re-run any time: `node scripts/build-known.mjs`.
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { COMMON_SPENDERS } from '../lib/chain.mjs';
import { labels } from '../lib/labels.mjs';

const extra = new Set();
for (const f of readdirSync(new URL('../research/spike/', import.meta.url))) {
  if (!f.endsWith('.json')) continue;
  const r = JSON.parse(readFileSync(new URL(`../research/spike/${f}`, import.meta.url), 'utf8'));
  if (r.key?.delegate?.address) extra.add(r.key.delegate.address.toLowerCase());
  for (const a of r.authorities || []) extra.add(a.spender.toLowerCase());
}
const all = [...new Set([...COMMON_SPENDERS.map((a) => a.toLowerCase()), ...extra])];
console.log(`checking ${all.length} addresses…`);
const out = {};
for (let i = 0; i < all.length; i += 6) {
  const res = await labels(all.slice(i, i + 6));
  Object.assign(out, res);
  process.stdout.write('.');
}
const keep = Object.fromEntries(Object.entries(out).filter(([, v]) => v.type === 'contract' && v.verified !== null));
writeFileSync(new URL('../lib/known.json', import.meta.url), JSON.stringify({ builtAt: new Date().toISOString(), source: 'Sourcify (chain 4663, and chain 1 when the code is byte-identical)', labels: keep }, null, 1));
console.log(`\nkept ${Object.keys(keep).length}/${all.length} contracts`);
for (const [a, v] of Object.entries(out)) console.log(a, v.type, v.verified, v.name || '', v.verifiedOn || '');
