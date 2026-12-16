// Real Web Push round trip: a headed Chrome subscribes through the page, the server's VAPID-signed push goes to Google's
// push service, the service worker fetches the note and shows it. Uses a throwaway Chrome profile; unwatches at the end.
import { chromium } from 'playwright-core';
import { mkdtempSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
await import('../lib/http.mjs'); // the same HTTP agent the server uses, so a header it refuses fails here too
const { openWatch, sendPush } = await import('../lib/watch.mjs');
const EX = '0x284828d331f387e1a6ed6e6d01f8c4b0c4e20d74';
const ctx = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), 'kf-push-')), { channel: 'chrome', headless: false, viewport: { width: 1200, height: 800 }, permissions: ['notifications'] });
const p = ctx.pages()[0] || await ctx.newPage();
await p.goto(`http://localhost:5490/?a=${EX}`, { waitUntil: 'networkidle' });
await p.waitForSelector('[data-watch]', { timeout: 30000 });
const watchRes = [];
p.on('response', async (r) => { if (r.url().includes('/api/v1/watch')) watchRes.push(r.status() + ' ' + (await r.text().catch(() => '')).slice(0, 160)); });
await p.click('[data-watch]');
await p.waitForFunction(() => !document.querySelector('[data-watch]').hasAttribute('aria-busy'), null, { timeout: 30000 });
const ep = await p.evaluate(async () => (await (await navigator.serviceWorker.getRegistration('/')).pushManager.getSubscription()).endpoint);
openWatch().prepare('INSERT INTO notes (endpoint, address, title, body, at) VALUES (?, ?, ?, ?, ?)').run(ep, EX, 'Test: new approval on 0x2848…0d74', 'Unlimited USDG to Unverified contract 0x4217…f53d (round-trip test).', Date.now());
const status = await sendPush(ep);
const shown = await p.evaluate(async () => {
  const reg = await navigator.serviceWorker.getRegistration('/');
  for (let i = 0; i < 40; i++) { const n = await reg.getNotifications(); if (n.length) return n.map((x) => ({ title: x.title, body: x.body, url: x.data?.url })); await new Promise((r) => setTimeout(r, 500)); }
  return [];
});
const fetched = openWatch().prepare('SELECT title, sent FROM notes WHERE endpoint = ?').all(ep); // sent = 1: the service worker received the push and fetched the note
await p.click('[data-watch]'); // stop watching: removes this browser from the server
await p.waitForFunction(() => !document.querySelector('[data-watch]').hasAttribute('aria-busy'), null, { timeout: 20000 });
console.log(JSON.stringify({ watchRes, pushStatus: status, fetched, shown, left: openWatch().prepare('SELECT COUNT(*) n FROM watches WHERE endpoint = ?').get(ep).n }, null, 1));
await ctx.close();
