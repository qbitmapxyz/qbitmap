// Two watch passes over a real wallet: the first sets the baseline, the second must find nothing (no false alarm),
// and the stored snapshot must hold a code/implementation/owner reading for each contract spender.
process.env.WATCH_DB = ':memory:';
const { openWatch, setWatch, watchPass } = await import('../lib/watch.mjs');
const { scan } = await import('../lib/scan.mjs');
const EX = '0x284828d331f387e1a6ed6e6d01f8c4b0c4e20d74';
setWatch('https://fcm.googleapis.com/fcm/send/pass-check', EX, true);
const t0 = Date.now();
const q1 = await watchPass(scan, { log: (w, e) => console.error(w, e.message) });
const snap = JSON.parse(openWatch().prepare('SELECT snap FROM state WHERE address = ?').get(EX).snap);
const q2 = await watchPass(scan, { log: (w, e) => console.error(w, e.message) });
console.log(JSON.stringify({ firstPassNotes: q1, secondPassNotes: q2, seconds: Math.round((Date.now() - t0) / 1000), grade: snap.grade, approvals: Object.keys(snap.auth).length, control: snap.control }, null, 1));
process.exit(0);
