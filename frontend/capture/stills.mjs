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
  const H = await page.evaluate(() => document.documentElement.scrollHeight);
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
    await page.evaluate((y) => scrollTo(0, y), Math.round(H * frac));
    await page.waitForTimeout(700);
    await page.screenshot({ path: path.join(outDir, `${which}-${name}.png`) });
  }
  await page.evaluate(() => scrollTo(0, 0));
  await page.waitForTimeout(400);
  await page.screenshot({ path: path.join(outDir, `${which}-fullpage.png`), fullPage: true });
  await ctx.close();
}

await shoot('desktop', { width: 1280, height: 800 }, false);
await shoot('mobile', { width: 390, height: 844 }, true);
await browser.close();
console.log(JSON.stringify({ stills: fs.readdirSync(outDir).length, dir: outDir, consoleErrors: errors.length, errors }));
if (errors.length) process.exitCode = 1;
