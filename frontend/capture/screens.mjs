// Hard-bans audit captures: full-page per route at 1280 + 390, plus legible
// per-section viewport shots at 768 (overlap check) for every route except
// Roll (already covered by capture/stills.mjs sections).
// Run: node capture/screens.mjs (preview must serve dist/ on 4174).
import { chromium } from '@playwright/test';
import { mkdirSync } from 'node:fs';

const BASE = 'http://127.0.0.1:4174';
const OUT = new URL('../evidence/screens/', import.meta.url).pathname;
mkdirSync(OUT, { recursive: true });

const ROUTES = [
  ['roll', '/'],
  ['add', '/add'],
  ['verify', '/verify'],
  ['broken', '/broken'],
  ['judges', '/judges'],
  ['lab', '/lab'],
  ['compare', '/compare'],
];

const browser = await chromium.launch();
let bad = 0;
for (const [rname, route] of ROUTES) {
  for (const [vname, vw, vh] of [['desktop', 1280, 900], ['mobile', 390, 844]]) {
    const page = await browser.newPage({ viewport: { width: vw, height: vh } });
    const errors = [];
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    page.on('pageerror', (e) => errors.push(String(e)));
    await page.goto(`${BASE}${route}?nolenis`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('h1', { timeout: 15000 });
    await page.waitForFunction(() => document.body.scrollHeight > 500, null, { timeout: 15000 });
    await page.waitForTimeout(1800); // count-ups settle at final values
    const overflow = await page.evaluate(() => ({
      sw: document.documentElement.scrollWidth,
      cw: document.documentElement.clientWidth,
    }));
    await page.screenshot({ path: `${OUT}${rname}-${vname}.png`, fullPage: true });
    const flag = errors.length || overflow.sw > overflow.cw ? ' <-- CHECK' : '';
    if (flag) bad += 1;
    console.log(`${rname} ${vname}: errors=${errors.length} scrollW=${overflow.sw} clientW=${overflow.cw}${flag}`);
    if (errors.length) console.log('  ERR:', errors.slice(0, 3).join(' | '));
    await page.close();
  }
  // 768px section shots (overlap check), skip Roll — stills.mjs covers it.
  if (rname === 'roll') continue;
  const page = await browser.newPage({ viewport: { width: 768, height: 900 } });
  await page.goto(`${BASE}${route}?nolenis`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('h1', { timeout: 15000 });
  await page.waitForFunction(() => document.body.scrollHeight > 500, null, { timeout: 15000 });
  await page.waitForTimeout(1800);
  const h2count = await page.locator('h2').count();
  for (let i = 0; i < Math.min(h2count, 6); i++) {
    const h2 = page.locator('h2').nth(i);
    await h2.evaluate((el) => window.scrollTo({ top: el.getBoundingClientRect().top + window.scrollY - 80, behavior: 'instant' }));
    await page.waitForTimeout(500);
    await page.screenshot({ path: `${OUT}${rname}-768-s${i + 1}.png` });
    console.log(`${rname} 768 s${i + 1}: ok`);
  }
  await page.close();
}
await browser.close();
console.log(bad ? `DONE with ${bad} full pages flagged` : 'DONE clean: 0 console errors, 0 horizontal overflow');
