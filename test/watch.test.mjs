// Wallet watch: change detection, VAPID signing and the push-host allowlist. Offline: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createPublicKey, verify } from 'node:crypto';
process.env.WATCH_DB = ':memory:';
const { diffSnaps, snapOf, validEndpoint, vapidJwt, vapidKeys, setWatch, takeNotes, openWatch, PER_ENDPOINT } = await import('../lib/watch.mjs');

const W = '0x2848000000000000000000000000000000000d74';
const S = '0x4217000000000000000000000000000000000f53';
const tok = { symbol: 'USDG', address: '0x' + '1'.repeat(40) };
const res = (auths, over = {}) => ({ grade: 'B', key: { delegate: null }, authorities: auths, ...over });
const ap = (over = {}) => ({ spender: S, token: tok, unlimited: false, amount: 5, atRiskUsd: 5, spenderType: 'contract', verified: false, ...over });

test('a new approval, a larger one and an unlimited one are each reported once', () => {
  const before = snapOf(res([]));
  const one = diffSnaps(before, snapOf(res([ap()])), W);
  assert.equal(one.length, 1); assert.match(one[0].title, /New approval/); assert.match(one[0].body, /5 USDG to Unverified contract 0x4217…0f53: \$5\.00/);
  assert.match(diffSnaps(snapOf(res([ap()])), snapOf(res([ap({ amount: 50 })])), W)[0].title, /Larger approval/);
  assert.match(diffSnaps(snapOf(res([ap()])), snapOf(res([ap({ unlimited: true })])), W)[0].body, /unlimited/);
  assert.equal(diffSnaps(snapOf(res([ap()])), snapOf(res([ap({ amount: 4 })])), W).length, 0, 'a smaller allowance is good news, not an alert');
  assert.equal(diffSnaps(snapOf(res([ap()])), snapOf(res([])), W).length, 0, 'a revoke is not an alert');
});

test('a spender that swaps its code, gets a new implementation or changes owner is reported; unread rounds claim nothing', () => {
  const s = (c) => snapOf(res([ap()]), { [S]: c });
  assert.match(diffSnaps(s({ impl: '0xaa', owner: '0x01', code: 'c1' }), s({ impl: '0xbb', owner: '0x01', code: 'c1' }), W)[0].title, /upgraded/);
  assert.match(diffSnaps(s({ impl: null, owner: '0x01', code: 'c1' }), s({ impl: null, owner: '0x01', code: 'c2' }), W)[0].title, /changed its code/);
  assert.match(diffSnaps(s({ impl: null, owner: '0x01', code: 'c1' }), s({ impl: null, owner: '0x02', code: 'c1' }), W)[0].title, /changed hands/);
  assert.equal(diffSnaps(snapOf(res([ap()]), {}), s({ impl: '0xbb', owner: '0x02', code: 'c2' }), W).length, 0, 'no earlier reading, no claim');
});

test('a new 7702 delegate and a worse grade are reported; a better grade is not', () => {
  assert.match(diffSnaps(snapOf(res([])), snapOf(res([], { key: { delegate: { address: '0x' + 'd'.repeat(40) } } })), W)[0].title, /New code acts/);
  assert.match(diffSnaps(snapOf(res([])), snapOf(res([], { grade: 'D' })), W)[0].title, /from B to D/);
  assert.equal(diffSnaps(snapOf(res([], { grade: 'D' })), snapOf(res([])), W).length, 0);
});

test('the server only ever posts to real push services over https', () => {
  assert.ok(validEndpoint('https://fcm.googleapis.com/fcm/send/abc'));
  assert.ok(validEndpoint('https://updates.push.services.mozilla.com/wpush/v2/abc'));
  assert.ok(validEndpoint('https://web.push.apple.com/QAbc'));
  for (const bad of ['http://fcm.googleapis.com/x', 'https://127.0.0.1/x', 'https://localhost/x', 'https://fcm.googleapis.com.evil.com/x', 'https://evil.com/fcm.googleapis.com', 'https://fcm.googleapis.com:8443/x', 'file:///etc/passwd', 42, null])
    assert.equal(validEndpoint(bad), false, String(bad));
});

