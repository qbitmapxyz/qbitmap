// Records the hero prototype (~10 s): idle → pointer sweep → "Try a real wallet" → If ECDSA breaks → small scroll.
// Output: screenshots/video/hero-<desktop|mobile>.webm + stills of break mode.
import { chromium } from 'playwright-core';
import { join } from 'node:path';
import { rename, readdir, mkdir, rm } from 'node:fs/promises';
const BASE = process.env.BASE || 'http://localhost:5490';
const dir = join(process.cwd(), 'screenshots', 'video');
await mkdir(dir, { recursive: true });
const b = await chromium.launch({ channel: 'chrome' });
async function run(name, w, h, mobile) {
  const tmp = join(dir, 'tmp-' + name); await rm(tmp, { recursive: true, force: true });
  const ctx = await b.newContext({ viewport: { width: w, height: h }, isMobile: mobile, hasTouch: mobile, recordVideo: { dir: tmp, size: { width: w, height: h } } });
  const p = await ctx.newPage();
  await p.goto(BASE + '/', { waitUntil: 'networkidle' });
  await p.waitForTimeout(1500);
  if (!mobile) {
    const c = [w * 0.68, h * 0.47];
    for (let i = 0; i <= 40; i++) { const a = (i / 40) * Math.PI * 2; await p.mouse.move(c[0] + Math.cos(a) * 170, c[1] + Math.sin(a) * 140); await p.waitForTimeout(30); }
    await p.mouse.click(c[0] - 60, c[1] + 40); await p.waitForTimeout(700);
  } else { await p.touchscreen.tap(w * 0.5, h * 0.3); await p.waitForTimeout(700); }
  await p.click('[data-example]');
  await p.waitForSelector('#result:not([hidden])', { timeout: 30000 });
  await p.waitForTimeout(2200);
  await p.click('[data-lens="break"]'); await p.waitForTimeout(1600);
  await p.screenshot({ path: `screenshots/proto/${name[0]}-break.png` });
  await p.click('[data-lens="today"]'); await p.waitForTimeout(900);
  for (let y = 0; y < h * 0.9; y += 24) { await p.evaluate((yy) => scrollTo(0, yy), y); await p.waitForTimeout(16); }
  await p.waitForTimeout(900);
  await ctx.close();
  const f = (await readdir(tmp))[0];
  await rename(join(tmp, f), join(dir, `hero-${name}.webm`)); await rm(tmp, { recursive: true, force: true });
}
await run('desktop', 1440, 900, false);
await run('mobile', 390, 844, true);
await b.close();
console.log('ok');
