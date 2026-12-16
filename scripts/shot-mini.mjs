import { chromium } from 'playwright-core';
const b = await chromium.launch({ channel: 'chrome' });
const p = await (await b.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 3 })).newPage();
await p.goto('http://localhost:5490/r/0x284828d331f387e1a6ed6e6d01f8c4b0c4e20d74', { waitUntil: 'networkidle' });
await p.waitForSelector('#result:not([hidden])'); await p.waitForTimeout(2500);
const box = await p.locator('.r-mini').boundingBox(); console.log(box);
await p.locator('.r-top').screenshot({ path: 'screenshots/ui/m-mini.png' });
await b.close();
