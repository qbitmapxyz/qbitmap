// X kit: banner 1500x500 from the live site's own type and sphere. node scripts/x-kit.mjs (fonts inlined from web/fonts)
import { chromium } from 'playwright';
import { readFileSync } from 'node:fs';
const logo = readFileSync('logos/qbitmap/final/logo-a-clear.svg', 'utf8').replace('<svg ', '<svg width="420" height="420" ');
const html = `<html><head><style>
@font-face { font-family: B; src: url(data:font/woff2;base64,${readFileSync('web/fonts/bodoni-italic.woff2').toString('base64')}); font-style: italic; }
@font-face { font-family: H; src: url(data:font/woff2;base64,${readFileSync('web/fonts/hanken.woff2').toString('base64')}); }
body { margin: 0; width: 1500px; height: 500px; background: #000; color: #f4f4f1; font-family: H; overflow: hidden; position: relative; }
.l { position: absolute; left: 96px; top: 118px; }
h1 { font: italic 400 92px/0.98 B; letter-spacing: -0.02em; margin: 0; }
p { font-size: 26px; color: #a8a8a1; margin: 26px 0 0; }
.s { position: absolute; right: 120px; top: 30px; }
</style></head><body><div class="l"><h1>Is your wallet<br>ready for quantum?</h1><p>Paste a Robinhood Chain address. See what is exposed, and who can move it.</p></div><div class="s">${logo}</div></body></html>`;
const b = await chromium.launch({ channel: 'chrome' });
const p = await b.newPage({ viewport: { width: 1500, height: 500 } });
await p.setContent(html); await p.evaluate(() => document.fonts.ready); await p.waitForTimeout(400);
await p.screenshot({ path: 'brand/x/banner-1500x500.png' });
await b.close(); console.log('ok');
