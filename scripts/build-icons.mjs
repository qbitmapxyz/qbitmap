// Logo A "Q thread": writes favicons, the header mark and PNG icons from scripts/logo.mjs.
// node scripts/build-icons.mjs   (PNG step needs playwright, already a dev dependency)
import { writeFileSync, mkdirSync } from 'node:fs';
import { sphere, toSvg, favicon16 } from './logo.mjs';

const ROOT = '';
const WEB = ROOT + 'web/', FIN = ROOT + 'logos/qbitmap/final/';
mkdirSync(WEB + 'icons', { recursive: true });
mkdirSync(FIN, { recursive: true });

// favicons: rose tail = someone else can move funds, ink tail = key public, no tail = nothing found yet
const fav = { rose: favicon16({ tail: 'rose' }), ink: favicon16({ tail: 'ink' }), none: favicon16({ tail: null }) };
writeFileSync(WEB + 'favicon.svg', toSvg(fav.rose, 16));
for (const [k, px] of Object.entries(fav)) writeFileSync(WEB + `icons/fav-${k}.svg`, toSvg(px, 16));

// header mark: same 16-grid, transparent, drawn at 2 px per cell
const mark = toSvg(fav.rose, 16, { bg: null }).replace('<svg xmlns="http://www.w3.org/2000/svg" ', '<svg ');
writeFileSync(FIN + 'mark-16-clear.svg', toSvg(fav.rose, 16, { bg: null }));

// large: the hero-sphere render
const big = { cx: 64 * 0.44, cy: 64 * 0.44, R: 64 * 0.36, tail: 'rose', thick: 3, gap: 0.035, lip: 0.05 };
const large = toSvg(sphere(64, big), 64);
writeFileSync(FIN + 'logo-a.svg', large);
writeFileSync(FIN + 'logo-a-clear.svg', toSvg(sphere(64, big), 64, { bg: null }));
writeFileSync(FIN + 'favicon-16.svg', toSvg(fav.rose, 16));
console.log('svg ok');

// PNGs through a headless browser (crisp: integer cell sizes where possible)
const { chromium } = await import('playwright');
const b = await chromium.launch({ channel: 'chrome' });
const p = await b.newPage();
async function shot(svg, size, file, pad = 0) {
  const inner = size - pad * 2;
  await p.setViewportSize({ width: size, height: size });
  await p.setContent(`<html><body style="margin:0;background:#000;display:grid;place-items:center;width:${size}px;height:${size}px">${svg.replace('<svg ', `<svg width="${inner}" height="${inner}" `)}</body></html>`);
  await p.screenshot({ path: file, omitBackground: false });
}
await shot(large, 180, WEB + 'apple-touch-icon.png', 10);
await shot(large, 192, WEB + 'icons/icon-192.png', 0);
await shot(large, 512, WEB + 'icons/icon-512.png', 0);
for (const s of [1080, 512, 192]) await shot(large, s, FIN + `logo-a-${s}.png`, 0);
await shot(large, 400, FIN + 'x-avatar-400.png', 40);
await b.close();
console.log('png ok');
console.log('MARK=' + mark.length);
writeFileSync(FIN + 'mark-inline.txt', mark);
