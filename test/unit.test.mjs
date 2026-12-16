// Unit tests for the score model: the edges the live chain may not show on any given day. Offline, fast: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { score, grade, controlSentence } from '../lib/score.mjs';

const T = (sym, i = 1) => ({ symbol: sym, address: '0x' + String(i).repeat(40) });
const base = (over = {}) => ({ kind: 'eoa', totalUsd: 0, key: { nonce: 0, exposed: false, delegate: null }, authorities: [], ...over });
const auth = (over = {}) => ({ kind: 'approve', token: T('USDG'), spender: '0x' + 'a'.repeat(40), spenderName: 'Router', spenderType: 'contract', verified: true, unlimited: true, amount: null, atRiskUsd: 0, evidence: 'https://x', control: null, ...over });

test('grade bands: A <20 · B <40 · C <60 · D <80 · F', () => {
  assert.deepEqual([0, 19, 20, 39, 40, 59, 60, 79, 80, 100].map(grade), ['A', 'A', 'B', 'B', 'C', 'C', 'D', 'D', 'F', 'F']);
  assert.equal(grade(null), null);
});

test('a contract gets No score, never an A', () => {
  const r = score(base({ kind: 'contract', totalUsd: 5e6 }));
  assert.equal(r.score, null); assert.equal(r.grade, null); assert.equal(r.findings[0].id, 'CONTRACT');
});

test('untouched empty address: No score (nothing to judge)', () => {
  const r = score(base());
  assert.equal(r.score, null);
});

test('never signed + holds money: key points 0, no exposed-key finding', () => {
  const r = score(base({ totalUsd: 50_000 }));
  assert.equal(r.score, 0); assert.equal(r.grade, 'A');
  assert.ok(!r.findings.some((f) => f.id === 'KEY_PUBLIC'));
  assert.equal(r.headline.exposedPct, 0);
});

test('exposed key guarding < $10 counts half (15/30), value 0', () => {
  const r = score(base({ totalUsd: 3, key: { nonce: 4, exposed: true, delegate: null } }));
  assert.equal(r.factors[0].points, 15); assert.equal(r.factors[1].points, 0);
});

test('value factor is log scale: $100k behind an exposed key = full 25', () => {
  const r = score(base({ totalUsd: 100_000, key: { nonce: 1, exposed: true, delegate: null } }));
  assert.equal(r.factors[1].points, 25); assert.equal(r.score, 55);
  const r2 = score(base({ totalUsd: 1_000, key: { nonce: 1, exposed: true, delegate: null } }));
  assert.equal(r2.factors[1].points, 13); // 25 × log10(100)/4 = 12.5
});

test('two spenders on one token count the balance once (largest grant)', () => {
  const r = score(base({ totalUsd: 100, key: { nonce: 1, exposed: true, delegate: null }, authorities: [auth({ atRiskUsd: 40 }), auth({ spender: '0x' + 'b'.repeat(40), atRiskUsd: 40 })] }));
  assert.equal(r.headline.movableUsd, 40); assert.equal(r.headline.movablePct, 40);
});

test('unlimited approval to a personal wallet = high + revoke now', () => {
  const r = score(base({ totalUsd: 100, key: { nonce: 1, exposed: true, delegate: null }, authorities: [auth({ spenderType: 'eoa', spenderName: null, verified: false, atRiskUsd: 100 })] }));
  assert.equal(r.fixes[0].id, 'REVOKE'); assert.equal(r.fixes[0].urgency, 'now');
  assert.equal(r.findings.find((f) => f.id === 'ALLOWANCE').severity, 'high');
});

test('a verified spender whose code ONE key can replace is treated like that key', () => {
  const control = { upgradeable: true, upgrader: { address: '0x' + 'c'.repeat(40), kind: 'eoa' }, owner: null };
  const r = score(base({ totalUsd: 100, key: { nonce: 1, exposed: true, delegate: null }, authorities: [auth({ atRiskUsd: 100, control })] }));
  assert.equal(r.fixes[0].id, 'REVOKE');
  assert.match(r.findings.find((f) => f.id === 'ALLOWANCE').detail, /replaced by one personal key/);
});

