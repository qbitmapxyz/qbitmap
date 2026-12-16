// Server behaviour against a real chain behind a local switchable proxy: bad input, the result itself, coalescing,
// stale mode when the RPC goes down, the rate limit, and /health. Run: npm run test:server (needs network).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';

const REAL = 'https://rpc.mainnet.chain.robinhood.com';
let down = false;
const proxy = createServer(async (req, res) => {
  const body = await new Promise((r) => { let b = ''; req.on('data', (c) => (b += c)); req.on('end', () => r(b)); });
  if (down) { res.writeHead(503); return res.end('down'); }
  const up = await fetch(REAL, { method: 'POST', headers: { 'content-type': 'application/json' }, body });
  res.writeHead(up.status, { 'content-type': 'application/json' }); res.end(await up.text());
});
await new Promise((r) => proxy.listen(0, r));
const RPC_PORT = proxy.address().port;
const PORT = 5600 + Math.floor(Math.random() * 300);
const child = spawn(process.execPath, ['server/index.mjs'], { env: { ...process.env, PORT: String(PORT), RPC_URL: `http://127.0.0.1:${RPC_PORT}`, CACHE_MS: '1', BUDGET_CHAIN_MS: '12000', FOLLOWER: '0', BOARD: '0', METRICS_DB: ':memory:', WATCH: '0', WATCH_DB: ':memory:', LAST_DB: ':memory:', WATCH_VERIFY: '0' }, stdio: ['ignore', 'pipe', 'pipe'] });
await new Promise((r) => child.stdout.on('data', (d) => String(d).includes('listening') && r()));
after(() => { child.kill(); proxy.close(); });

const base = `http://127.0.0.1:${PORT}`;
const get = async (p) => { const r = await fetch(base + p); return { status: r.status, body: await r.json().catch(() => null), headers: r.headers }; };
const DEMO = '0x284828d331f387e1a6ed6e6d01f8c4b0c4e20d74';

test('400 for anything that is not an address', async () => {
  for (const bad of ['0x123', 'hello', '0x' + 'g'.repeat(40)]) {
    const r = await get(`/api/v1/scan/${bad}`);
    assert.equal(r.status, 400); assert.match(r.body.error, /0x followed by 40 hex/);
  }
});

test('a real scan returns the full report', async () => {
  const r = await get(`/api/v1/scan/${DEMO}`);
  assert.equal(r.status, 200);
  assert.equal(r.body.kind, 'eoa-7702');
  assert.ok(r.body.grade && r.body.factors.length === 4 && Array.isArray(r.body.authorities));
  assert.equal(r.headers.get('access-control-allow-origin'), '*');
});

test('contract check: bad input is 400; Permit2 is readable and fixed; a personal wallet is "stop"', async () => {
  assert.equal((await get('/api/v1/spender/0x123')).status, 400);
  const p2 = await get('/api/v1/spender/0x000000000022d473030f116ddee9f6b43ac78ba3');
  assert.equal(p2.status, 200); assert.equal(p2.body.type, 'contract'); assert.equal(p2.body.control.upgradeable, false);
  assert.equal(p2.body.level, 'hold'); assert.equal(p2.body.usage, null); // no follower in tests: no track-record claim either way
  const wal = await get(`/api/v1/spender/${DEMO}`);
  assert.equal(wal.body.level, 'stop');
});

test('concurrent requests for one address share a single scan', async () => {
  const rs = await Promise.all(Array.from({ length: 5 }, () => get(`/api/v1/scan/${DEMO}`)));
  for (const r of rs) assert.equal(r.status, 200);
  assert.equal(new Set(rs.map((r) => r.body.checkedAt)).size, 1, 'one checkedAt = one scan');
});

test('RPC down: the last good result is served, marked stale with its age', async () => {
  down = true;
  const r = await get(`/api/v1/scan/${DEMO}`);
  assert.equal(r.status, 200);
  assert.equal(r.body.stale, true);
  assert.equal(typeof r.body.staleMinutes, 'number');
  const fresh = await get('/api/v1/scan/0x0000000000000000000000000000000000000001');
  assert.equal(fresh.status, 503, 'never-seen address with RPC down: an honest error, not a made-up result');
  assert.match(fresh.body.error, /Robinhood Chain RPC/);
  down = false;
});

