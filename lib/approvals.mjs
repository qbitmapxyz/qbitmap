// Approval events from the official RPC, in two layers that need no third-party key:
//  1. recentApprovals(owner): the owner's own Approval / Permit2 events in the newest blocks (fresh phishing approvals land here).
//  2. A follower that records every approval on the chain from the moment it starts, as unique (owner, token, spender, kind)
//     rows in SQLite, so coverage grows every day the service runs. It is also what alerts will read.
// Events only say "this pair was approved once"; the scan always re-checks today's allowance() before showing anything.
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { RPC, RH, TOPIC } from './chain.mjs';
import STOCKS from './stocks.json' with { type: 'json' };
// "N wallets approved it" counts approvals of tokens people actually hold here (WETH, USDG, the listed stocks), so a made-up
// token that emits fake Approval events cannot vouch for a spender
const KNOWN_TOKENS = [RH.WETH, RH.USDG, ...STOCKS.map((t) => t.address)].map((a) => a.toLowerCase());
import { rpc, hexToNum } from './rpc.mjs';

export const WINDOW = 30_000;          // official RPC: max blocks per eth_getLogs
const TOPICS0 = [TOPIC.APPROVAL, TOPIC.P2_APPROVAL, TOPIC.P2_PERMIT];
const P2 = RH.PERMIT2.toLowerCase();
const pad = (a) => '0x' + a.toLowerCase().replace('0x', '').padStart(64, '0');
const addr = (topic) => '0x' + topic.slice(26).toLowerCase();
const hex = (n) => '0x' + n.toString(16);

/** One raw log → { owner, token, spender, kind: 0 ERC-20 | 1 Permit2, block } or null (ERC-721 approvals have 4 topics on a non-Permit2 address). */
export function parseApprovalLog(l) {
  const t0 = l.topics?.[0];
  const block = typeof l.blockNumber === 'string' ? hexToNum(l.blockNumber) : Number(l.blockNumber);
  if (t0 === TOPIC.APPROVAL && l.topics.length === 3) return { owner: addr(l.topics[1]), token: l.address.toLowerCase(), spender: addr(l.topics[2]), kind: 0, block };
  if ((t0 === TOPIC.P2_APPROVAL || t0 === TOPIC.P2_PERMIT) && l.address.toLowerCase() === P2 && l.topics.length === 4) return { owner: addr(l.topics[1]), token: addr(l.topics[2]), spender: addr(l.topics[3]), kind: 1, block };
  return null;
}

/** The owner's approvals in the newest `windows` × 30,000 blocks (≈ 53 min each), newest first, one request at a time
 * (parallel getLogs trips the RPC's rate limit). Stops at the deadline and says how far it got. */
export async function recentApprovals(owner, { windows = 4, deadlineMs = 1500, head } = {}) {
  const t0 = Date.now();
  const top = head ?? hexToNum(await rpc(RPC, 'eth_blockNumber', [], { retries: 1, timeout: 3000 }));
  const out = []; let scanned = 0;
  for (let i = 0; i < windows; i++) {
    if (Date.now() - t0 > deadlineMs) break;
    const to = top - i * WINDOW, from = Math.max(0, to - WINDOW + 1);
    try {
      const logs = await rpc(RPC, 'eth_getLogs', [{ fromBlock: hex(from), toBlock: hex(to), topics: [TOPICS0, pad(owner)] }], { retries: 1, timeout: Math.max(800, deadlineMs - (Date.now() - t0)) });
      for (const l of logs) { const p = parseApprovalLog(l); if (p) out.push(p); }
      scanned++;
    } catch { break; }
  }
  return { pairs: out, fromBlock: top - scanned * WINDOW + 1, toBlock: top, windows: scanned };
}

// ---------- follower store ----------
let db = null;
export function openStore(file = process.env.APPROVALS_DB || fileURLToPath(new URL('../data/approvals.db', import.meta.url))) {
  if (db) return db;
  mkdirSync(dirname(file), { recursive: true });
  db = new DatabaseSync(file);
  db.exec(`PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL;
    CREATE TABLE IF NOT EXISTS approvals (owner BLOB NOT NULL, token BLOB NOT NULL, spender BLOB NOT NULL, kind INTEGER NOT NULL, last_block INTEGER NOT NULL,
      PRIMARY KEY (owner, token, spender, kind)) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS approvals_spender ON approvals (spender);
    CREATE TEMP TABLE IF NOT EXISTS known_tokens (t BLOB PRIMARY KEY) WITHOUT ROWID;`);
  { const ins = db.prepare('INSERT OR IGNORE INTO known_tokens (t) VALUES (?)'); for (const a of KNOWN_TOKENS) ins.run(Buffer.from(a.slice(2), 'hex')); }
  return db;
}

/** How many wallets signed an approval (or Permit2 grant) to this spender since the follower started, and its rank
 * among all spenders in the index. → { wallets, rank, spenders, since } or null when the store is closed. */
