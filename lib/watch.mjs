// Wallet watch: a browser that opted in gets a push notification when a watched wallet changes in a way that matters:
// a new or larger approval, a new EIP-7702 delegate, a worse grade, or a contract it has approved swapping its code or
// changing hands. Payload-less Web Push (VAPID only): the push wakes the service worker, which asks /api/v1/notes for
// the text. Stored: push endpoint + watched address. No IP, no account, no wallet signature.
import { DatabaseSync } from 'node:sqlite';
import { generateKeyPairSync, createPrivateKey, sign, createHash } from 'node:crypto';
import { mkdirSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { RPC } from './chain.mjs';
import { rpc, backgroundTurn } from './rpc.mjs';
import { controlOf } from './control.mjs';

export const PER_ENDPOINT = 5;
export const MAX_WALLETS = Number(process.env.WATCH_MAX || 80) // one pass reads a wallet in about 6 s: 80 wallets fit the 10-minute promise;
export const WATCH_MS = Number(process.env.WATCH_MS || 10 * 60_000);

// Only real push services: the server POSTs to this URL, so anything else would let a caller aim it at any host.
const PUSH_HOSTS = [/^fcm\.googleapis\.com$/, /(^|\.)push\.services\.mozilla\.com$/, /(^|\.)notify\.windows\.com$/, /^web\.push\.apple\.com$/, /^push\.apple\.com$/];
export function validEndpoint(e) {
  if (typeof e !== 'string' || e.length > 600) return false;
  let u; try { u = new URL(e); } catch { return false; }
  if (u.protocol !== 'https:' || u.port) return false;
  if (process.env.PUSH_TEST_HOST && u.hostname === process.env.PUSH_TEST_HOST) return true;
  return PUSH_HOSTS.some((re) => re.test(u.hostname));
}

const b64u = (buf) => Buffer.from(buf).toString('base64url');
let vapid = null;
export function vapidKeys(file = fileURLToPath(new URL('../data/vapid.json', import.meta.url))) {
  if (vapid) return vapid;
  if (!existsSync(file)) {
    const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, JSON.stringify(privateKey.export({ format: 'jwk' })), { mode: 0o600 });
  }
  const jwk = JSON.parse(readFileSync(file, 'utf8'));
  const key = createPrivateKey({ key: jwk, format: 'jwk' });
  const pub = b64u(Buffer.concat([Buffer.from([4]), Buffer.from(jwk.x, 'base64url'), Buffer.from(jwk.y, 'base64url')]));
  return (vapid = { key, pub });
}
export function vapidJwt(aud, { now = Date.now(), sub = process.env.SITE_URL || 'https://localhost' } = {}) {
  const { key } = vapidKeys();
  const h = b64u(JSON.stringify({ typ: 'JWT', alg: 'ES256' }));
  const p = b64u(JSON.stringify({ aud, exp: Math.floor(now / 1000) + 12 * 3600, sub }));
  const sig = sign('sha256', Buffer.from(`${h}.${p}`), { key, dsaEncoding: 'ieee-p1363' });
  return `${h}.${p}.${b64u(sig)}`;
}
export async function sendPush(endpoint) {
  if (!validEndpoint(endpoint)) return 400;
  const res = await fetch(endpoint, {
    method: 'POST',
    body: new Uint8Array(0), // an empty body: fetch sets Content-Length 0 itself (a hand-set header is refused by the shared HTTP agent)
    headers: { TTL: '86400', Urgency: 'high', Authorization: `vapid t=${vapidJwt(new URL(endpoint).origin)}, k=${vapidKeys().pub}` },
    signal: AbortSignal.timeout(8000), redirect: 'manual',
  });
  res.body?.cancel().catch(() => {});
  return res.status;
}

let db = null;
export function openWatch(file = process.env.WATCH_DB || fileURLToPath(new URL('../data/watch.db', import.meta.url))) {
  if (db) return db;
  mkdirSync(dirname(file), { recursive: true });
  db = new DatabaseSync(file);
  db.exec(`PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS watches (endpoint TEXT NOT NULL, address TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (endpoint, address));
    CREATE TABLE IF NOT EXISTS state (address TEXT PRIMARY KEY, snap TEXT NOT NULL, at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS notes (id INTEGER PRIMARY KEY AUTOINCREMENT, endpoint TEXT NOT NULL, address TEXT NOT NULL, title TEXT NOT NULL, body TEXT NOT NULL, at INTEGER NOT NULL, sent INTEGER NOT NULL DEFAULT 0);
    CREATE INDEX IF NOT EXISTS notes_ep ON notes (endpoint, sent);`);
  return db;
}

