// Golden test: scan real addresses, then re-check every claim with separate, direct RPC calls (not the engine's multicall).
// Run: npm run golden   (live network; writes test/golden-report.json with timings for p50/p95)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import '../lib/http.mjs';
import { scan, isAddress } from '../lib/scan.mjs';
import { grade } from '../lib/score.mjs';
import { RPC, RH } from '../lib/chain.mjs';
import { rpc, hexToBig } from '../lib/rpc.mjs';

const G = JSON.parse(readFileSync(new URL('./golden.json', import.meta.url), 'utf8'));
const pad = (a) => a.toLowerCase().replace('0x', '').padStart(64, '0');
const call = (to, data) => rpc(RPC, 'eth_call', [{ to, data }, 'latest']);
const rows = [];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

for (const c of G.cases) {
  test(`${c.address.slice(0, 10)}… ${c.why}`, async () => {
    const t = performance.now();
    const r = await scan(c.address);
    const ms = Math.round(performance.now() - t);

    // 1. Account kind and key state, re-read directly.
    const [code, nonceHex, balHex] = await Promise.all([
      rpc(RPC, 'eth_getCode', [c.address, 'latest']),
      rpc(RPC, 'eth_getTransactionCount', [c.address, 'latest']),
      rpc(RPC, 'eth_getBalance', [c.address, 'latest']),
    ]);
    const codeL = (code || '0x').toLowerCase();
    const kind = codeL === '0x' ? 'eoa' : codeL.startsWith('0xef0100') ? 'eoa-7702' : 'contract';
    assert.equal(r.kind, kind, 'kind matches eth_getCode');
    // A busy bot can send a transaction between the scan and this re-check; a nonce only ever goes up.
    const n = Number(hexToBig(nonceHex));
    assert.ok(n >= r.key.nonce && n - r.key.nonce <= 5, `nonce matches (${r.key.nonce} vs ${n})`);
    assert.equal(r.key.exposed, kind !== 'contract' && r.key.nonce > 0, 'exposed = signed at least once');
    if (kind === 'eoa-7702') assert.equal(r.key.delegate.address, '0x' + codeL.slice(8, 48), '7702 delegate = code bytes 3..23');
    if (c.expect.kind) assert.equal(r.kind, c.expect.kind);
    if ('exposed' in c.expect) assert.equal(r.key.exposed, c.expect.exposed);
    if ('score' in c.expect) assert.equal(r.score, c.expect.score);
    if (c.expect.minAuthorities) assert.ok(r.authorities.length >= c.expect.minAuthorities, 'expected standing approvals');

    // 2. Balances: ETH and USDG re-read (they can move between calls: allow 1% drift).
    const eth = Number(hexToBig(balHex)) / 1e18;
    const ethH = r.holdings.find((h) => h.symbol === 'ETH');
    if (eth > 0) assert.ok(ethH && Math.abs(ethH.amount - eth) <= eth * 0.01 + 1e-12, `ETH ${ethH?.amount} vs ${eth}`);
    else assert.ok(!ethH, 'no ETH row when balance is 0');
    const usdg = Number(hexToBig(await call(RH.USDG, '0x70a08231' + pad(c.address)))) / 1e6;
    const usdgH = r.holdings.find((h) => h.symbol === 'USDG');
    if (usdg > 0) assert.ok(usdgH && Math.abs(usdgH.amount - usdg) <= usdg * 0.01 + 1e-9, `USDG ${usdgH?.amount} vs ${usdg}`);

    // 3. Every authority is live on-chain right now (no stale events).
    for (const a of r.authorities) {
      if (a.kind === 'approve') {
        const v = hexToBig(await call(a.token.address, '0xdd62ed3e' + pad(c.address) + pad(a.spender)));
        assert.ok(v > 0n, `allowance ${a.token.symbol} → ${a.spender} is live`);
      } else {
        const res = await call(RH.PERMIT2, '0x927da105' + pad(c.address) + pad(a.token.address) + pad(a.spender));
        const amt = hexToBig('0x' + res.slice(2, 66)); const exp = Number(hexToBig('0x' + res.slice(66, 130)));
        assert.ok(amt > 0n && exp > Date.now() / 1000, 'Permit2 allowance is live and unexpired');
      }
      assert.ok(a.atRiskUsd >= 0 && a.evidence.startsWith('https://'), 'valued and linked');
      const h = r.holdings.find((x) => x.address && x.address.toLowerCase() === a.token.address.toLowerCase());
      assert.ok(a.atRiskUsd <= (h?.usd ?? 0) + 1e-6, 'an approval cannot be worth more than the balance it can move');
    }

    // 4. Score arithmetic and bands.
    if (r.score != null) {
      assert.ok(r.score >= 0 && r.score <= 100);
      assert.equal(r.grade, grade(r.score));
      const sum = r.factors.reduce((s, f) => s + f.points, 0);
      assert.ok(Math.abs(sum - r.score) <= 2, `factors add up (${sum} vs ${r.score})`);
      for (const f of r.factors) assert.ok(f.points >= 0 && f.points <= f.max, `${f.label} within 0..${f.max}`);
      assert.ok(r.headline.movableUsd <= r.totalUsd + 1e-6, 'movable ≤ total');
      assert.ok(r.headline.movablePct >= 0 && r.headline.movablePct <= 100);
    } else {
      assert.equal(r.grade, null);
      assert.ok(r.kind === 'contract' || (!r.key.exposed && r.totalUsd === 0 && !r.authorities.length), 'No score only for contracts or untouched empty addresses');
    }
    if (!r.key.exposed && r.kind !== 'contract') assert.ok(!r.findings.some((f) => f.id === 'KEY_PUBLIC'), 'no exposed-key finding for a key that never signed');
    for (const f of r.fixes) if (f.target) assert.ok(r.authorities.includes(f.target), 'every fix points at a real finding');
    assert.ok(r.totalUsd >= 0 && Number.isFinite(r.totalUsd));
    for (const h of r.holdings) if (h.usd != null) assert.ok(Number.isFinite(h.usd) && h.usd >= 0);

    rows.push({ address: c.address, kind: r.kind, grade: r.grade, score: r.score, totalUsd: Math.round(r.totalUsd * 100) / 100, movablePct: r.headline.movablePct, authorities: r.authorities.length, pending: r.pending, ms, timings: r.timings });
    await sleep(150); // stay polite to the public RPC
  });
}

test('broken inputs are refused with a 400, never scanned', async () => {
  for (const b of G.broken) {
    assert.equal(isAddress(b), false, JSON.stringify(b));
    await assert.rejects(() => scan(b), (e) => e.status === 400);
  }
});

test('timings summary', () => {
  const ms = rows.map((x) => x.ms).sort((a, b) => a - b);
  const q = (p) => ms[Math.min(ms.length - 1, Math.ceil(p * ms.length) - 1)];
  const summary = { n: ms.length, p50: q(0.5), p95: q(0.95), max: ms.at(-1), at: new Date().toISOString() };
  writeFileSync(new URL('./golden-report.json', import.meta.url), JSON.stringify({ summary, rows }, null, 2));
  console.log('timings', summary);
  assert.ok(rows.length >= 20, 'at least 20 real cases ran');
});
