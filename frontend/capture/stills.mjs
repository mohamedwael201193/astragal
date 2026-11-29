// Section stills (patterns.md §8): hero, story, shatter, dark stage, proof,
// receipt, CTA, fullPage — desktop 1280x800 and mobile 390x844.
// Usage: node capture/stills.mjs   (prototype dev server on port 5180 first)
// Output: evidence/stills/<which>-<name>.png
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { chromium } from '@playwright/test';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const BASE = process.env.PROTO_URL || 'http://127.0.0.1:5180';
const outDir = path.join(__dirname, '..', 'evidence', 'stills');
fs.mkdirSync(outDir, { recursive: true });

const browser = await chromium.launch();
const errors = [];

async function shoot(which, vp, mobile) {
  const ctx = await browser.newContext({ viewport: vp, deviceScaleFactor: 1, isMobile: mobile, hasTouch: mobile });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(`${which}: ${e}`));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(`${which}: ${m.text()}`);
  });
  await page.goto(`${BASE}/?nolenis`, { waitUntil: 'networkidle' });
  // networkidle can fire before React mounts on a cold vite dev server
  // (H then measures ~800 and every frac target lands near the top).
  // Wait for the real render before measuring H.
  await page.waitForSelector('h1', { timeout: 15000 });
  await page.waitForFunction(() => document.documentElement.scrollHeight > 3000, null, { timeout: 15000 });
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(1000);
  const H = await page.evaluate(() => document.documentElement.scrollHeight);
  // html has scroll-behavior: smooth, so a bare scrollTo() animates and a
  // 700ms wait catches the page mid-scroll. Scroll instantly and wait
  // until scrollY actually settles before each shot.
  async function toY(y) {
    await page.evaluate((yy) => scrollTo({ top: yy, behavior: 'instant' }), y);
    await page.waitForFunction((yy) => Math.abs(window.scrollY - yy) < 3, y, { timeout: 5000 }).catch(() => {});
    await page.waitForTimeout(600);
  }
  const shots = [
    ['hero', 0],
    ['strip', 0.12],
    ['round', 0.24],
    ['story', 0.42],
    ['shatter', 0.58],
    ['darkstage', 0.7],
    ['proof', 0.82],
    ['receipt', 0.9],
    ['cta', 0.97],
  ];
  for (const [name, frac] of shots) {
    await toY(Math.round(H * frac));
    await page.screenshot({ path: path.join(outDir, `${which}-${name}.png`) });
  }
  await toY(0);
  await page.screenshot({ path: path.join(outDir, `${which}-fullpage.png`), fullPage: true });
  await ctx.close();
}

await shoot('desktop', { width: 1280, height: 800 }, false);
await shoot('mobile', { width: 390, height: 844 }, true);
await browser.close();
console.log(JSON.stringify({ stills: fs.readdirSync(outDir).length, dir: outDir, consoleErrors: errors.length, errors }));
if (errors.length) process.exitCode = 1;