test('the VAPID token is an ES256 JWT that verifies with the published key', () => {
  const t = vapidJwt('https://fcm.googleapis.com', { now: 1_800_000_000_000, sub: 'https://example.org' });
  const [h, p, sig] = t.split('.');
  assert.deepEqual(JSON.parse(Buffer.from(h, 'base64url')), { typ: 'JWT', alg: 'ES256' });
  const claims = JSON.parse(Buffer.from(p, 'base64url'));
  assert.equal(claims.aud, 'https://fcm.googleapis.com'); assert.equal(claims.exp, 1_800_000_000 + 12 * 3600);
  const raw = Buffer.from(vapidKeys().pub, 'base64url');
  assert.equal(raw.length, 65); assert.equal(raw[0], 4);
  const pub = createPublicKey({ key: { kty: 'EC', crv: 'P-256', x: raw.subarray(1, 33).toString('base64url'), y: raw.subarray(33).toString('base64url') }, format: 'jwk' });
  assert.ok(verify('sha256', Buffer.from(`${h}.${p}`), { key: pub, dsaEncoding: 'ieee-p1363' }, Buffer.from(sig, 'base64url')));
});

test('one browser watches at most 5 wallets; notes are taken once; unwatching the last wallet clears its notes', () => {
  const ep = 'https://fcm.googleapis.com/fcm/send/test-' + Date.now();
  for (let i = 0; i < PER_ENDPOINT; i++) assert.ok(setWatch(ep, '0x' + String(i).repeat(40), true).ok);
  assert.equal(setWatch(ep, '0x' + 'f'.repeat(40), true).status, 409);
  assert.equal(setWatch('https://evil.com/x', W, true).status, 400);
  openWatch().prepare('INSERT INTO notes (endpoint, address, title, body, at) VALUES (?, ?, ?, ?, ?)').run(ep, '0x' + '0'.repeat(40), 't', 'b', Date.now());
  const n = takeNotes(ep);
  assert.equal(n.length, 1); assert.equal(n[0].url, '/?a=0x' + '0'.repeat(40));
  assert.equal(takeNotes(ep).length, 0, 'a note is delivered once');
  for (let i = 0; i < PER_ENDPOINT; i++) setWatch(ep, '0x' + String(i).repeat(40), false);
  assert.equal(openWatch().prepare('SELECT COUNT(*) n FROM watches WHERE endpoint = ?').get(ep).n, 0);
});

test('revoke calldata: approve(spender, 0) on the token; Permit2 lockdown([(token, spender)])', async () => {
  const { revokeCall } = await import('../web/js/revoke.js');
  const t = '0x' + 'AB'.repeat(20), sp = '0x' + 'cd'.repeat(20);
  const a = revokeCall({ token: t, spender: sp, kind: 'approve' });
  assert.equal(a.to, t.toLowerCase());
  assert.equal(a.data, '0x095ea7b3' + '0'.repeat(24) + 'cd'.repeat(20) + '0'.repeat(64));
  const p = revokeCall({ token: t, spender: sp, kind: 'permit2' });
  assert.equal(p.to, '0x000000000022d473030f116ddee9f6b43ac78ba3');
  assert.equal(p.data, '0xcc53287f' + '20'.padStart(64, '0') + '1'.padStart(64, '0') + '0'.repeat(24) + 'ab'.repeat(20) + '0'.repeat(24) + 'cd'.repeat(20));
  assert.equal((p.data.length - 10) / 64, 4, 'offset, length, token, spender');
});

import { LastStore } from '../lib/laststore.mjs';
import { tmpdir } from 'node:os';
import { join as pjoin } from 'node:path';
test('last good result survives a restart and expires after its age', () => {
  const file = pjoin(tmpdir(), `last-${process.pid}-${Date.now()}.db`);
  const a = new LastStore(file, 60_000);
  a.set('0xabc', { at: Date.now(), r: { grade: 'C', n: 1 } });
  a.set('0xold', { at: Date.now() - 120_000, r: { grade: 'A' } });
  const b = new LastStore(file, 60_000); // a fresh process: memory is empty, the disk is not
  assert.deepEqual(b.get('0xabc').r, { grade: 'C', n: 1 });
  assert.equal(b.get('0xold'), undefined);
  assert.equal(b.get('0xnone'), undefined);
});