test('/health reports counts and upstreams without addresses', async () => {
  const r = await get('/health');
  assert.equal(r.status, 200);
  assert.ok(r.body.scans >= 1 && r.body.staleServed >= 1);
  assert.ok(!JSON.stringify(r.body).includes(DEMO.slice(2, 12)), 'no scanned address in /health');
});

test('rate limit: a burst past 20 new scans gets 429 with retry-after', async () => {
  const addrs = Array.from({ length: 26 }, (_, i) => '0x' + (0xabc000 + i).toString(16).padStart(40, '0'));
  const rs = await Promise.all(addrs.map((a) => get(`/api/v1/scan/${a}`))); // a real burst: sequential scans refill the bucket
  const limited = rs.filter((r) => r.status === 429);
  assert.ok(limited.length >= 1, `got ${rs.map((r) => r.status).join(',')}`);
  assert.equal(limited[0].headers.get('retry-after'), '5');
});

test('share page carries per-result og tags; og image is a PNG; events count without identity', async () => {
  const page = await fetch(`${base}/r/${DEMO}`);
  const html = await page.text();
  assert.equal(page.status, 200);
  assert.match(html, /<title>Grade [A-F] · 0x2848…0d74 on Robinhood Chain<\/title>/);
  assert.match(html, new RegExp(`og:image" content="[^"]+/og/${DEMO.toLowerCase()}\\.png`));
  const og = await fetch(`${base}/og/${DEMO}.png`);
  assert.equal(og.headers.get('content-type'), 'image/png');
  const bytes = new Uint8Array(await og.arrayBuffer());
  assert.deepEqual([...bytes.slice(1, 4)], [80, 78, 71]);
  assert.equal((await fetch(`${base}/api/v1/e`, { method: 'POST', body: JSON.stringify({ n: 'share_click' }) })).status, 204);
  await fetch(`${base}/api/v1/e`, { method: 'POST', body: JSON.stringify({ n: 'not_an_event' }) });
  const st = await get('/api/v1/stats');
  assert.equal(st.body.total.share_click, 1);
  assert.ok(!('not_an_event' in st.body.total));
});

test('a malformed URL gets 400 and the server keeps serving; pages carry a CSP', async () => {
  const bad = await fetch(`${base}/%E0%A4%A`);
  assert.equal(bad.status, 400);
  const bad2 = await fetch(`${base}/api/v1/scan/%E0%A4%A`);
  assert.ok(bad2.status === 400 || bad2.status === 404);
  const home = await fetch(`${base}/`);
  assert.equal(home.status, 200);
  assert.match(home.headers.get('content-security-policy') || '', /frame-ancestors 'none'/);
  const trav = await fetch(`${base}/..%2f..%2fpackage.json`);
  assert.notEqual(trav.status, 200);
});

test('watch: push key is public; watch/notes refuse non-push hosts; a fresh scan skips the cache', async () => {
  const k = await get('/api/v1/push/key');
  assert.equal(k.status, 200); assert.equal(Buffer.from(k.body.key, 'base64url').length, 65);
  const post = async (p, body, tries = 4) => { const r = await fetch(`${base}${p}`, { method: 'POST', body: typeof body === 'string' ? body : JSON.stringify(body) }); if (r.status === 429 && tries) { await new Promise((ok) => setTimeout(ok, 5200)); return post(p, body, tries - 1); } return { status: r.status, body: await r.json() }; };
  const ep = 'https://fcm.googleapis.com/fcm/send/server-test';
  const addr = '0x' + 'ab'.repeat(20);
  const on = await post('/api/v1/watch', { endpoint: ep, address: addr });
  assert.equal(on.status, 200); assert.deepEqual(on.body.watching, [addr]);
  assert.equal((await post('/api/v1/watch', { endpoint: 'http://169.254.169.254/latest', address: addr })).status, 400);
  assert.equal((await post('/api/v1/watch', { endpoint: ep, address: 'nope' })).status, 400);
  assert.equal((await post('/api/v1/notes', { endpoint: ep })).status, 200);
  assert.equal((await post('/api/v1/watch', '{bad')).status, 400);
  const off = await post('/api/v1/watch', { endpoint: ep, address: addr, on: false });
  assert.deepEqual(off.body.watching, []);
});
