// HTTP server: static web/ + JSON API. Node built-ins only.
import { createServer } from 'node:http';
import { gzipSync, brotliCompressSync, constants as zlibConstants } from 'node:zlib';
import { createHash } from 'node:crypto';
import { readFile, stat } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { join, extname, normalize } from 'node:path';
import { scan, isAddress } from '../lib/scan.mjs';
import { checkSpender } from '../lib/spender.mjs';
import { estimateMoves, buildPlan } from '../lib/moveout.mjs';
import { foreground, gateState } from '../lib/rpc.mjs';
import { rpc } from '../lib/rpc.mjs';
import { RPC } from '../lib/chain.mjs';
import { startFollower, storeStats } from '../lib/approvals.mjs';
import { startDeepWorkers, enqueueDeep, deepStatus, deepQueueLength } from '../lib/deepscan.mjs';
import { indexerAvailable } from '../lib/indexer.mjs';
import { buildBoard } from '../lib/board.mjs';
import { renderOg } from '../lib/og.mjs';
import { openMetrics, count, summary } from '../lib/metrics.mjs';
import { LastStore } from '../lib/laststore.mjs';
import { openWatch, setWatch, verifyEndpoint, lastVerify, takeNotes, watchPass, watchStats, vapidKeys, WATCH_MS } from '../lib/watch.mjs';
import { mkdirSync, writeFileSync, readFileSync as readSync, existsSync } from 'node:fs';
// The full-history walk costs ±4,600 getLogs per wallet; against the official RPC that spends the IP's rate limit and makes every scan fail.
// It stays off unless DEEP=1 (or a Blockscout key gives the full history instead).
const DEEP_ON = process.env.FOLLOWER !== '0' && process.env.DEEP === '1' && !indexerAvailable();

const PORT = Number(process.env.PORT || 5490);
const WEB = join(import.meta.dirname, '..', 'web');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.json': 'application/json', '.ico': 'image/x-icon', '.webmanifest': 'application/manifest+json' };

// Result cache (60 s) and a per-client token bucket. Client IPs are rate-limit keys held in memory only (10 minutes), never written down and never stored with addresses.
const cache = new Map();
const CACHE_MS = Number(process.env.CACHE_MS || 60_000);
const BRAND = process.env.BRAND_NAME || 'Qbitmap';
const LLMS = () => `# Qbitmap\n\n> Quantum readiness for Robinhood Chain wallets. Paste an address to get a grade (A to F), how much of the balance sits behind an exposed public key, every contract that can move the wallet's tokens today (approvals, Permit2, EIP-7702 delegation), and the first thing to fix. Free, read-only, no wallet connection. Built on Robinhood Chain; not affiliated with Robinhood.\n\n## Pages\n\n- [Scan a wallet](${SITE}/): the main tool\n- [Methodology](${SITE}/methodology/): the four factors, their weights, data sources and limits\n- [Public API](${SITE}/api/): JSON endpoints, rate limited\n\n## Notes\n\nGrades describe exposure, not a prediction of when quantum computers arrive. Data is read live from the chain; a result is served from cache for 60 seconds, and the last one per address is kept up to a day as a fallback.\n`;
// The commit this server runs, written to ./BUILD at deploy time, so anyone can match the live site to the public repo.
const BUILD = (() => { try { const v = readFileSync(new URL('../BUILD', import.meta.url), 'utf8').trim(); return /^[0-9a-f]{40}$/.test(v) ? v : null; } catch { return null; } })();
const REPO = 'https://github.com/qbitmapxyz/qbitmap';
const SITE = (process.env.SITE_URL || `http://localhost:${process.env.PORT || 5490}`).replace(/\/$/, '');
if (process.env.METRICS !== '0') openMetrics();
const TRUST_PROXY = process.env.TRUST_PROXY === '1';
const clientIp = (req) => (TRUST_PROXY && String(req.headers['x-real-ip'] || '').slice(0, 45)) || req.socket.remoteAddress || '?';
const buckets = new Map();
// events are counted, never stored with who sent them; one source gets 30 a minute, the rest are dropped quietly
const evBuckets = new Map();
function allowEvent(ip) { const now = Date.now(), b = evBuckets.get(ip) || { t: now, n: 30 }; b.n = Math.min(30, b.n + ((now - b.t) / 2000)); b.t = now; if (b.n < 1 || (!evBuckets.has(ip) && evBuckets.size > 50_000)) return false; b.n -= 1; evBuckets.set(ip, b); return true; }
let storeStatsAt = 0, storeStatsVal = null;
const cachedStoreStats = () => { if (Date.now() - storeStatsAt > 60_000) { storeStatsVal = storeStats(); storeStatsAt = Date.now(); } return storeStatsVal; };
function allow(ip) {
  const now = Date.now(); const b = buckets.get(ip) || { t: now, n: 20 };
  b.n = Math.min(20, b.n + ((now - b.t) / 1000) * 0.5); b.t = now; // 20 burst, 1 scan / 2 s sustained
  if (!buckets.has(ip) && buckets.size > 50_000) return false; // a flood of new sources cannot grow memory without end
  if (b.n < 1) { buckets.set(ip, b); return false; }
  b.n -= 1; buckets.set(ip, b); return true;
}
setInterval(() => { const cut = Date.now() - 600_000; for (const [k, v] of buckets) if (v.t < cut) buckets.delete(k); for (const [k, v] of evBuckets) if (v.t < cut) evBuckets.delete(k); for (const [k, v] of cache) if (v.at < Date.now() - CACHE_MS) cache.delete(k); }, 60_000).unref();

