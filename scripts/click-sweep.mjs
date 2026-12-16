// After every deploy: each visible link/button on each page must be on top at its centre (elementFromPoint) and each link must land.
import { chromium } from 'playwright';
import { join } from 'node:path'; import { homedir } from 'node:os';
const BASE = process.env.BASE || 'http://localhost:5490';
const b = await chromium.launch({ channel: 'chrome' });
let bad = 0; const seen = new Map();
for (const [vn, w, h, mobile] of [['desktop', 1440, 900, false], ['mobile', 375, 812, true]]) {
  const ctx = await b.newContext({ viewport: { width: w, height: h }, isMobile: mobile, hasTouch: mobile });
  for (const path of ['/', '/r/0x284828d331f387e1a6ed6e6d01f8c4b0c4e20d74', '/methodology/', '/api/', '/nope']) {
    const p = await ctx.newPage(); await p.goto(BASE + path, { waitUntil: 'networkidle' }); await p.waitForTimeout(1600);
    const res = await p.evaluate(async () => {
      document.documentElement.style.scrollBehavior = 'auto'; const out = []; const els = [...document.querySelectorAll('a[href], button')].filter((e) => { const r = e.getBoundingClientRect(); const cs = getComputedStyle(e); return r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && !e.closest('[hidden],dialog:not([open])') && !(e.closest('details:not([open])') && !e.closest('summary')) && !e.classList.contains('skip'); });
      for (const e of els) {
        e.scrollIntoView({ block: 'center', behavior: 'instant' }); await new Promise((r) => setTimeout(r, 150));
        const r = e.getClientRects()[0] || e.getBoundingClientRect(); const t = document.elementFromPoint(r.left + Math.min(r.width / 2, 6), r.top + r.height / 2); if (e.closest('[inert]')) continue; // a pinned story step that is not on screen yet
        out.push({ label: (e.getAttribute('aria-label') || e.textContent || '').trim().slice(0, 40), href: e.getAttribute('href'), covered: !(t && (t === e || e.contains(t))), by: t ? t.tagName + '.' + t.className : '' });
      }
      return out;
    });
    const covered = res.filter((x) => x.covered);
    for (const x of res) if (x.href && /^\/(?!\/)/.test(x.href) && !seen.has(x.href)) seen.set(x.href, null);
    console.log(`${vn} ${path.padEnd(50)} controls ${res.length} covered ${covered.length}${covered.length ? ' → ' + covered.map((c) => `${c.label} (by ${c.by})`).join(', ') : ''}`);
    bad += covered.length; await p.close();
  }
  await ctx.close();
}
for (const href of seen.keys()) { const u = new URL(href, BASE); const r = await fetch(u.origin + u.pathname); if (r.status >= 400) { bad++; console.log('BROKEN', href, r.status); } }
console.log(`internal links checked ${seen.size}`); await b.close();
console.log(bad ? `SWEEP FAIL (${bad})` : 'SWEEP PASS'); process.exit(bad ? 1 : 0);
