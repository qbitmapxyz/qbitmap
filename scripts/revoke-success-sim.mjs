// The success path of a revoke, rendered with a SIMULATED chain answer: the stand-in wallet "confirms" in a block, and the
// fresh re-scan is the real scan with the revoked approval removed and the grade recomputed by the real score model.
// For screenshots and UI checks only; nothing is sent to a chain.
import { chromium } from 'playwright-core';
import { score } from '../lib/score.mjs';
const EX = '0x284828d331f387e1a6ed6e6d01f8c4b0c4e20d74';
let GONE = [];
const stub = `(() => { window.ethereum = { request: async ({ method }) => {
  if (method === 'eth_requestAccounts') return ['${EX}'];
  if (method === 'eth_chainId') return '0x1237';
  if (method === 'eth_sendTransaction') { await new Promise((r) => setTimeout(r, 500)); return '0x' + 'cd'.repeat(32); }
  if (method === 'eth_getTransactionReceipt') return { status: '0x1', blockNumber: '0x8a3f21' };
  throw new Error('unsupported'); } }; })()`;
const b = await chromium.launch({ channel: 'chrome' });
const out = {};
for (const [n, w, h, m] of [['d', 1440, 900, false], ['m', 390, 844, true]]) {
  const ctx = await b.newContext({ bypassCSP: true, viewport: { width: w, height: h }, isMobile: m, hasTouch: m });
  await ctx.addInitScript(stub);
  const p = await ctx.newPage();
  const errs = []; p.on('pageerror', (e) => errs.push(e.message));
  await p.route(/\/api\/v1\/scan\/0x[0-9a-fA-F]{40}\?fresh=1/, async (route) => {
    const j = await (await route.fetch()).json();
    j.authorities = j.authorities.filter((a) => !GONE.includes(a.spender.toLowerCase()));
    for (const k of ['score', 'grade', 'factors', 'findings', 'fixes', 'headline']) delete j[k];
    Object.assign(j, score(j));
    await route.fulfill({ json: j });
  });
  await p.goto(`http://localhost:5490/?a=${EX}`, { waitUntil: 'networkidle' });
  await p.waitForSelector('.fix-do [data-revoke]', { timeout: 30000 });
  const before = await p.locator('.grade').getAttribute('data-grade');
  await p.locator('.fix-do [data-revoke]').scrollIntoViewIfNeeded();
  GONE = await p.evaluate(() => [...document.querySelectorAll('.auth [data-revoke]')].map((x) => x.dataset.spender.toLowerCase()));
  await p.click('[data-revoke-all]');
  await p.waitForSelector('.fix-do .rv-msg[data-state="done"]', { timeout: 30000 });
  await p.locator('.fix.v-today').screenshot({ path: `screenshots/revoke/${n}-7-confirmed-sim.png` });
  await p.locator('.auth').first().screenshot({ path: `screenshots/revoke/${n}-7b-row-struck.png` });
  await p.evaluate(() => scrollTo({ top: 0, behavior: 'instant' }));
  await p.waitForTimeout(120); await p.screenshot({ path: `screenshots/revoke/${n}-7c-thread-snap.png` });
  await p.waitForTimeout(380); await p.screenshot({ path: `screenshots/revoke/${n}-7d-thread-retract.png` });
  await p.waitForTimeout(900); await p.screenshot({ path: `screenshots/revoke/${n}-7e-threads-gone.png` });
  await p.waitForSelector('.since[data-good]', { timeout: 30000 });
  await p.waitForTimeout(700);
  await p.locator('.r-top').scrollIntoViewIfNeeded();
  await p.screenshot({ path: `screenshots/revoke/${n}-8-revoked-sim.png` });
  out[n] = { before, after: await p.locator('.grade').getAttribute('data-grade'), line: await p.locator('.since[data-good]').textContent(), errs };
  await ctx.close();
}
await b.close();
console.log(JSON.stringify(out, null, 1));
