// break-ui + interrupt-ui + reduced motion: worst real data, broken input, interrupted scans, spam, resize mid-scan.
// Each case records page errors and horizontal overflow. usage: node scripts/stress-ui.mjs
import { chromium } from 'playwright-core';
import { mkdirSync } from 'node:fs';
const BASE = process.env.BASE || 'http://localhost:5490';
const out = 'screenshots/stress'; mkdirSync(out, { recursive: true });
const b = await chromium.launch({ channel: 'chrome' });
const results = [];
async function kase(name, { w = 375, h = 812, mobile = true, reduced = false } = {}, fn) {
  const ctx = await b.newContext({ bypassCSP: true, viewport: { width: w, height: h }, isMobile: mobile, hasTouch: mobile, reducedMotion: reduced ? 'reduce' : 'no-preference' });
  const p = await ctx.newPage();
  const errs = []; p.on('pageerror', (e) => errs.push(e.message)); p.on('console', (m) => m.type() === 'error' && !/status of (429|503)/.test(m.text()) && errs.push(m.text()));
  await p.goto(BASE + '/', { waitUntil: 'load' });
  let note = '';
  try { note = (await fn(p)) || ''; } catch (e) { note = 'THREW: ' + e.message.split('\n')[0]; }
  const over = await p.evaluate(() => ({ h: document.documentElement.scrollWidth > innerWidth, wide: [...document.querySelectorAll('body *')].filter((el) => { const r = el.getBoundingClientRect(); return r.right > innerWidth + 1 && getComputedStyle(el).position !== 'fixed' && r.width > 0; }).slice(0, 3).map((el) => el.tagName + '.' + el.className) }));
  await p.screenshot({ path: `${out}/${name}.png`, fullPage: false });
  results.push({ name, errors: errs, hscroll: over.h, overflowing: over.wide, note });
  await ctx.close();
}
const scanAndWait = async (p, a) => { await p.fill('#addr', a); await p.click('#go'); await p.waitForSelector('#result:not([hidden])', { timeout: 45000 }); await p.waitForTimeout(800); await p.evaluate(() => document.getElementById('result').scrollIntoView()); await p.waitForTimeout(300); };