/** Add or remove one watched wallet for one browser. → { ok, watching:[...] } or { error, status } */
export const PER_ADDRESS = 50;
// A browser's first watch proves its push address is real: we send it one notification ("Watching …") and keep the watch
// only if the push service accepts it. Fake addresses on a real push host are refused before they take a slot.
export let lastVerify = null;
export async function verifyEndpoint(endpoint, address) {
  const d = openWatch();
  if (!validEndpoint(endpoint)) return false;
  if (d.prepare('SELECT 1 FROM watches WHERE endpoint = ?').get(endpoint)) return true;
  const a = address.toLowerCase(), short = a.slice(0, 6) + '…' + a.slice(-4);
  const id = d.prepare('INSERT INTO notes (endpoint, address, title, body, at) VALUES (?, ?, ?, ?, ?)').run(endpoint, a, `Watching ${short}`, 'Notifications are on. You will hear from this site when this wallet gets a new approval or delegate, or a contract it approved changes.', Date.now()).lastInsertRowid;
  let st = 0; try { st = await sendPush(endpoint); } catch {}
  if (!st || st >= 500) { try { st = await sendPush(endpoint); } catch {} } // one retry: a slow first connection is not a fake address
  // refuse only when the push service itself says the address is not real (4xx); a timeout or a 5xx cannot prove that
  if (!(st >= 400 && st < 500)) return true;
  // a subscription made a moment ago can be unknown to the push service for a second or two: ask once more before refusing
  await new Promise((ok) => setTimeout(ok, 2000)); try { st = await sendPush(endpoint); } catch { st = 0; }
  if (!(st >= 400 && st < 500)) return true;
  d.prepare('DELETE FROM notes WHERE id = ?').run(id);
  lastVerify = st;
  return false;
}
export function setWatch(endpoint, address, on) {
  const d = openWatch();
  if (!validEndpoint(endpoint)) return { error: 'This browser’s push address is not one we can send to.', status: 400 };
  const a = address.toLowerCase();
  if (on) {
    const mine = d.prepare('SELECT COUNT(*) n FROM watches WHERE endpoint = ?').get(endpoint).n;
    const exists = d.prepare('SELECT 1 FROM watches WHERE endpoint = ? AND address = ?').get(endpoint, a);
    if (!exists && mine >= PER_ENDPOINT) return { error: `One browser can watch ${PER_ENDPOINT} wallets. Stop watching one first.`, status: 409 };
    const known = d.prepare('SELECT 1 FROM watches WHERE address = ?').get(a);
    if (!exists && d.prepare('SELECT COUNT(*) n FROM watches WHERE address = ?').get(a).n >= PER_ADDRESS) return { error: 'Too many browsers are watching this wallet right now.', status: 503 };
    const total = d.prepare('SELECT COUNT(DISTINCT address) n FROM watches').get().n;
    if (!known && total >= MAX_WALLETS) return { error: 'Watch is full right now. The wallet is still saved in this browser.', status: 503 };
    d.prepare('INSERT OR IGNORE INTO watches (endpoint, address, at) VALUES (?, ?, ?)').run(endpoint, a, Date.now());
  } else {
    d.prepare('DELETE FROM watches WHERE endpoint = ? AND address = ?').run(endpoint, a);
    if (!d.prepare('SELECT 1 FROM watches WHERE endpoint = ?').get(endpoint)) d.prepare('DELETE FROM notes WHERE endpoint = ?').run(endpoint);
    if (!d.prepare('SELECT 1 FROM watches WHERE address = ?').get(a)) d.prepare('DELETE FROM state WHERE address = ?').run(a);
  }
  return { ok: true, watching: d.prepare('SELECT address FROM watches WHERE endpoint = ?').all(endpoint).map((x) => x.address) };
}

/** Unsent notes for one browser, newest first; marks them sent. */
export function takeNotes(endpoint) {
  const d = openWatch();
  if (!validEndpoint(endpoint)) return null;
  const rows = d.prepare('SELECT id, address, title, body, at FROM notes WHERE endpoint = ? AND sent = 0 ORDER BY id DESC LIMIT 5').all(endpoint);
  if (rows.length) d.prepare(`UPDATE notes SET sent = 1 WHERE endpoint = ? AND id <= ?`).run(endpoint, rows[0].id);
  d.prepare('DELETE FROM notes WHERE at < ?').run(Date.now() - 7 * 86400e3);
  return rows.map((r) => ({ title: r.title, body: r.body, url: `/?a=${r.address}`, at: r.at }));
}

const short = (a) => (a ? `${a.slice(0, 6)}…${a.slice(-4)}` : '');
const spenderName = (x) => x.name || (x.verified === false ? `Unverified contract ${short(x.spender)}` : x.type === 'eoa' ? `Personal wallet ${short(x.spender)}` : short(x.spender));

/** The parts of a scan that a change notification is about. */
export function snapOf(r, control = {}) {
  const auth = {};
  for (const a of r.authorities || []) {
    auth[a.spender.toLowerCase() + ':' + (a.token.address || a.token.symbol).toLowerCase()] = {
      spender: a.spender.toLowerCase(), sym: a.token.symbol, u: !!a.unlimited, amt: Number(a.amount) || 0,
      usd: Math.round((a.atRiskUsd || 0) * 100) / 100, name: a.spenderName || null, verified: a.verified, type: a.spenderType,
    };
  }
  return { grade: r.grade ?? null, delegate: r.key?.delegate?.address?.toLowerCase() || null, auth, control };
}

