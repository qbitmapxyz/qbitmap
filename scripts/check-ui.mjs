// UI gate (rule 10): screenshots desktop + mobile (hero, after "Try a real wallet", full page), console/page errors,
// horizontal scroll at 375 px, axe-core (WCAG 2.2 AA), CLS. usage: node scripts/check-ui.mjs [outDir]
import { chromium } from 'playwright-core';
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
const BASE = process.env.BASE || 'http://localhost:5490';
const out = process.argv[2] || 'screenshots/ui';
mkdirSync(out, { recursive: true });
const axeSrc = readFileSync(new URL('../node_modules/axe-core/axe.min.js', import.meta.url), 'utf8');
const b = await chromium.launch({ channel: 'chrome' });
const report = {};
for (const [tag, w, h, mobile] of [['d', 1440, 900, false], ['m', 375, 812, true]]) {
  const ctx = await b.newContext({ bypassCSP: true, viewport: { width: w, height: h }, isMobile: mobile, hasTouch: mobile, deviceScaleFactor: mobile ? 2 : 1 });
  const p = await ctx.newPage();
  const errs = []; p.on('pageerror', (e) => errs.push('pageerror: ' + e.message)); p.on('console', (m) => m.type() === 'error' && errs.push(m.text()));
  await p.addInitScript(() => { window.__cls = 0; new PerformanceObserver((l) => { for (const e of l.getEntries()) if (!e.hadRecentInput) window.__cls += e.value; }).observe({ type: 'layout-shift', buffered: true }); });
  const t0 = Date.now();
  await p.goto(BASE + '/', { waitUntil: 'load' });
  const lcp = await p.evaluate(() => new Promise((res) => new PerformanceObserver((l) => { const e = l.getEntries(); res(Math.round(e[e.length - 1].startTime)); }).observe({ type: 'largest-contentful-paint', buffered: true })));
  await p.waitForTimeout(1700);
  await p.screenshot({ path: `${out}/${tag}-1-hero.png` });
  await p.mouse.move(w * 0.7, h * 0.45); await p.waitForTimeout(500);
  await p.click('[data-example]');
  let scanned = true;
  try { await p.waitForSelector('#result:not([hidden])', { timeout: 40000 }); } catch { scanned = false; }
  await p.waitForTimeout(1600);
  await p.screenshot({ path: `${out}/${tag}-2-after-scan.png` });
  if (scanned) { await p.evaluate(() => document.getElementById('result').scrollIntoView()); await p.waitForTimeout(900); await p.screenshot({ path: `${out}/${tag}-3-result.png` }); }
  // walk the page so lazy sections (story, board) load, then a full-page shot
  for (let y = 0; y < 30; y++) { await p.mouse.wheel(0, h * 0.8); await p.waitForTimeout(160); }
  await p.waitForTimeout(1500);
  await p.screenshot({ path: `${out}/${tag}-4-full.png`, fullPage: true });
  const hscroll = await p.evaluate(() => document.documentElement.scrollWidth > innerWidth);
  await p.addScriptTag({ content: axeSrc });
  const axe = await p.evaluate(async () => { const r = await window.axe.run(document, { runOnly: ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'] }); return r.violations.map((v) => ({ id: v.id, impact: v.impact, n: v.nodes.length, help: v.help, sample: v.nodes.slice(0, 2).map((x) => x.target.join(' ')) })); });
  const cls = await p.evaluate(() => Math.round(window.__cls * 1000) / 1000);
  report[tag] = { scanned, errors: errs, hscroll, axe, cls, lcpMs: lcp, loadMs: Date.now() - t0 };
  console.log(tag, JSON.stringify(report[tag], null, 1));
  await ctx.close();
}
await b.close();
writeFileSync(`${out}/report.json`, JSON.stringify(report, null, 1));
