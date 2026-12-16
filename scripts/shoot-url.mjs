// Screenshot a URL: hero, a scroll pass, and a mobile hero. usage: node scripts/shoot-url.mjs <url> <name>
import { chromium } from 'playwright-core';
const [url, name] = process.argv.slice(2);
const b = await chromium.launch({ channel: 'chrome' });
for (const [tag, w, h] of [['d', 1440, 900], ['m', 390, 844]]) {
  const p = await b.newPage({ viewport: { width: w, height: h } });
  await p.goto(url, { waitUntil: 'networkidle', timeout: 45000 }).catch(() => {});
  await p.waitForTimeout(2500);
  const H = await p.evaluate(() => document.documentElement.scrollHeight);
  const n = tag === 'd' ? Math.min(8, Math.ceil(H / h)) : 2;
  for (let i = 0; i < n; i++) {
    await p.evaluate((y) => scrollTo(0, y), i * h); await p.waitForTimeout(900);
    await p.screenshot({ path: `research/shots/${name}-${tag}${i}.png` });
  }
  console.log(tag, 'height', H, 'shots', n);
  await p.close();
}
await b.close();