/** What changed between two snapshots, as notification lines. Pure: tested without a chain. */
export function diffSnaps(prev, next, address) {
  const out = [];
  const w = short(address);
  for (const [k, x] of Object.entries(next.auth)) {
    const p = prev.auth[k];
    if (!p) out.push({ title: `New approval on ${w}`, body: `${x.u ? 'Unlimited' : x.amt.toLocaleString('en-US', { maximumFractionDigits: 4 })} ${x.sym} to ${spenderName(x)}${x.usd > 0 ? `: $${x.usd.toFixed(2)} it can move today` : ''}.` });
    else if ((x.u && !p.u) || (!x.u && !p.u && x.amt > p.amt * 1.001)) out.push({ title: `Larger approval on ${w}`, body: `${x.sym} allowance to ${spenderName(x)} went up to ${x.u ? 'unlimited' : x.amt.toLocaleString('en-US', { maximumFractionDigits: 4 })}.` });
  }
  if (next.delegate && next.delegate !== prev.delegate) out.push({ title: `New code acts for ${w}`, body: `An EIP-7702 delegate was set: ${short(next.delegate)}. Code at that address can now move this wallet’s funds.` });
  for (const [s, c] of Object.entries(next.control || {})) {
    const p = prev.control?.[s];
    if (!p) continue;
    const which = Object.values(next.auth).find((x) => x.spender === s);
    const label = which ? `${spenderName(which)} (approved for ${which.sym})` : short(s);
    if (c.code && p.code && c.code !== p.code) out.push({ title: `A contract you approved changed its code`, body: `${label} on ${w} now runs different code. Check it before it moves anything.` });
    else if (c.impl && p.impl && c.impl !== p.impl) out.push({ title: `A contract you approved was upgraded`, body: `${label} on ${w} now points to new code at ${short(c.impl)}. Check it, or revoke.` });
    if (c.owner && p.owner && c.owner !== p.owner) out.push({ title: `A contract you approved changed hands`, body: `${label} on ${w}: its owner went from ${short(p.owner)} to ${short(c.owner)}.` });
  }
  const order = 'ABCDF';
  if (prev.grade && next.grade && order.indexOf(next.grade) > order.indexOf(prev.grade) && !out.length) out.push({ title: `${w} went from ${prev.grade} to ${next.grade}`, body: 'Open it to see what moved.' });
  return out;
}

async function controlSnap(r) {
  const out = {};
  const spenders = [...new Set((r.authorities || []).filter((a) => a.spenderType === 'contract').map((a) => a.spender.toLowerCase()))].slice(0, 12);
  for (const s of spenders) {
    await backgroundTurn();
    try {
      const [ctl, code] = await Promise.all([controlOf(s), rpc(RPC, 'eth_getCode', [s, 'latest'], { retries: 1, timeout: 6000, background: true })]);
      out[s] = { impl: ctl.implementation || null, owner: ctl.owner?.address || null, code: code ? createHash('sha256').update(code.toLowerCase()).digest('hex').slice(0, 16) : null };
    } catch { /* unreadable this round: no entry, so nothing is compared or claimed */ }
  }
  return out;
}

/** One pass over every watched wallet. scanFn is the server's cached scan. Returns how many notes were queued. */
export async function watchPass(scanFn, { log = () => {} } = {}) {
  const d = openWatch();
  const addrs = d.prepare('SELECT DISTINCT address FROM watches').all().map((x) => x.address);
  let queued = 0;
  for (const a of addrs) {
    try {
      await backgroundTurn();
      const r = await scanFn(a);
      if (!r || r.stale || r.grade == null && !(r.authorities || []).length) continue;
      const next = snapOf(r, await controlSnap(r));
      const row = d.prepare('SELECT snap FROM state WHERE address = ?').get(a);
      d.prepare('INSERT INTO state (address, snap, at) VALUES (?, ?, ?) ON CONFLICT (address) DO UPDATE SET snap = excluded.snap, at = excluded.at').run(a, JSON.stringify(next), Date.now());
      if (!row) continue; // first look is the baseline, nothing to compare yet
      const changes = diffSnaps(JSON.parse(row.snap), next, a);
      if (!changes.length) continue;
      const eps = d.prepare('SELECT endpoint FROM watches WHERE address = ?').all(a).map((x) => x.endpoint);
      for (const ep of eps) {
        for (const c of changes.slice(0, 3)) d.prepare('INSERT INTO notes (endpoint, address, title, body, at) VALUES (?, ?, ?, ?, ?)').run(ep, a, c.title, c.body, Date.now());
        queued += Math.min(3, changes.length);
        const status = await sendPush(ep).catch(() => 0);
        if (status === 404 || status === 410) d.prepare('DELETE FROM watches WHERE endpoint = ?').run(ep); // the browser unsubscribed
      }
    } catch (e) { log('watch', e); }
  }
  return queued;
}

export function watchStats() {
  const d = openWatch();
  return { wallets: d.prepare('SELECT COUNT(DISTINCT address) n FROM watches').get().n, browsers: d.prepare('SELECT COUNT(DISTINCT endpoint) n FROM watches').get().n };
}
