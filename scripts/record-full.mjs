// kritik_diri step 1: video + key frames, desktop and mobile.
// load → pointer in the hero → "Try a real wallet" → lens "If quantum breaks ECDSA" → slow scroll to the bottom → FAQ + watch + copy.
// usage: node scripts/record-full.mjs [tag]   → screenshots/video/full-<tag>-<desktop|mobile>.webm + screenshots/frames/<tag>/*.png
import { chromium } from 'playwright-core';
import { join } from 'node:path';
import { rename, readdir, mkdir, rm } from 'node:fs/promises';
const BASE = process.env.BASE || 'http://localhost:5490';
const tag = process.argv[2] || 'r1';
const vdir = join(process.cwd(), 'screenshots', 'video'), fdir = join(process.cwd(), 'screenshots', 'frames', tag);
await mkdir(vdir, { recursive: true }); await mkdir(fdir, { recursive: true });
const b = await chromium.launch({ channel: 'chrome' });
async function run(name, w, h, mobile) {
  const tmp = join(vdir, 'tmp-' + name); await rm(tmp, { recursive: true, force: true });
  const ctx = await b.newContext({ bypassCSP: true, viewport: { width: w, height: h }, isMobile: mobile, hasTouch: mobile, deviceScaleFactor: 1, recordVideo: { dir: tmp, size: { width: w, height: h } } });
  const p = await ctx.newPage();
  const errs = []; p.on('pageerror', (e) => errs.push(e.message));
  let n = 0; const shot = async (label) => p.screenshot({ path: join(fdir, `${name[0]}-${String(++n).padStart(2, '0')}-${label}.png`) });
  await p.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await p.waitForTimeout(120); await shot('intro-t0120ms');
  await p.waitForTimeout(380); await shot('intro-t0500ms');
  await p.waitForTimeout(800); await shot('intro-t1300ms-done');
  if (!mobile) {
    const c = [w * 0.71, h * 0.46];
    for (let i = 0; i <= 36; i++) { const a = (i / 36) * Math.PI * 2; await p.mouse.move(c[0] + Math.cos(a) * 160, c[1] + Math.sin(a) * 130); await p.waitForTimeout(30); }
    await p.mouse.move(c[0] + 40, c[1] - 20); await shot('pointer-dent');
    await p.mouse.click(c[0] - 60, c[1] + 40); await p.waitForTimeout(260); await shot('click-wave');
  } else { await p.touchscreen.tap(w * 0.5, h * 0.22); await p.waitForTimeout(260); await shot('tap-wave'); }
  await p.waitForTimeout(500);
  await p.click('[data-example]');
  await p.waitForTimeout(500); await shot('loading');
  await p.waitForSelector('#result:not([hidden])', { timeout: 40000 });
  if (!mobile) { await p.waitForTimeout(330); await shot('threads-arriving'); }
  await p.waitForTimeout(1500); await shot('scanned-hero');
  await p.evaluate(() => document.getElementById('result').scrollIntoView());
  await p.waitForTimeout(700); await shot('result');
  await p.click('[data-lens="break"]'); await p.waitForTimeout(400);
  { await p.evaluate((m) => document.querySelector(m ? '.r-mini' : '#result').scrollIntoView({ block: 'start' }), mobile); await p.waitForTimeout(900); await shot('quantum-lens-result'); }
  await p.evaluate(() => scrollTo({ top: 0 })); await p.waitForTimeout(1400); await shot('quantum-lens');
  await p.evaluate(() => document.querySelector('[data-lens="today"]').click()); await p.waitForTimeout(500);
  // slow scroll to the bottom, a frame per screen
  const total = await p.evaluate(() => document.documentElement.scrollHeight);
  let k = 0;
  for (let y = 0; y < total; y += 28) { await p.evaluate((yy) => scrollTo(0, yy), y); await p.waitForTimeout(14); if (y > (k + 1) * h * 0.95) { k++; await p.waitForTimeout(250); await shot(`scroll-${String(k).padStart(2, '0')}`); } }
  await p.waitForTimeout(600);
  await p.click('.faq details:nth-of-type(2) summary'); await p.waitForTimeout(400);
  await p.locator('.faq').scrollIntoViewIfNeeded(); await shot('faq-open');
  await p.evaluate(() => document.getElementById('result').scrollIntoView()); await p.waitForTimeout(400);
  await p.click('[data-watch]'); await p.waitForTimeout(300);
  await p.click('[data-copy]').catch(() => {}); await p.waitForTimeout(300);
  await p.locator('.share').scrollIntoViewIfNeeded(); await shot('watch-copy');
  await p.waitForTimeout(600);
  await ctx.close();
  const f = (await readdir(tmp))[0];
  await rename(join(tmp, f), join(vdir, `full-${tag}-${name}.webm`)); await rm(tmp, { recursive: true, force: true });
  console.log(name, 'frames', n, 'pageerrors', errs.length ? errs : 0);
}
await run('desktop', 1440, 900, false);
await run('mobile', 390, 844, true);
await b.close();
