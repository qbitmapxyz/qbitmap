import { chromium } from 'playwright-core';
const b = await chromium.launch({ channel: 'chrome' });
for (const [n, w, h, m] of [['d', 1440, 900, false], ['m', 390, 844, true]]) {
  const p = await (await b.newContext({ bypassCSP: true, viewport: { width: w, height: h }, isMobile: m, hasTouch: m })).newPage();
  const errs = []; p.on('pageerror', (e) => errs.push(e.message)); p.on('console', (c) => c.type() === 'error' && errs.push(c.text()));
  await p.goto('http://localhost:5490/', { waitUntil: 'networkidle' });
  await p.locator('#check').scrollIntoViewIfNeeded();
  await p.click('[data-check="0x42170295f1173c9e5874ea9d00c6d137e1a4f53d"]');
  await p.waitForSelector('#check-out:not([hidden]):not([data-loading])', { timeout: 20000 });
  await p.waitForTimeout(400);
  await p.locator('#check').screenshot({ path: `screenshots/ui/${n}-check.png` });
  const hs = await p.evaluate(() => document.documentElement.scrollWidth > innerWidth);
  console.log(n, 'errors', errs, 'hscroll', hs);
}
await b.close();
