// Capture desktop & mobile scroll videos (patterns.md §6).
// Usage: node capture/video.mjs desktop|mobile
// Serves the prototype with `npm run dev` (port 5180) first.
// Output: evidence/videos/landing-<which>.mp4
import { execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { chromium } from '@playwright/test';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const which = process.argv[2] || 'desktop';
const mobile = which === 'mobile';
const vp = mobile ? { width: 390, height: 844 } : { width: 1280, height: 800 };
const BASE = process.env.PROTO_URL || 'http://127.0.0.1:5180';
const outDir = path.join(__dirname, '..', 'evidence', 'videos');
fs.mkdirSync(outDir, { recursive: true });

const tmp = `/tmp/ag-vid-${which}`;
fs.rmSync(tmp, { recursive: true, force: true });
const browser = await chromium.launch();
const ctx = await browser.newContext({
  viewport: vp,
  deviceScaleFactor: 1,
  isMobile: mobile,
  hasTouch: mobile,
  recordVideo: { dir: tmp, size: vp },
});
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
page.on('console', (m) => {
  if (m.type() === 'error') errors.push(m.text());
});
const t0 = Date.now();
await page.goto(`${BASE}/?nolenis`, { waitUntil: 'networkidle' });
// networkidle can fire before React mounts on a cold vite dev server —
// wait for the real render before measuring H (see capture/stills.mjs).
await page.waitForSelector('h1', { timeout: 15000 });
await page.waitForFunction(() => document.documentElement.scrollHeight > 3000, null, { timeout: 15000 });
const start = (Date.now() - t0) / 1000;
await page.evaluate(() => {
  window.__glide = (y, ms) =>
    new Promise((res) => {
      const a = scrollY;
      const t = performance.now();
      const ease = (x) => (x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2);
      const f = (n) => {
        const k = Math.min(1, (n - t) / ms);
        scrollTo(0, a + (y - a) * ease(k));
        k < 1 ? requestAnimationFrame(f) : res();
      };
      requestAnimationFrame(f);
    });
});
const H = await page.evaluate(() => document.documentElement.scrollHeight - innerHeight);
// Glide hero -> strip -> round -> story -> shatter -> dark stage -> proof -> CTA
for (const frac of [0.18, 0.36, 0.52, 0.66, 0.8, 0.94, 1]) {
  await page.evaluate(
    ([y, ms]) => window.__glide(y, ms),
    [Math.round(H * frac), 1400],
  );
  await page.waitForTimeout(500);
}
const dur = (Date.now() - t0) / 1000 - start;
const vpath = await page.video().path();
await ctx.close();
await browser.close();
const out = path.join(outDir, `landing-${which}.mp4`);
execFileSync(
  'ffmpeg',
  ['-y', '-ss', String(start + 0.15), '-i', vpath, '-t', String(dur), '-c:v', 'libx264', '-preset', 'slow', '-crf', '18', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', out],
  { stdio: 'inherit' },
);
console.log(JSON.stringify({ which, out, duration_s: Number(dur.toFixed(1)), consoleErrors: errors.length, errors }));
if (errors.length) process.exitCode = 1;
