import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { scan, check, isAddress, resultUrl, QbitmapError } from '../index.js';

const BIN = fileURLToPath(new URL('../bin/qbitmap.js', import.meta.url));
const WALLET = '0x284828d331f387e1a6ed6e6d01f8c4b0c4e20d74';
const SPENDER = '0x42170295f1173c9e5874ea9d00c6d137e1a4f53d';
const FIXTURE = {
  address: WALLET, grade: 'C', score: 55, totalUsd: 70.28, checkedAt: '2026-12-16T00:00:00.000Z',
  headline: { exposedPct: 100, movableUsd: 18.59 },
  coverage: { mode: 'full' },
  factors: [{ label: 'Key state', points: 30, max: 30 }],
  key: { delegate: { address: '0x69007702764179f14f51cdce752f4f775d74e139', name: 'SemiModularAccount7702', verified: true } },
  authorities: [{ kind: 'approve', spender: SPENDER, spenderName: null, spenderType: 'contract', verified: false, unlimited: true, token: { symbol: 'USDG' }, atRiskUsd: 18.59 }],
  fixes: [{ id: 'REVOKE', urgency: 'now', text: 'Revoke the unlimited USDG approval.' }],
};

let server, base, hits = 0;
before(async () => {
  server = createServer((req, res) => {
    hits++;
    const send = (code, body, headers = {}) => { res.writeHead(code, { 'content-type': 'application/json', ...headers }); res.end(JSON.stringify(body)); };
    if (req.url === `/api/v1/scan/${WALLET}`) return send(200, FIXTURE);
    if (req.url === `/api/v1/spender/${SPENDER}`) return send(200, { address: SPENDER, level: 'stop', title: 'Unverified. Don’t approve it.', reasons: [{ tone: 'bad', text: 'Source code is not verified.' }] });
    if (req.url.startsWith('/api/v1/scan/0x00000000000000000000000000000000000000aa')) return send(429, { error: 'Too many scans in a row.' }, { 'retry-after': '5' });
    send(404, { error: 'Not found.' });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

const run = (args) => new Promise((resolve) => {
  execFile(process.execPath, [BIN, ...args], { env: { ...process.env, NO_COLOR: '1' } }, (err, stdout, stderr) => resolve({ code: err ? err.code : 0, stdout, stderr }));
});

test('isAddress accepts 0x + 40 hex only', () => {
  assert.equal(isAddress(WALLET), true);
  assert.equal(isAddress(` ${WALLET.toUpperCase().replace('0X', '0x')} `), true);
  for (const bad of ['', '0x123', 'hello', `${WALLET}00`, null, 42]) assert.equal(isAddress(bad), false);
});

test('scan and check return the API JSON', async () => {
  assert.equal((await scan(WALLET, { base })).grade, 'C');
  assert.equal((await check(SPENDER, { base })).level, 'stop');
  assert.equal(resultUrl(WALLET.toUpperCase().replace('0X', '0x')), `https://qbitmap.xyz/r/${WALLET}`);
});

test('a bad address never reaches the network', async () => {
  const before = hits;
  await assert.rejects(scan('0xnope', { base }), QbitmapError);
  assert.equal(hits, before);
});

test('rate limits surface the server message and retry-after', async () => {
  await assert.rejects(scan('0x00000000000000000000000000000000000000aa', { base }), (e) => e.status === 429 && e.retryAfter === 5 && /Too many/.test(e.message));
});

test('CLI prints the grade, who can move funds and the first fix', async () => {
  const r = await run([WALLET, '--base', base]);
  assert.equal(r.code, 0);
  assert.match(r.stdout, /Grade C {2}55\/100/);
  assert.match(r.stdout, /Unverified contract 0x4217…f53d · all of your USDG/);
  assert.match(r.stdout, /SemiModularAccount7702/);
  assert.match(r.stdout, /Fix first\n {2}Revoke the unlimited USDG approval\./);
});

test('CLI --json, check, --fail-below and errors', async () => {
  assert.equal(JSON.parse((await run([WALLET, '--json', '--base', base])).stdout).score, 55);
  assert.match((await run(['check', SPENDER, '--base', base])).stdout, /× Source code is not verified\./);
  assert.equal((await run([WALLET, '--fail-below', 'B', '--base', base])).code, 2);
  assert.equal((await run([WALLET, '--fail-below', 'C', '--base', base])).code, 0);
  const bad = await run(['0x123']);
  assert.equal(bad.code, 1);
  assert.match(bad.stderr, /not an EVM address/);
  assert.equal((await run(['--fail-below', 'Z', WALLET])).code, 1);
});