test('upgradeable behind a multisig or timelock is noted, not flagged risky', () => {
  for (const up of [{ kind: 'safe', threshold: 2, signers: 3 }, { kind: 'timelock', delayHours: 24 }]) {
    const r = score(base({ totalUsd: 100, key: { nonce: 1, exposed: true, delegate: null }, authorities: [auth({ atRiskUsd: 100, control: { upgradeable: true, upgrader: up } })] }));
    assert.ok(!r.fixes.some((f) => f.id === 'REVOKE'));
    assert.equal(r.fixes[0].id, 'TRIM');
  }
});

test('7702 delegate: verified 10 · unknown 14 · unverified 20, clear only when unverified', () => {
  const mk = (verified) => score(base({ kind: 'eoa-7702', totalUsd: 20, key: { nonce: 2, exposed: true, delegate: { address: '0x' + 'd'.repeat(40), verified } } }));
  assert.equal(mk(true).factors[3].points, 10);
  assert.equal(mk(null).factors[3].points, 14);
  assert.equal(mk(false).factors[3].points, 20);
  assert.ok(mk(false).fixes.some((f) => f.id === 'CLEAR_7702'));
  assert.ok(!mk(null).fixes.some((f) => f.id === 'CLEAR_7702'), 'a timeout never tells someone to clear a delegate');
  assert.ok(!mk(true).fixes.some((f) => f.id === 'CLEAR_7702'));
});

test('fixes come in order: now → soon → plan', () => {
  const order = { now: 0, soon: 1, plan: 2 };
  const r = score(base({ totalUsd: 5000, key: { nonce: 9, exposed: true, delegate: null }, authorities: [auth({ atRiskUsd: 50 }), auth({ token: T('WETH', 2), spenderType: 'eoa', verified: false, atRiskUsd: 10 })] }));
  const u = r.fixes.map((f) => order[f.urgency]);
  assert.deepEqual(u, [...u].sort());
  assert.equal(r.fixes.at(-1).id, 'FRESH_ADDRESS');
});

test('score never leaves 0..100 even with everything maxed', () => {
  const many = Array.from({ length: 30 }, (_, i) => auth({ token: T('X', (i % 9) + 1), spenderType: 'eoa', verified: false, atRiskUsd: 1e9 }));
  const r = score(base({ kind: 'eoa-7702', totalUsd: 1e9, key: { nonce: 1e6, exposed: true, delegate: { address: '0x' + 'e'.repeat(40), verified: false } }, authorities: many }));
  assert.equal(r.score, 100); assert.equal(r.grade, 'F');
  assert.ok(r.headline.movablePct <= 100);
});

test('control sentences are plain and specific', () => {
  assert.equal(controlSentence(null), '');
  assert.match(controlSentence({ upgradeable: true, upgrader: { kind: 'safe', threshold: 2, signers: 3 } }), /2-of-3 multisig/);
  assert.match(controlSentence({ upgradeable: true, upgrader: { kind: 'timelock', delayHours: 24 } }), /24 h delay/);
  assert.match(controlSentence({ upgradeable: false, owner: { kind: 'eoa' } }), /owner is one personal key/);
  assert.equal(controlSentence({ upgradeable: false, owner: { kind: 'none' } }), '');
});

// ---------- approval log parsing (lib/approvals.mjs) ----------
import { parseApprovalLog } from '../lib/approvals.mjs';
const pad = (a) => '0x' + a.slice(2).padStart(64, '0');
const OWNER = '0x284828d331f387e1a6ed6e6d01f8c4b0c4e20d74', TOKEN = '0x5fc5360d0400a0fd4f2af552add042d716f1d168', SP = '0x00000000000667f27d4db42334ec11a25db7ebb4';

