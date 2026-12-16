// Revoke + watch, end to end in a real browser with a stand-in wallet (window.ethereum stub): no key, no chain write.
// Checks the call the page asks the wallet to send, each visible step, the wrong-account refusal and the rescan after.
import { chromium } from 'playwright-core';
const EX = '0x284828d331f387e1a6ed6e6d01f8c4b0c4e20d74';
const stub = (acct) => `(() => {
  window.__sent = []; let n = 0;
  window.ethereum = { request: async ({ method, params }) => {
    if (method === 'eth_requestAccounts') return ['${acct}'];
    if (method === 'eth_chainId') return '0x1237';
    if (method === 'eth_sendTransaction') { window.__sent.push(params[0]); await new Promise((r) => setTimeout(r, 600)); return '0x' + 'ab'.repeat(32); }
    if (method === 'eth_getTransactionReceipt') return ++n > 1 ? { status: '0x1' } : null;
    throw Object.assign(new Error('unsupported ' + method), { code: 4200 });
  } };
})()`;
const b = await chromium.launch({ channel: 'chrome' });
const out = {};
for (const [n, w, h, m] of [['d', 1440, 900, false], ['m', 390, 844, true]]) {
  const ctx = await b.newContext({ bypassCSP: true, viewport: { width: w, height: h }, isMobile: m, hasTouch: m });
  await ctx.addInitScript(stub(EX));
  const p = await ctx.newPage();
  const errs = []; p.on('pageerror', (e) => errs.push(e.message)); p.on('console', (c) => c.type() === 'error' && errs.push(c.text()));
  await p.goto(`http://localhost:5490/?a=${EX}`, { waitUntil: 'networkidle' });
  await p.waitForSelector('#result:not([hidden]) .fix-do [data-revoke]', { timeout: 30000 });
  const btn = p.locator('.fix-do [data-revoke]');
  await btn.scrollIntoViewIfNeeded();
  await p.waitForTimeout(300);
  await p.locator('.fix.v-today').screenshot({ path: `screenshots/revoke/${n}-1-before.png` });
  await btn.click();
  await p.waitForSelector('.fix-do .rv-msg[data-state="sign"], .fix-do .rv-msg[data-state="wait"]', { timeout: 5000 });
  await p.locator('.fix.v-today').screenshot({ path: `screenshots/revoke/${n}-2-signing.png` });
  await p.waitForSelector('.fix-do .rv-msg[data-state="done"]', { timeout: 15000 });
  await p.locator('.fix.v-today').screenshot({ path: `screenshots/revoke/${n}-3-done.png` });
  const sent = await p.evaluate(() => window.__sent);
  await p.waitForSelector('.since[data-good]', { timeout: 30000 }).catch(() => null);
  await p.waitForTimeout(500);
  await p.locator('.r-head').screenshot({ path: `screenshots/revoke/${n}-4-after.png` });
  const after = await p.locator('.since[data-good]').textContent().catch(() => null);
  out[n] = { sent, after, errs };
  await ctx.close();
}
// wrong account: the page refuses before anything is sent
const ctx = await b.newContext({ bypassCSP: true, viewport: { width: 1440, height: 900 } });
await ctx.addInitScript(stub('0x' + '99'.repeat(20)));
const p = await ctx.newPage();
await p.goto(`http://localhost:5490/?a=${EX}`, { waitUntil: 'networkidle' });
await p.waitForSelector('.fix-do [data-revoke]', { timeout: 30000 });
await p.click('.fix-do [data-revoke]');
await p.waitForSelector('.fix-do .rv-msg[data-state="error"]', { timeout: 8000 });
await p.locator('.fix.v-today').screenshot({ path: 'screenshots/revoke/d-5-wrong-account.png' });
out.wrong = { msg: await p.locator('.fix-do .rv-msg').textContent(), sent: await p.evaluate(() => window.__sent.length) };
// revoke all: one transaction per fix, in order
const c2 = await b.newContext({ bypassCSP: true, viewport: { width: 1440, height: 900 } });
await c2.addInitScript(stub(EX).replace('return ++n > 1 ? { status: \'0x1\' } : null;', 'return { status: \'0x1\', blockNumber: \'0x10\' };'));
const p2 = await c2.newPage();
await p2.goto(`http://localhost:5490/?a=${EX}`, { waitUntil: 'networkidle' });
await p2.waitForSelector('[data-revoke-all]', { timeout: 30000 });
await p2.click('[data-revoke-all]');
await p2.waitForSelector('.fix-do .rv-msg[data-state="done"]', { timeout: 30000 });
await p2.locator('.fix.v-today').screenshot({ path: 'screenshots/revoke/d-6-revoke-all.png' });
out.all = { msg: await p2.locator('.fix-do .rv-msg').textContent(), sent: await p2.evaluate(() => window.__sent.map((t) => t.to + ' ' + t.data.slice(0, 10) + ' ' + t.data.slice(34, 74))) };
await c2.close();
// watch: grant notifications; report what this browser could do
await p.context().grantPermissions(['notifications'], { origin: 'http://localhost:5490' });
await p.click('[data-watch]');
await p.waitForFunction(() => !document.querySelector('[data-watch]').hasAttribute('aria-busy'), null, { timeout: 20000 });
out.watch = await p.locator('.watch-lead').textContent();
await b.close();
console.log(JSON.stringify(out, null, 1));