let rankCache = null;
export function spenderUsage(spender) {
  if (!db) return null;
  const d = openStore();
  const s = b20(spender.toLowerCase());
  const K = 'token IN (SELECT t FROM known_tokens)';
  const wallets = d.prepare(`SELECT COUNT(DISTINCT owner) n FROM approvals WHERE spender = ? AND ${K}`).get(s).n;
  const now = Date.now();
  if (!rankCache || now - rankCache.at > 600_000) rankCache = { at: now, total: d.prepare(`SELECT COUNT(DISTINCT spender) n FROM approvals WHERE ${K}`).get().n, counts: d.prepare(`SELECT COUNT(DISTINCT owner) c FROM approvals WHERE ${K} GROUP BY spender`).all().map((x) => x.c).sort((a, b) => b - a) };
  const total = rankCache.total;
  const rank = wallets ? rankCache.counts.filter((c) => c > wallets).length + 1 : null; // ranks from a 10-minute snapshot: no full-table scan per request
  return { wallets, rank, spenders: total, since: meta.get('first_at') };
}
const b20 = (a) => Buffer.from(a.slice(2), 'hex');
const fromB = (b) => '0x' + Buffer.from(b).toString('hex');
export const meta = {
  get: (k) => openStore().prepare('SELECT v FROM meta WHERE k = ?').get(k)?.v ?? null,
  set: (k, v) => openStore().prepare('INSERT INTO meta (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v').run(k, String(v)),
};

export function storeApprovals(rows) {
  const d = openStore();
  const st = d.prepare('INSERT INTO approvals (owner, token, spender, kind, last_block) VALUES (?, ?, ?, ?, ?) ON CONFLICT DO UPDATE SET last_block = MAX(last_block, excluded.last_block)');
  d.exec('BEGIN');
  try { for (const r of rows) st.run(b20(r.owner), b20(r.token), b20(r.spender), r.kind, r.block); d.exec('COMMIT'); }
  catch (e) { d.exec('ROLLBACK'); throw e; }
}

/** → { pairs: [{ token, spender, kind, block }], since: firstBlock | null } for one owner from the follower's store. */
export function storedApprovals(owner) {
  if (!db) return { pairs: [], since: null }; // only the server (follower / deep workers) opens the store
  const d = openStore();
  const rows = d.prepare('SELECT token, spender, kind, last_block FROM approvals WHERE owner = ?').all(b20(owner.toLowerCase()));
  const since = meta.get('first_block');
  return { pairs: rows.map((r) => ({ owner: owner.toLowerCase(), token: fromB(r.token), spender: fromB(r.spender), kind: r.kind, block: r.last_block })), since: since ? Number(since) : null, sinceAt: meta.get('first_at') };
}

export const storeOpen = () => !!db;
export function storeStats() {
  if (!db) return null;
  return { rows: openStore().prepare('SELECT COUNT(*) n FROM approvals').get().n, firstBlock: Number(meta.get('first_block')) || null, firstAt: meta.get('first_at'), lastBlock: Number(meta.get('last_block')) || null, lastAt: meta.get('last_at') };
}

/** Follow the chain head: every `everyMs`, fetch all approval events since the last block stored (≤ 30,000 blocks a call,
 * halving the range if the RPC refuses a big answer). One request at a time; backs off on errors. */
export function startFollower({ everyMs = 15_000, log = () => {} } = {}) {
  openStore();
  let stopped = false, backoff = everyMs;
  const step = async (from, to) => {
    try {
      return await rpc(RPC, 'eth_getLogs', [{ fromBlock: hex(from), toBlock: hex(to), topics: [TOPICS0] }], { retries: 1, timeout: 15000, background: true });
    } catch (e) {
      if (to - from > 200 && /10000|too many|limit|exceed|size/i.test(e.message)) { const m = (from + to) >> 1; return [...(await step(from, m)), ...(await step(m + 1, to))]; }
      throw e;
    }
  };
  const tick = async () => {
    if (stopped) return;
    try {
      const head = hexToNum(await rpc(RPC, 'eth_blockNumber', [], { retries: 1, timeout: 5000, background: true }));
      let last = Number(meta.get('last_block'));
      if (!last) { last = head - 1; meta.set('first_block', head); meta.set('first_at', new Date().toISOString()); }
      if (head > last) {
        const to = Math.min(head, last + WINDOW);
        const logs = await step(last + 1, to);
        const rows = logs.map(parseApprovalLog).filter(Boolean);
        if (rows.length) storeApprovals(rows);
        meta.set('last_block', to); meta.set('last_at', new Date().toISOString());
        log(`follower ${last + 1}..${to} +${rows.length}`);
      }
      backoff = everyMs;
    } catch (e) { backoff = Math.min(backoff * 2, 300_000); log(`follower error: ${e.message}`); }
    if (!stopped) setTimeout(tick, backoff).unref();
  };
  tick();
  return () => { stopped = true; };
}