test('ERC-20 Approval log → (owner, token = log address, spender = topic 2)', () => {
  const r = parseApprovalLog({ address: TOKEN, blockNumber: '0x8432172', topics: ['0x8c5be1e5ebec7d5bd14f71427d1e84f3dd0314c0f7b2291e5b200ac8c7c3b925', pad(OWNER), pad(SP)] });
  assert.deepEqual(r, { owner: OWNER, token: TOKEN, spender: SP, kind: 0, block: 0x8432172 });
});

test('Permit2 Approval log → token = topic 2, spender = topic 3, only from the real Permit2', () => {
  const t = ['0xda9fa7c1b00402c17d0161b249b1ab8bbec047c5a52207b9c112deffd817036b', pad(OWNER), pad(TOKEN), pad(SP)];
  assert.deepEqual(parseApprovalLog({ address: '0x000000000022D473030F116dDEE9F6B43aC78BA3', blockNumber: 5, topics: t }), { owner: OWNER, token: TOKEN, spender: SP, kind: 1, block: 5 });
  assert.equal(parseApprovalLog({ address: '0x1111111111111111111111111111111111111111', blockNumber: 5, topics: t }), null, 'a copycat contract emitting the same event is ignored');
});

test('ERC-721 Approval (4 topics) and unrelated logs are ignored', () => {
  assert.equal(parseApprovalLog({ address: TOKEN, blockNumber: 1, topics: ['0x8c5be1e5ebec7d5bd14f71427d1e84f3dd0314c0f7b2291e5b200ac8c7c3b925', pad(OWNER), pad(SP), pad('0x01')] }), null);
  assert.equal(parseApprovalLog({ address: TOKEN, blockNumber: 1, topics: ['0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef', pad(OWNER), pad(SP)] }), null);
});

// ── protocol board: control classes ──
import { controlClass, RANK } from '../lib/board.mjs';
test('board: upgradeable by an EOA is the worst class; multisig and timelock rank better', () => {
  const eoa = { kind: 'eoa', address: '0x1' }, safe = { kind: 'safe', threshold: 2, owners: [1, 2, 3] }, tl = { kind: 'timelock', minDelay: 86400 };
  assert.equal(controlClass({ upgradeable: true, upgrader: eoa }).cls, 'upgrade-single');
  assert.equal(controlClass({ upgradeable: true, upgrader: safe }).cls, 'upgrade-multisig');
  assert.match(controlClass({ upgradeable: true, upgrader: safe }).detail, /2-of-3 Safe/);
  assert.equal(controlClass({ upgradeable: true, upgrader: tl }).cls, 'upgrade-timelock');
  assert.match(controlClass({ upgradeable: true, upgrader: tl }).detail, /24 h/);
  assert.equal(controlClass({ upgradeable: true, upgrader: { kind: 'contract' } }).cls, 'upgrade-unknown');
  assert.equal(controlClass({ upgradeable: false, owner: eoa }).cls, 'owner-single');
  assert.equal(controlClass({ upgradeable: false, owner: safe }).cls, 'owner-other');
  assert.equal(controlClass({ upgradeable: false, owner: { kind: 'none' } }).cls, 'immutable');
  assert.equal(controlClass({ upgradeable: false }).cls, 'immutable');
  assert.ok(RANK['upgrade-single'] < RANK['upgrade-multisig'] && RANK['upgrade-multisig'] < RANK['upgrade-timelock'] && RANK['upgrade-timelock'] < RANK.immutable);
});

test('the score shown equals the sum of the factor points shown', () => {
  for (const totalUsd of [0, 3, 71.19, 1234.5, 50_000, 3e6]) {
    const r = score(base({ totalUsd }));
    if (r.score == null) continue;
    assert.equal(r.score, r.factors.reduce((s, f) => s + f.points, 0), `totalUsd ${totalUsd}`);
  }
});