const json = (res, code, body, extra = {}) => { res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'access-control-allow-origin': '*', ...extra }); res.end(JSON.stringify(body, (k, v) => (typeof v === 'bigint' ? v.toString() : v))); };
const upstream = {}; // rpc / sourcify / geckoterminal: last warm-up result
const errors = []; // last 50 errors, no addresses or IPs
const logErr = (where, e) => { errors.push({ at: new Date().toISOString(), where, msg: String(e?.message || e).slice(0, 160) }); if (errors.length > 50) errors.shift(); };

// Last good result per address, kept up to 24 h (memory + data/last.db, so a restart keeps it), served marked stale, with its
// age, when the chain RPC is down. Holds addresses and results, never who asked.
const STALE_MS = 24 * 3600_000;
const lastGood = new LastStore(process.env.LAST_DB || join(import.meta.dirname, '..', 'data', 'last.db'), STALE_MS);
setInterval(() => lastGood.prune(), 3600_000).unref();
const inflight = new Map(); // one scan per address at a time; concurrent requests share it
const stats = { scans: 0, failures: 0, stale: 0, lastOkAt: null, lastMs: [] };

// Newest result for a share page / og image: memory first (no new chain work for a link preview), else one scan.
async function resultFor(key, req) {
  const hit = cache.get(key) || lastGood.get(key);
  if (hit) return hit.r;
  const ip = clientIp(req);
  if (!inflight.has(key) && !allow(ip)) return null;
  let p = inflight.get(key);
  if (!p) { p = foreground(() => scan(key)).finally(() => inflight.delete(key)); inflight.set(key, p); }
  const r = await p; lastGood.set(key, { at: Date.now(), r }); return r;
}
const escHtml = (x) => String(x).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const shortAddr = (a) => a.slice(0, 6) + '…' + a.slice(-4);
const usdS = (n) => '$' + Number(n || 0).toLocaleString('en-US', { maximumFractionDigits: n >= 100 ? 0 : 2 });
function shareMeta(r) {
  if (r.grade == null) return { title: `${shortAddr(r.address)} on Robinhood Chain: nothing to grade`, desc: 'See who can move the money in any Robinhood Chain wallet. Free, read-only, no wallet connection.' };
  const moved = r.headline?.movableUsd > 0 ? `${usdS(r.headline.movableUsd)} can be moved by someone else today.` : 'No one else can move it today.';
  return { title: `Grade ${r.grade} · ${shortAddr(r.address)} on Robinhood Chain`, desc: `Score ${r.score}/100. ${moved} ${r.key?.exposed ? usdS(r.totalUsd) + ' sits behind a public key.' : 'Its key has never signed.'} Check yours, free and read-only.` };
}
async function sharePage(req, res, addr) {
  const key = addr.toLowerCase();
  let html = await readFile(join(WEB, 'index.html'), 'utf8');
  const r = await resultFor(key, req).catch(() => null);
  if (r) {
    const m = shareMeta(r), img = `${SITE}/og/${key}.png?v=${Date.parse(r.checkedAt) || 0}`;
    const set = (re, tag) => { html = html.replace(re, () => tag); };
    set(/<title>[^<]*<\/title>/, `<title>${escHtml(m.title)}</title>`);
    set(/<meta property="og:title"[^>]*>/, `<meta property="og:title" content="${escHtml(m.title)}">`);
    set(/<meta property="og:description"[^>]*>/, `<meta property="og:description" content="${escHtml(m.desc)}">`);
    set(/<meta name="twitter:title"[^>]*>/, `<meta name="twitter:title" content="${escHtml(m.title)}">`);
    set(/<meta name="twitter:description"[^>]*>/, `<meta name="twitter:description" content="${escHtml(m.desc)}">`);
    set(/<meta property="og:image"[^>]*>/, `<meta property="og:image" content="${img}">`);
    set(/<meta name="twitter:image"[^>]*>/, `<meta name="twitter:image" content="${img}">`);
    set(/<meta property="og:url"[^>]*>/, `<meta property="og:url" content="${SITE}/r/${key}">`);
  }
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-cache', 'x-content-type-options': 'nosniff', 'referrer-policy': 'strict-origin-when-cross-origin', ...PAGE_SEC });
  res.end(html);
}
const ogCache = new Map(); // key → { at, png }, 10 min, max 500
async function ogImage(req, res, addr) {
  const key = addr.toLowerCase();
  const c = ogCache.get(key);
  let body = c && Date.now() - c.at < 600_000 ? c.png : null;
  if (!body) {
    const r = await resultFor(key, req).catch(() => null);
    if (!r) { res.writeHead(302, { location: '/og.png' }); return res.end(); }
    body = renderOg(r, BRAND); ogCache.set(key, { at: Date.now(), png: body }); if (ogCache.size > 500) ogCache.delete(ogCache.keys().next().value);
  }
  res.writeHead(200, { 'content-type': 'image/png', 'cache-control': 'public, max-age=600', 'x-content-type-options': 'nosniff' });
  res.end(body);
}
// Watch: one browser's push address + the wallets it watches. Same per-client limit as scans.
// new watches per client per day: one client cannot fill the shared watch list. Kept in memory only, never next to an address.
const newWatches = new Map();
function allowNewWatch(ip) {
  const day = new Date().toISOString().slice(0, 10), e = newWatches.get(ip);
  if (!e || e.day !== day) { if (newWatches.size > 50_000) newWatches.clear(); newWatches.set(ip, { day, n: 1 }); return true; }
  return ++e.n <= 10;
}
async function apiWatch(req, res, path) {
  const ip = clientIp(req);
  if (!allow(ip)) return json(res, 429, { error: 'Too many requests in a row. Wait a few seconds.' }, { 'retry-after': '5' });
  let b; try { b = JSON.parse(await readBody(req, 2048)); } catch { return json(res, 400, { error: 'Unreadable request.' }); }
  if (path === '/api/v1/notes') { const n = takeNotes(b?.endpoint); return n ? json(res, 200, { notes: n }) : json(res, 400, { error: 'Unknown push address.' }); }
  if (!isAddress(b?.address)) return json(res, 400, { error: 'Not an EVM address.' });
  if (b.on !== false && !allowNewWatch(ip)) return json(res, 429, { error: 'This connection has started ten watches today. Try again tomorrow.' });
  if (b.on !== false && process.env.WATCH_VERIFY !== '0' && !(await verifyEndpoint(b.endpoint, b.address)) && (logErr('watch-verify', 'push service answered ' + lastVerify), true)) return json(res, 400, { error: 'This browser’s push service did not accept a test notification. Allow notifications for this site, then press Watch again.' });
  const r = setWatch(b.endpoint, b.address, b.on !== false);
  if (r.error) return json(res, r.status, { error: r.error });
  if (b.on !== false) count('alert_subscribe');
  return json(res, 200, r);
}
// the watch pass reads through the same cache the page uses, so a watched wallet costs one scan per pass at most
async function scanForWatch(a) {
  const hit = cache.get(a);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.r;
  const r = await scan(a);
  cache.set(a, { at: Date.now(), r }); lastGood.set(a, { at: Date.now(), r });
  return r;
}

