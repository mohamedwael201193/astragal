// Targeted verification shots (not frac-based): scrolls a named element into
// view and screenshots the viewport. The frac-based stills/screens scripts
// drift when the page height changes (hero restructure); this one cannot.
// Usage: PROTO_URL=http://127.0.0.1:4174 node capture/spot.mjs
import { chromium } from '@playwright/test';

const BASE = process.env.PROTO_URL || 'http://127.0.0.1:4174';
const b = await chromium.launch();

async function shot(name, url, locator, viewport = { width: 1280, height: 800 }) {
  const ctx = await b.newContext({ viewport });
  const page = await ctx.newPage();
  const errs = [];
  page.on('pageerror', (e) => errs.push(String(e)));
  page.on('console', (m) => {
    if (m.type() === 'error') errs.push(m.text());
  });
  await page.goto(`${BASE}${url}`, { waitUntil: 'networkidle' });
  await page.waitForSelector('h1', { timeout: 15000 });
  await page.locator(locator).first().scrollIntoViewIfNeeded();
  await page.waitForTimeout(800);
  await page.screenshot({ path: `evidence/spot/${name}.png` });
  console.log(JSON.stringify({ shot: name, consoleErrors: errs.length, errors: errs }));
  await ctx.close();
}

await shot('cta-desktop', '/', 'main > section:last-of-type');
await shot('darkstage-desktop', '/', 'section.ag-dark');
await shot('roundcard-mobile', '/', '[data-testid="roll-round-add"]', { width: 390, height: 844 });
await shot('story-mobile', '/', '#story', { width: 390, height: 844 });
await b.close();
console.log('SPOT DONE');