// ── check before you approve ──
import { judgeSpender } from '../lib/spender.mjs';
test('spender check: a personal wallet or unverified contract is never "hold"; unknown is never called safe', () => {
  const used = { wallets: 400, rank: 3, spenders: 1200, since: '2026-12-15T00:00:00Z' };
  const fixed = { upgradeable: false, owner: null };
  assert.equal(judgeSpender({ label: { type: 'eoa' } }).level, 'stop');
  assert.equal(judgeSpender({ label: { type: '7702' } }).level, 'stop');
  assert.equal(judgeSpender({ label: { type: 'unknown' } }).level, 'unknown');
  assert.equal(judgeSpender({ label: { type: 'contract', verified: false }, control: fixed, usage: used }).level, 'stop');
  assert.equal(judgeSpender({ label: { type: 'contract', verified: false }, control: fixed, usage: { ...used, wallets: 3 } }).level, 'stop');
  assert.notEqual(judgeSpender({ label: { type: 'contract', verified: false }, control: fixed, usage: used }).level, 'hold');
  assert.equal(judgeSpender({ label: { type: 'contract', verified: true }, control: { upgradeable: true, upgrader: { kind: 'eoa' } }, usage: used }).level, 'careful');
  assert.equal(judgeSpender({ label: { type: 'contract', verified: true }, control: fixed, usage: { ...used, wallets: 2 } }).level, 'careful');
  assert.equal(judgeSpender({ label: { type: 'contract', verified: null }, control: fixed, usage: used }).level, 'unknown');
  assert.equal(judgeSpender({ label: { type: 'contract', verified: true }, control: null, usage: used }).level, 'unknown');
  assert.equal(judgeSpender({ label: { type: 'contract', verified: true, name: 'Permit2' }, control: fixed, usage: used }).level, 'hold');
  assert.equal(judgeSpender({ label: { type: 'contract', verified: true }, control: { upgradeable: true, upgrader: { kind: 'timelock', minDelay: 86400 } }, usage: used }).level, 'hold');
});

test('indexer: Blockscout pads topics with null and answers "No logs found" for an empty query', async () => {
  const { approvalHistory } = await import('../lib/indexer.mjs');
  const owner = '0x284828d331f387e1a6ed6e6d01f8c4b0c4e20d74', pad = (a) => '0x' + a.slice(2).padStart(64, '0');
  const realFetch = globalThis.fetch, prevKey = process.env.BLOCKSCOUT_API_KEY;
  process.env.BLOCKSCOUT_API_KEY = 'test';
  globalThis.fetch = async (url) => {
    const u = new URL(url);
    const body = u.searchParams.get('address') // the two Permit2 queries
      ? { status: '0', message: 'No logs found', result: [] }
      : { status: '1', message: 'OK', result: [{ address: '0x5FC5360D0400A0FD4F2AF552ADD042D716F1D168', blockNumber: '0x1', topics: ['0x8c5be1e5ebec7d5bd14f71427d1e84f3dd0314c0f7b2291e5b200ac8c7c3b925', pad(owner), pad('0x42170295f1173c9e5874ea9d00c6d137e1a4f53d'), null] }] };
    return new Response(JSON.stringify(body), { status: 200 });
  };
  try {
    const r = await approvalHistory(owner);
    assert.equal(r.events, 1);
    assert.deepEqual(r.pairs, [{ token: '0x5fc5360d0400a0fd4f2af552add042d716f1d168', spender: '0x42170295f1173c9e5874ea9d00c6d137e1a4f53d', kind: 0 }]);
  } finally { globalThis.fetch = realFetch; if (prevKey === undefined) delete process.env.BLOCKSCOUT_API_KEY; else process.env.BLOCKSCOUT_API_KEY = prevKey; }
});

test('an unlisted token cannot put a link, handle or lure in its symbol', async () => {
  const { safeSymbol } = await import('../lib/scan.mjs');
  for (const ok of ['USDG', 'WETH', 'TSLA', '$PEPE']) assert.equal(safeSymbol(ok), ok);
  for (const bad of ['claim-at-x.com', 'www.free', 'visit t.me/x', 'AIRDROP', 'Reward', 'BTC/ETH', 'a@b', 'x'.repeat(30), '']) assert.equal(safeSymbol(bad), null);
});