async function readBody(req, max = 512) { let b = ''; for await (const ch of req) { b += ch; if (b.length > max) break; } return b; }

async function apiScan(req, res, addr, fresh = false) {
  if (!isAddress(addr)) return json(res, 400, { error: 'Not an EVM address. Paste 0x followed by 40 hex characters.' });
  const key = addr.toLowerCase();
  const hit = cache.get(key);
  if (hit && !fresh && Date.now() - hit.at < CACHE_MS) return json(res, 200, { ...hit.r, cached: true });
  const ip = clientIp(req);
  if ((fresh || !inflight.has(key)) && !allow(ip)) return json(res, 429, { error: 'Too many scans in a row. Wait a few seconds and try again.' }, { 'retry-after': '5' });
  try {
    let p = inflight.get(key);
    if (!p) { p = foreground(() => scan(key)).finally(() => inflight.delete(key)); inflight.set(key, p); }
    const t = performance.now();
    const r = await p;
    stats.scans++; stats.lastOkAt = new Date().toISOString();
    stats.lastMs.push(Math.round(performance.now() - t)); if (stats.lastMs.length > 200) stats.lastMs.shift();
    // A result with pending parts is cached briefly, so a rescan a few seconds later picks up the finished lookups.
    cache.set(key, { at: Date.now() - (r.pending?.length ? Math.max(0, CACHE_MS - 5000) : 0), r });
    lastGood.set(key, { at: Date.now(), r });
    // No full history yet for a wallet that has been used: put it in line for the background walk (result shows up on the next scan).
    if (DEEP_ON && r.coverage?.mode !== 'full' && r.kind !== 'contract' && (r.key.exposed || r.totalUsd > 0) && (!r.coverage?.deep || r.coverage.deep.status === 'none')) enqueueDeep(key).catch((e) => logErr('deep enqueue', e));
    if (lastGood.size > 5000) lastGood.delete(lastGood.keys().next().value);
    return json(res, 200, r);
  } catch (e) {
    logErr('scan', e);
    if (e.status === 400) return json(res, 400, { error: e.message });
    stats.failures++;
    const old = lastGood.get(key);
    if (old && Date.now() - old.at < STALE_MS) { stats.stale++; return json(res, 200, { ...old.r, stale: true, staleMinutes: Math.round((Date.now() - old.at) / 60000), staleReason: e.message }); }
    return json(res, e.status || 503, { error: e.status ? e.message : 'Robinhood Chain RPC did not answer in time. Try again in a moment.' });
  }
}

