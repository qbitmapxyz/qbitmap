// Full approval history for one owner without any third-party key: walk the whole chain backwards over the official RPC,
// 30,000 blocks per eth_getLogs filtered on the owner (topic 1), newest first, and keep every approval found in the same
// SQLite store the follower writes. About 4,600 calls per address, run in the background by a small polite queue;
// progress is saved per window, so a restart resumes where it stopped. When it reaches block 0 the owner is "complete":
// from then on, the follower keeps that owner's list current.
import { RPC, TOPIC } from './chain.mjs';
import { rpc, hexToNum } from './rpc.mjs';
import { openStore, storeApprovals, parseApprovalLog, WINDOW } from './approvals.mjs';

const TOPICS0 = [TOPIC.APPROVAL, TOPIC.P2_APPROVAL, TOPIC.P2_PERMIT];
const pad = (a) => '0x' + a.toLowerCase().replace('0x', '').padStart(64, '0');
const hex = (n) => '0x' + n.toString(16);
const b20 = (a) => Buffer.from(a.slice(2), 'hex');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let ready = false;
function init() {
  if (ready) return;
  openStore().exec(`CREATE TABLE IF NOT EXISTS deep (owner BLOB PRIMARY KEY, top INTEGER NOT NULL, next INTEGER NOT NULL,
    status TEXT NOT NULL, events INTEGER NOT NULL DEFAULT 0, queued_at TEXT, done_at TEXT) WITHOUT ROWID`);
  ready = true;
}

/** → { status: 'none'|'queued'|'running'|'done', progress 0..1, position?, events, top } */
export function deepStatus(owner) {
  init();
  const r = openStore().prepare('SELECT top, next, status, events, done_at FROM deep WHERE owner = ?').get(b20(owner.toLowerCase()));
  if (!r) return { status: 'none', progress: 0 };
  const progress = r.status === 'done' ? 1 : r.top > 0 ? Math.min(1, (r.top - r.next) / r.top) : 0;
  const out = { status: r.status, progress: Math.round(progress * 1000) / 1000, events: r.events, top: r.top, doneAt: r.done_at };
  if (r.status === 'queued') out.position = queue.indexOf(owner.toLowerCase()) + 1 || null;
  return out;
}

const queue = [];
const MAX_QUEUE = Number(process.env.DEEP_MAX_QUEUE || 200);
/** Put an owner in line (no-op if already queued, running or done). → status */
export async function enqueueDeep(owner) {
  init();
  const o = owner.toLowerCase();
  const s = deepStatus(o);
  if (s.status !== 'none') return s;
  if (queue.length >= MAX_QUEUE) return { status: 'busy', progress: 0 };
  const head = hexToNum(await rpc(RPC, 'eth_blockNumber', [], { retries: 1, timeout: 5000 }));
  openStore().prepare('INSERT OR IGNORE INTO deep (owner, top, next, status, events, queued_at) VALUES (?, ?, ?, ?, 0, ?)').run(b20(o), head, head, 'queued', new Date().toISOString());
  queue.push(o);
  return deepStatus(o);
}

async function runOne(o, { pauseMs, log }) {
  const d = openStore();
  const row = d.prepare('SELECT top, next, events FROM deep WHERE owner = ?').get(b20(o));
  if (!row) return;
  d.prepare("UPDATE deep SET status = 'running' WHERE owner = ?").run(b20(o));
  let next = row.next, events = row.events, fails = 0;
  const save = d.prepare('UPDATE deep SET next = ?, events = ? WHERE owner = ?');
  while (next > 0) {
    const from = Math.max(0, next - WINDOW + 1);
    try {
      const logs = await rpc(RPC, 'eth_getLogs', [{ fromBlock: hex(from), toBlock: hex(next), topics: [TOPICS0, pad(o)] }], { retries: 2, timeout: 15000, background: true });
      const rows = logs.map(parseApprovalLog).filter(Boolean);
      if (rows.length) storeApprovals(rows);
      events += rows.length; next = from - 1; fails = 0;
      save.run(Math.max(next, 0), events, b20(o));
      await sleep(pauseMs);
    } catch (e) {
      fails++; log(`deep ${o.slice(0, 8)}… window ${from}: ${e.message}`);
      if (fails > 8) { d.prepare("UPDATE deep SET status = 'queued' WHERE owner = ?").run(b20(o)); queue.push(o); return; } // retry later
      await sleep(Math.min(60_000, 1000 * 2 ** fails));
    }
  }
  d.prepare("UPDATE deep SET status = 'done', next = 0, events = ?, done_at = ? WHERE owner = ?").run(events, new Date().toISOString(), b20(o));
}

/** Start `workers` background loops. Unfinished jobs from a previous run go back in line first. */
export function startDeepWorkers({ workers = Number(process.env.DEEP_WORKERS || 1), pauseMs = 60, log = () => {} } = {}) {
  init();
  for (const r of openStore().prepare("SELECT owner FROM deep WHERE status IN ('queued','running') ORDER BY queued_at").all()) {
    const o = '0x' + Buffer.from(r.owner).toString('hex');
    if (!queue.includes(o)) queue.push(o);
  }
  let stopped = false;
  const loop = async () => {
    while (!stopped) {
      const o = queue.shift();
      if (!o) { await sleep(1000); continue; }
      try { await runOne(o, { pauseMs, log }); } catch (e) { log(`deep worker: ${e.message}`); }
    }
  };
  for (let i = 0; i < workers; i++) loop();
  return () => { stopped = true; };
}

export const deepQueueLength = () => queue.length;