test('move-out plan: largest first, ETH last with a gas reserve, dust left out, honest notes', async () => {
  const { buildPlan } = await import('../lib/moveout.mjs');
  const report = {
    address: '0x284828d331f387e1a6ed6e6d01f8c4b0c4e20d74', checkedAt: '2026-12-16T00:00:00Z', totalUsd: 120,
    key: { exposed: true, delegate: { name: 'SemiModularAccount7702' } }, headline: { exposedUsd: 120 },
    sources: { ethUsd: 3000 }, authorities: [{}],
    holdings: [
      { symbol: 'ETH', address: null, amount: 0.01, usd: 30 },
      { symbol: 'USDG', address: '0xa', amount: 80, usd: 80 },
      { symbol: 'NVDA', address: '0xb', amount: 0.05, usd: 10, stock: true },
      { symbol: 'DUST', address: '0xc', amount: 1, usd: 0.0000001 },
      { symbol: 'ODD', address: '0xd', amount: 5, usd: null },
    ],
  };
  const est = { gasPrice: 20_000_000n, items: [
    { symbol: 'ETH', address: null, gas: 21_000n }, { symbol: 'USDG', address: '0xa', gas: 66_000n },
    { symbol: 'NVDA', address: '0xb', gas: null, error: 'refused', refused: true }, { symbol: 'DUST', address: '0xc', gas: 66_000n },
  ] };
  const p = buildPlan(report, est);
  assert.deepEqual(p.tokens.map((t) => t.symbol), ['USDG', 'NVDA', 'DUST', 'ODD']);
  assert.equal(p.needed, true);
  assert.equal(p.gas.transfers, 4); // USDG, NVDA, ODD (unknown value is kept) + ETH; DUST costs more than it is worth
  assert.ok(p.tokens.find((t) => t.symbol === 'NVDA').notes.some((n) => /refused/.test(n)));
  assert.ok(p.tokens.find((t) => t.symbol === 'NVDA').notes.some((n) => /Stock token/.test(n)));
  assert.ok(p.tokens.find((t) => t.symbol === 'DUST').notes.some((n) => /more than it is worth/.test(n)));
  assert.ok(p.tokens.find((t) => t.symbol === 'ODD').notes.some((n) => /typical 65,000 gas/.test(n)));
  const fee = (66_000 + 65_000 + 65_000 + 21_000) * 20_000_000 / 1e18;
  assert.ok(Math.abs(p.gas.feeEth - fee) < 1e-15);
  assert.ok(Math.abs(p.eth.keepEth - 2 * fee) < 1e-15);
  assert.ok(Math.abs(p.eth.sendEth - (0.01 - 2 * fee)) < 1e-12);
  assert.ok(p.warnings.some((w) => /7702/.test(w)) && p.warnings.some((w) => /Approvals stay/.test(w)));
  assert.deepEqual(p.steps.map((x) => x.id), ['fresh', 'test', 'tokens', 'eth', 'check', 'vault']);
  assert.match(p.steps[0].text, /same recovery phrase is enough/);
  assert.match(p.steps.at(-1).text, /first outgoing transaction reveals its key/);
  assert.equal(p.when.triggers.length, 3);
  assert.match(p.note, /never moves funds/);
});

test('move-out plan: no ETH to pay gas is said plainly, never a negative send', async () => {
  const { buildPlan } = await import('../lib/moveout.mjs');
  const p = buildPlan({ address: '0x1', fixes: [{ urgency: 'now', text: 'Revoke the unlimited USDG approval to the unverified contract 0x4217…f53d.' }], key: { exposed: true }, totalUsd: 50, sources: { ethUsd: 3000 }, holdings: [{ symbol: 'ETH', address: null, amount: 0.0000001, usd: 0.0003 }, { symbol: 'USDG', address: '0xa', amount: 50, usd: 50 }] }, { gasPrice: 1_000_000_000n, items: [{ address: null, gas: 21_000n }, { address: '0xa', gas: 66_000n }] });
  assert.equal(p.eth.sendEth, 0);
  assert.equal(p.steps[0].id, 'revoke');
  assert.match(p.steps[0].text, /unverified contract 0x4217/);
  assert.ok(p.warnings.some((w) => /less than the about/.test(w)));
});