// Check before you approve: one contract, one verdict. Same per-client bucket as the scan; 10 min cache (code and
// admins change rarely, the usage count moves slowly).
const spenderCache = new Map();
async function apiSpender(req, res, addr) {
  if (!isAddress(addr)) return json(res, 400, { error: 'Not an EVM address. Paste 0x followed by 40 hex characters.' });
  const key = addr.toLowerCase();
  const hit = spenderCache.get(key);
  if (hit && Date.now() - hit.at < 600_000) return json(res, 200, { ...hit.r, cached: true });
  const ip = clientIp(req);
  if (!allow(ip)) return json(res, 429, { error: 'Too many checks in a row. Wait a few seconds and try again.' }, { 'retry-after': '5' });
  try {
    const r = await foreground(() => checkSpender(key));
    if (r.level !== 'unknown') { spenderCache.set(key, { at: Date.now(), r }); if (spenderCache.size > 2000) spenderCache.delete(spenderCache.keys().next().value); }
    return json(res, 200, r);
  } catch (e) { logErr('spender', e); return json(res, 503, { error: 'Robinhood Chain RPC did not answer in time. Try again in a moment.' }); }
}

// Move-out plan: the scan this browser just saw (or a fresh one), plus one simulated transfer per holding for gas.
// Same per-client bucket; 5 min cache. Read-only: nothing is sent, nothing is signed.
const planCache = new Map();
async function apiMoveOut(req, res, addr) {
  if (!isAddress(addr)) return json(res, 400, { error: 'Not an EVM address. Paste 0x followed by 40 hex characters.' });
  const key = addr.toLowerCase();
  const hit = planCache.get(key);
  if (hit && Date.now() - hit.at < 300_000) return json(res, 200, { ...hit.r, cached: true });
  const ip = clientIp(req);
  if (!allow(ip)) return json(res, 429, { error: 'Too many requests in a row. Wait a few seconds and try again.' }, { 'retry-after': '5' });
  try {
    // Only for an address scanned in the last 10 minutes: a plan never starts a scan, so it cannot be used to
    // multiply load on the RPC (a fresh scan already went through the same rate limit).
    const seen = cache.get(key) || lastGood.get(key);
    if (!seen || Date.now() - seen.at > 600_000) return json(res, 409, { error: 'Scan this address first, then open its plan.' });
    const report = seen.r;
    if (report.kind === 'contract') return json(res, 400, { error: 'This is a contract. It has no key of its own to move away from.' });
    const est = await foreground(() => estimateMoves(report));
    const r = buildPlan(report, est);
    // Only a complete plan is cached: a gas price or estimate that missed is retried on the next open.
    if (r.gas.feeUsd != null && r.tokens.every((t) => t.gas != null || !t.notes.some((n) => /did not come back/.test(n)))) { planCache.set(key, { at: Date.now(), r }); if (planCache.size > 2000) planCache.delete(planCache.keys().next().value); }
    return json(res, 200, r);
  } catch (e) { logErr('moveout', e); return json(res, 503, { error: 'Robinhood Chain RPC did not answer in time. Try again in a moment.' }); }
}

