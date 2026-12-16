// Daily backup of /var/lib/qbitmap: a consistent snapshot of each SQLite file (VACUUM INTO, safe while the
// service writes in WAL mode) plus the JSON files. Keeps 7 days. No extra packages: Node's built-in sqlite.
// Run: node /opt/qbitmap/deploy/backup.mjs [dataDir] [backupRoot]
import { DatabaseSync } from 'node:sqlite';
import { readdirSync, mkdirSync, copyFileSync, rmSync, statSync, existsSync, chmodSync } from 'node:fs';
import { join } from 'node:path';

const DATA = process.argv[2] || '/var/lib/qbitmap';
const ROOT = process.argv[3] || '/opt/backups/qbitmap';
const day = new Date().toISOString().slice(0, 10).replaceAll('-', '');
const out = join(ROOT, day);
mkdirSync(out, { recursive: true, mode: 0o700 });

let ok = 0;
for (const f of readdirSync(DATA)) {
  const src = join(DATA, f), dst = join(out, f);
  if (f.endsWith('.db')) {
    if (existsSync(dst)) rmSync(dst);
    const db = new DatabaseSync(src);
    try { db.exec(`VACUUM INTO '${dst.replaceAll("'", "''")}'`); ok++; } finally { db.close(); }
  } else if (f.endsWith('.json')) { copyFileSync(src, dst); ok++; }
}
for (const f of readdirSync(out)) if (f === 'vapid.json') chmodSync(join(out, f), 0o600);

const cutoff = Date.now() - 7 * 86400_000;
for (const d of readdirSync(ROOT)) {
  const p = join(ROOT, d);
  if (/^\d{8}$/.test(d) && statSync(p).mtimeMs < cutoff) rmSync(p, { recursive: true, force: true });
}
console.log(`backup ${out}: ${ok} files`);