await kase('worst-82-tokens', {}, async (p) => { await scanAndWait(p, '0x000000000000000000000000000000000000dEaD'); return await p.evaluate(() => `holdings rows ${document.querySelectorAll('.hold li').length}, auth rows ${document.querySelectorAll('.auth li').length}`); });
await kase('contract-usdg', {}, async (p) => { await scanAndWait(p, '0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168'); return await p.textContent('#verdict'); });
await kase('empty-address', {}, async (p) => { await scanAndWait(p, '0x9d2e7a6c3b1f0e4d5c6b7a8f9e0d1c2b3a4f5e6d'); return await p.textContent('#verdict'); });
await kase('bad-input', {}, async (p) => { await p.fill('#addr', 'hello 0x12'); await p.click('#go'); await p.waitForTimeout(300); return `${await p.textContent('#status')} | invalid=${await p.getAttribute('#addr', 'aria-invalid')}`; });
await kase('very-long-input', {}, async (p) => { await p.fill('#addr', '0x' + 'f'.repeat(400)); await p.click('#go'); await p.waitForTimeout(300); return await p.textContent('#status'); });
await kase('interrupt-two-scans', {}, async (p) => {
  await p.fill('#addr', '0x000000000000000000000000000000000000dEaD'); await p.click('#go');
  await p.waitForTimeout(150);
  await p.click('[data-example]');
  await p.waitForSelector('#result:not([hidden])', { timeout: 45000 }); await p.waitForTimeout(2500);
  return `shown: ${await p.evaluate(() => document.querySelector('.addr bdi')?.textContent)} (expected 0x2848…0d74)`;
});
await kase('lens-spam', { w: 1440, h: 900, mobile: false }, async (p) => {
  await scanAndWait(p, '0x284828d331f387e1a6ed6e6d01f8c4b0c4e20d74');
  for (let i = 0; i < 14; i++) { await p.click(i % 2 ? '[data-lens="today"]' : '[data-lens="break"]'); await p.waitForTimeout(30); }
  return await p.evaluate(() => [...document.querySelectorAll('[data-lens]')].map((x) => x.dataset.lens + '=' + x.getAttribute('aria-pressed')).join(' '));
});
await kase('resize-mid-scan', { w: 1440, h: 900, mobile: false }, async (p) => {
  await p.click('[data-example]'); await p.waitForTimeout(200);
  await p.setViewportSize({ width: 390, height: 844 }); await p.waitForTimeout(300); await p.setViewportSize({ width: 1024, height: 700 });
  await p.waitForSelector('#result:not([hidden])', { timeout: 45000 }); return 'ok';
});
await kase('reduced-motion-hero', { w: 1440, h: 900, mobile: false, reduced: true }, async (p) => { await p.waitForTimeout(300); return await p.evaluate(() => getComputedStyle(document.querySelector('h1')).animationName); });
await kase('reduced-motion-result', { reduced: true }, async (p) => { await scanAndWait(p, '0x284828d331f387e1a6ed6e6d01f8c4b0c4e20d74'); return 'ok'; });
await kase('keyboard-only', { w: 1440, h: 900, mobile: false }, async (p) => {
  await p.keyboard.press('Tab'); const first = await p.evaluate(() => document.activeElement.textContent.trim());
  await p.keyboard.press('Enter'); await p.waitForTimeout(100);
  const focused = await p.evaluate(() => document.activeElement.id);
  await p.keyboard.type('0x284828d331f387e1a6ed6e6d01f8c4b0c4e20d74'); await p.keyboard.press('Enter');
  await p.waitForSelector('#result:not([hidden])', { timeout: 45000 });
  return `first tab: "${first}", after skip link focus: #${focused}`;
});
await kase('return-visit', { w: 1440, h: 900, mobile: false }, async (p) => {
  await scanAndWait(p, '0x284828d331f387e1a6ed6e6d01f8c4b0c4e20d74');
  await p.evaluate(() => { const s = JSON.parse(localStorage.getItem('qbitmap.v1')); s.lastVisit = Date.now() - 18 * 3600e3; s.history[0].at = Date.now() - 18 * 3600e3; /* 18 hours ago this wallet had not yet approved the unverified spender: same snapshot minus that approval */ s.history[0].auth = s.history[0].auth.filter((x) => !x.startsWith('0x42170295f1173c9e5874ea9d00c6d137e1a4f53d')); s.history[0].grade = 'B'; s.history[0].movableUsd = 18.7; s.trail = { [s.history[0].a]: [{ g: 'A', m: 0, at: Date.now() - 5 * 86400e3 }, { g: 'B', m: 18.7, at: Date.now() - 18 * 3600e3 }] }; s.checks = [{ a: '0x42170295f1173c9e5874ea9d00c6d137e1a4f53d', level: 'stop', impl: null, name: null, at: Date.now() - 18 * 3600e3 }, { a: '0x000000000022d473030f116ddee9f6b43ac78ba3', level: 'hold', impl: null, name: 'Permit2', at: Date.now() - 18 * 3600e3 }]; localStorage.setItem('qbitmap.v1', JSON.stringify(s)); });
  await p.goto(BASE + '/', { waitUntil: 'load' });
  await p.waitForFunction(() => document.querySelector('#back:not([hidden]) [data-open]'), null, { timeout: 45000 });
  await p.evaluate(() => scrollTo(0, 0)); await p.waitForTimeout(1500); // what a returning visitor sees first
  return await p.textContent('#back');
});
await b.close();
for (const r of results) console.log(`${r.errors.length || r.hscroll ? '✖' : '✔'} ${r.name}: ${r.note} ${r.errors.length ? 'ERR ' + r.errors.join(' | ') : ''} ${r.hscroll ? 'HSCROLL ' + r.overflowing.join(',') : ''}`);
