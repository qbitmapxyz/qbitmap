// Screenshots of the local site: hero (desktop + mobile), after "try example", and console errors.
import { chromium } from 'playwright-core';
const BASE = process.env.BASE || 'http://localhost:5490';
const out = process.argv[2] || 'screenshots/proto';
const { mkdirSync } = await import('node:fs'); mkdirSync(out, { recursive: true });
const b = await chromium.launch({ channel: 'chrome' });
for (const [tag, w, h, mobile] of [['d', 1440, 900, false], ['m', 390, 844, true]]) {
  const p = await b.newPage({ viewport: { width: w, height: h }, isMobile: mobile, hasTouch: mobile });
  const errs = []; p.on('pageerror', (e) => errs.push(e.message)); p.on('console', (m) => m.type() === 'error' && errs.push(m.text()));
  await p.goto(BASE + '/', { waitUntil: 'networkidle' });
  await p.waitForTimeout(1600);
  await p.screenshot({ path: `${out}/${tag}-hero.png` });
  await p.click('[data-example]');
  await p.waitForSelector('#result:not([hidden])', { timeout: 20000 });
  await p.waitForTimeout(1800);
  await p.screenshot({ path: `${out}/${tag}-scanned.png` });
  await p.evaluate(() => document.getElementById('result').scrollIntoView());
  await p.waitForTimeout(400);
  await p.screenshot({ path: `${out}/${tag}-result.png` });
  const hscroll = await p.evaluate(() => document.documentElement.scrollWidth > innerWidth);
  console.log(tag, 'errors:', errs.length ? errs : 0, 'hscroll:', hscroll);
  await p.close();
}
await b.close();
