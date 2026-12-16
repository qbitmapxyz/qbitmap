// Build the protocol board snapshot: node scripts/build-board.mjs  → data/board.json (the server also rebuilds it every 6 h)
import '../lib/http.mjs';
import { mkdirSync, writeFileSync } from 'node:fs';
import { buildBoard } from '../lib/board.mjs';
const b = await buildBoard();
mkdirSync('data', { recursive: true });
writeFileSync('data/board.json', JSON.stringify(b, null, 1));
console.log('built in', b.ms, 'ms · single-key share of covered TVL', (b.headline.singleKeyShare * 100).toFixed(1) + '%', JSON.stringify(b.headline.byClass));
for (const p of b.protocols) console.log(p.name.padEnd(26), ('$' + (p.tvlUsd / 1e6).toFixed(1) + 'M').padEnd(9), p.control.cls.padEnd(9), p.control.text, '|', p.contracts.map((c) => `${c.name || '?'}${c.verified ? '✓' : ''} sig:${c.signatures.map((s) => s.id).join('+') || '-'}`).join(', '));
for (const a of b.assets) console.log('asset', a.role.padEnd(32), a.control.cls, a.control.text, a.signatures.map((s) => s.id).join('+'));
for (const p of b.pq) console.log('pq', p.name.padEnd(42), p.class.padEnd(11), p.why);
