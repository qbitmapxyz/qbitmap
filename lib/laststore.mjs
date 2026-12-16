// The last good result per key (wallet or contract address), kept 24 h so the site can answer "data from N minutes ago"
// while the chain RPC is down, and still can after a restart. Holds addresses and their public on-chain results, never who asked.
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

export class LastStore extends Map {
  constructor(file, maxAgeMs) {
    super();
    this.maxAgeMs = maxAgeMs;
    try {
      if (file !== ':memory:') mkdirSync(dirname(file), { recursive: true });
      this.db = new DatabaseSync(file);
      this.db.exec('CREATE TABLE IF NOT EXISTS last (k TEXT PRIMARY KEY, at INTEGER NOT NULL, r TEXT NOT NULL)');
      this.put = this.db.prepare('INSERT INTO last (k, at, r) VALUES (?, ?, ?) ON CONFLICT(k) DO UPDATE SET at = excluded.at, r = excluded.r');
      this.read = this.db.prepare('SELECT at, r FROM last WHERE k = ?');
      this.prune();
    } catch { this.db = null; } // no disk: memory only, as before
  }
  prune() {
    try { this.db?.prepare('DELETE FROM last WHERE at < ?').run(Date.now() - this.maxAgeMs); this.db?.prepare('DELETE FROM last WHERE k NOT IN (SELECT k FROM last ORDER BY at DESC LIMIT 20000)').run(); } catch {}
    while (this.size > 5000) this.delete(this.keys().next().value);
  }
  set(k, v) {
    super.set(k, v);
    try { this.put?.run(k, v.at, JSON.stringify(v.r)); } catch {}
    return this;
  }
  get(k) {
    const hit = super.get(k);
    if (hit || !this.read) return hit;
    try {
      const row = this.read.get(k);
      if (!row || Date.now() - row.at > this.maxAgeMs) return undefined;
      const v = { at: row.at, r: JSON.parse(row.r) };
      super.set(k, v);
      return v;
    } catch { return undefined; }
  }
}
