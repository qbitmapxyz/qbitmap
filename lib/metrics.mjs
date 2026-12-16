// Privacy-respecting product metrics: one counter per event name per UTC day. No IP, no address, no user id, no cookie.
// "return_visit" is decided in the visitor's own browser (localStorage) and arrives as just another counter.
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname } from 'node:path';

export const EVENTS = ['visit', 'aha_action', 'result_shown', 'share_click', 'return_visit', 'alert_subscribe', 'paid', 'board_open', 'method_open', 'lens_break', 'example_click', 'check_spender', 'remind_ics', 'revoke_click', 'revoke_done', 'revoke_fail', 'push_on', 'push_denied'];
let db = null;

export function openMetrics(path = process.env.METRICS_DB || fileURLToPath(new URL('../data/metrics.db', import.meta.url))) {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  db = new DatabaseSync(path);
  db.exec('CREATE TABLE IF NOT EXISTS counts (day TEXT NOT NULL, name TEXT NOT NULL, n INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (day, name)) WITHOUT ROWID');
  return db;
}

const today = () => new Date().toISOString().slice(0, 10);
export function count(name) {
  if (!db || !EVENTS.includes(name)) return false;
  db.prepare('INSERT INTO counts (day, name, n) VALUES (?, ?, 1) ON CONFLICT (day, name) DO UPDATE SET n = n + 1').run(today(), name);
  return true;
}

/** Funnel for the last `days` days plus today's numbers: what the weekly report and the public "scans today" line read. */
export function summary(days = 7) {
  if (!db) return null;
  const since = new Date(Date.now() - (days - 1) * 86400e3).toISOString().slice(0, 10);
  const rows = db.prepare('SELECT day, name, n FROM counts WHERE day >= ? ORDER BY day').all(since);
  const total = Object.fromEntries(EVENTS.map((e) => [e, 0]));
  const byDay = {};
  for (const r of rows) { total[r.name] += r.n; (byDay[r.day] ||= {})[r.name] = r.n; }
  const rate = (a, b) => (total[b] ? Math.round((total[a] / total[b]) * 1000) / 10 : null);
  return { days, since, total, today: byDay[today()] || {}, byDay, funnel: { scanPerVisitPct: rate('aha_action', 'visit'), sharePerResultPct: rate('share_click', 'result_shown'), returnPerVisitPct: rate('return_visit', 'visit') } };
}