const pct = (xs, p) => { if (!xs.length) return null; const s = [...xs].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.ceil(p * s.length) - 1)]; };

const PAGE_SEC = { 'content-security-policy': "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: https://cdn.robinhood.com; font-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'", 'x-frame-options': 'DENY', 'permissions-policy': 'camera=(), microphone=(), geolocation=()' };

async function serveStatic(req, res, path) {
  let dec; try { dec = decodeURIComponent(path); } catch { res.writeHead(400, { 'content-type': 'text/plain' }); return res.end('Bad request'); }
  let p = normalize(dec).replace(/^([/\\])+/, '');
  if (p.includes('..')) { res.writeHead(400); return res.end(); }
  if (!p || p.endsWith('/')) p += 'index.html';
  let file = join(WEB, p);
  let status = 200;
  try { const st = await stat(file); if (st.isDirectory()) file = join(file, 'index.html'); } catch { if (!extname(p)) { file = join(WEB, '404.html'); status = 404; } }
  let entry;
  try { entry = await fileEntry(file, req.url.split('?')[0]); } catch { res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8', 'x-content-type-options': 'nosniff' }); return res.end('Not found'); }
  const versioned = /[?&]v=/.test(req.url) && !entry.html;
  const head = { 'content-type': entry.type, etag: entry.etag, vary: 'accept-encoding', 'x-content-type-options': 'nosniff', 'referrer-policy': 'strict-origin-when-cross-origin', ...(entry.html ? PAGE_SEC : {}),
    // ?v= assets never change under the same URL; everything else is revalidated with its ETag
    'cache-control': status !== 200 ? 'no-store' : versioned ? 'public, max-age=31536000, immutable' : /\.(woff2)$/.test(file) ? 'public, max-age=604800' : 'no-cache' };
  if (status === 200 && req.headers['if-none-match'] === entry.etag) { res.writeHead(304, head); return res.end(); }
  const ae = String(req.headers['accept-encoding'] || '');
  const enc = entry.br && /\bbr\b/.test(ae) ? 'br' : entry.gz && /\bgzip\b/.test(ae) ? 'gzip' : null;
  const body = enc === 'br' ? entry.br : enc === 'gzip' ? entry.gz : entry.raw;
  res.writeHead(status, { ...head, ...(enc ? { 'content-encoding': enc } : {}), 'content-length': body.length });
  res.end(req.method === 'HEAD' ? undefined : body);
}

// static files, read once per change: compressed copies, an ETag, and HTML pages given absolute social and canonical URLs
const files = new Map();
async function fileEntry(file, path) {
  const st = await stat(file);
  const key = file + '|' + (file.endsWith('.html') ? path : '');
  const hit = files.get(key);
  if (hit && hit.mtime === st.mtimeMs) return hit;
  let raw = await readFile(file);
  const type = TYPES[extname(file)] || 'application/octet-stream', html = type.startsWith('text/html');
  if (html) {
    const page = path.endsWith('/') || path.endsWith('.html') ? path.replace(/index\.html$/, '') : path + '/';
    let t = raw.toString('utf8')
      .replace(/(<meta (?:property|name)="(?:og:image|twitter:image)" content=")\//g, `$1${SITE}/`)
      .replace(/<meta property="og:url" content="[^"]*">/, `<meta property="og:url" content="${SITE}${page}">`)
      .replace('<span id="build-line"></span>', BUILD ? `<a id="build-line" href="${REPO}/commit/${BUILD}" rel="noopener">Running ${BUILD.slice(0, 7)}</a>` : '<span id="build-line">Running a local build</span>');
    if (!/rel="canonical"/.test(t) && !file.endsWith('404.html')) t = t.replace('</head>', `<link rel="canonical" href="${SITE}${page}">\n</head>`);
    raw = Buffer.from(t);
  }
  const text = /^(text\/|application\/(json|javascript|manifest)|image\/svg)/.test(type);
  const entry = { mtime: st.mtimeMs, type, html, raw, etag: '"' + createHash('sha1').update(raw).digest('base64url').slice(0, 20) + '"',
    gz: text && raw.length > 1024 ? gzipSync(raw, { level: 9 }) : null,
    br: text && raw.length > 1024 ? brotliCompressSync(raw, { params: { [zlibConstants.BROTLI_PARAM_QUALITY]: 11 } }) : null };
  files.set(key, entry);
  if (files.size > 500) files.delete(files.keys().next().value);
  return entry;
}

// one bad request must never take the whole service down
const server = createServer((req, res) => {
  route(req, res).catch((e) => { logErr('request', e); if (!res.headersSent) { res.writeHead(500, { 'content-type': 'text/plain' }); res.end('Something went wrong'); } else res.destroy(); });
});
async function route(req, res) {
  const url = new URL(req.url, 'http://x');
  const m = url.pathname.match(/^\/api\/v1\/scan\/([^/]+)$/);
  if (m && req.method === 'GET') return apiScan(req, res, m[1], url.searchParams.get('fresh') === '1');
  if (url.pathname === '/api/v1/push/key' && req.method === 'GET') return json(res, 200, { key: vapidKeys().pub });
  if ((url.pathname === '/api/v1/watch' || url.pathname === '/api/v1/notes') && req.method === 'POST') return apiWatch(req, res, url.pathname);
  const sm = url.pathname.match(/^\/api\/v1\/spender\/([^/]+)$/);
  if (sm && req.method === 'GET') return apiSpender(req, res, sm[1]);
  const mo = url.pathname.match(/^\/api\/v1\/moveout\/([^/]+)$/);
  if (mo && req.method === 'GET') return apiMoveOut(req, res, mo[1]);
  const dm = url.pathname.match(/^\/api\/v1\/deep\/([^/]+)$/);
  if (dm && req.method === 'GET') return isAddress(dm[1]) ? json(res, 200, DEEP_ON ? deepStatus(dm[1]) : { status: 'off' }) : json(res, 400, { error: 'Not an EVM address.' });
  const rm = url.pathname.match(/^\/r\/(0x[0-9a-fA-F]{40})\/?$/);
  if (rm && req.method === 'GET') return sharePage(req, res, rm[1]);
  const om = url.pathname.match(/^\/og\/(0x[0-9a-fA-F]{40})\.png$/);
  if (om && req.method === 'GET') return ogImage(req, res, om[1]);
  if (url.pathname === '/api/v1/e' && req.method === 'POST' && !allowEvent(clientIp(req))) { res.writeHead(204); return res.end(); }
  if (url.pathname === '/api/v1/e' && req.method === 'POST') { const b = await readBody(req); let n = ''; try { n = JSON.parse(b).n; } catch {} count(n); res.writeHead(204, { 'access-control-allow-origin': '*' }); return res.end(); }
  if (url.pathname === '/api/v1/stats' && req.method === 'GET') { const s = summary(7); return json(res, 200, s ? { scansToday: s.today.aha_action || 0, resultsToday: s.today.result_shown || 0, since: s.since, total: s.total, funnel: s.funnel } : { off: true }); }
  if (url.pathname === '/api/v1/board' && req.method === 'GET') return board ? json(res, 200, board) : json(res, 503, { error: 'The protocol board is being built. Try again in a minute.' });
  if (url.pathname === '/llms.txt') { res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'public, max-age=3600' }); return res.end(LLMS()); }
  if (url.pathname === '/robots.txt') { res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'public, max-age=3600' }); return res.end(`User-agent: *\nAllow: /\nDisallow: /api/v1/\nSitemap: ${SITE}/sitemap.xml\n`); }
  if (url.pathname === '/sitemap.xml') { res.writeHead(200, { 'content-type': 'application/xml; charset=utf-8', 'cache-control': 'public, max-age=3600' }); return res.end(`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${['/', '/methodology/', '/api/'].map((p) => `<url><loc>${SITE}${p}</loc></url>`).join('')}</urlset>\n`); }
  if (url.pathname === '/health' && !allow(clientIp(req))) return json(res, 429, { error: 'Too many requests.' }, { 'retry-after': '5' });
  if (url.pathname === '/health') return json(res, 200, { ok: true, build: BUILD ? { commit: BUILD, source: `${REPO}/commit/${BUILD}` } : { commit: null, note: 'local build, not deployed' }, watch: process.env.WATCH !== '0' ? watchStats() : null, uptime: Math.round(process.uptime()), cacheSize: cache.size, scans: stats.scans, failures: stats.failures, staleServed: stats.stale, lastOkAt: stats.lastOkAt, p50ms: pct(stats.lastMs, 0.5), p95ms: pct(stats.lastMs, 0.95), upstream, follower: process.env.FOLLOWER === '0' ? 'off' : cachedStoreStats(), deepQueue: DEEP_ON ? deepQueueLength() : 'off', rpcGate: gateState(), recentErrors: errors.slice(-5) });
  if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405); return res.end(); }
  return serveStatic(req, res, url.pathname);
}

// Protocol board: served from the last snapshot on disk, rebuilt from the chain every 6 h (BOARD=0 turns rebuilds off).
const BOARD_FILE = new URL('../data/board.json', import.meta.url);
let board = existsSync(BOARD_FILE) ? JSON.parse(readSync(BOARD_FILE, 'utf8')) : null;
async function rebuildBoard() {
  try {
    const b = await buildBoard();
    if (b.protocols.every((p) => p.control.cls === 'unread')) throw new Error('every protocol unread');
    board = b; mkdirSync(new URL('../data/', import.meta.url), { recursive: true }); writeFileSync(BOARD_FILE, JSON.stringify(b));
  } catch (e) { logErr('board', e); }
}

server.listen(PORT, process.env.HOST || '127.0.0.1', () => {
  if (process.env.BOARD !== '0') { if (!board || Date.now() - Date.parse(board.builtAt) > 6 * 3600e3) rebuildBoard(); setInterval(rebuildBoard, 6 * 3600e3).unref(); }
  // Every approval on the chain from now on goes into our own index (FOLLOWER=0 turns it off, e.g. in tests).
  if (process.env.FOLLOWER !== '0') startFollower({ log: (m) => m.includes('error') && logErr('follower', m) });
  // Watched wallets: one pass every WATCH_MS (WATCH=0 turns it off, e.g. in tests); a pass never overlaps the next.
  if (process.env.WATCH !== '0') { openWatch(); vapidKeys(); let busy = false; setInterval(() => { if (busy) return; busy = true; watchPass(scanForWatch, { log: logErr }).catch((e) => logErr('watch', e)).finally(() => { busy = false; }); }, WATCH_MS).unref(); }
  if (DEEP_ON) startDeepWorkers({ log: (m) => logErr('deep', m.replace(/0x[0-9a-f]{6,}…?/gi, '0x…')) });
  console.log(`listening on http://localhost:${PORT}`);
  // Open every upstream connection before the first visitor and keep them warm (one cheap call each, every 20 s).
  const timed = (name, p) => { const t = performance.now(); return p.then(() => { upstream[name] = { ok: true, ms: Math.round(performance.now() - t), at: new Date().toISOString() }; }, (e) => { upstream[name] = { ok: false, at: new Date().toISOString() }; logErr(`warmup ${name}`, e); }); };
  const warm = () => Promise.allSettled([
    timed('rpc', rpc(RPC, 'eth_chainId', [], { retries: 0, timeout: 5000 })),
    timed('sourcify', fetch('https://sourcify.dev/server/health', { signal: AbortSignal.timeout(5000) }).then((r) => r.arrayBuffer())),
    timed('geckoterminal', fetch('https://api.geckoterminal.com/api/v2/networks?page=1', { signal: AbortSignal.timeout(5000) }).then((r) => r.arrayBuffer())),
  ]);
  warm(); setInterval(warm, 20_000).unref();
});
