// Reduced-motion + 4x CPU-throttled mobile perf checks (patterns.md §6).
// Usage: node capture/checks.mjs   (prototype dev server on port 5180 first)
import { chromium } from '@playwright/test';

const BASE = process.env.PROTO_URL || 'http://127.0.0.1:5180';
const b = await chromium.launch();

// 1) Reduced motion check
const rCtx = await b.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
const rPage = await rCtx.newPage();
const errs = [];
rPage.on('pageerror', (e) => errs.push(String(e)));
rPage.on('console', (m) => {
  if (m.type() === 'error') errs.push(m.text());
});
await rPage.goto(`${BASE}/`, { waitUntil: 'networkidle' });
const lenisOn = await rPage.evaluate(() => document.documentElement.classList.contains('lenis'));
const overflow = await rPage.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
console.log(JSON.stringify({ check: 'reduced-motion', lenisOn, consoleErrors: errs.length, errors: errs }));
await rCtx.close();

// 2) Mobile 4x CPU throttle scroll FPS check (390x844)
const mCtx = await b.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 3 });
const mPage = await mCtx.newPage();
const mErrs = [];
mPage.on('pageerror', (e) => mErrs.push(String(e)));
const cdp = await mCtx.newCDPSession(mPage);
await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
await mPage.goto(`${BASE}/?nolenis`, { waitUntil: 'networkidle' });
// networkidle can fire before React mounts on a cold vite dev server —
// wait for the real render before the perf scroll measures H.
await mPage.waitForSelector('h1', { timeout: 15000 });
await mPage.waitForFunction(() => document.documentElement.scrollHeight > 3000, null, { timeout: 15000 });
const overflowM = await mPage.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
const perf = await mPage.evaluate(async () => {
  const H = document.documentElement.scrollHeight - innerHeight;
  let frames = 0;
  let longFrames = 0;
  let last = performance.now();
  const t0 = last;
  await new Promise((res) => {
    const f = (n) => {
      frames++;
      if (n - last > 50) longFrames++;
      last = n;
      const k = (n - t0) / 8000;
      scrollTo(0, H * Math.min(k, 1));
      k < 1 ? requestAnimationFrame(f) : res();
    };
    requestAnimationFrame(f);
  });
  return { fps: Number((frames / 8).toFixed(1)), longFrames };
});
console.log(JSON.stringify({ check: 'mobile-4x-throttle', ...perf, horizontalOverflowPx: overflowM, consoleErrors: mErrs.length }));
await b.close();

if (errs.length || mErrs.length || overflow > 0 || overflowM > 0) {
  console.log('CHECKS FAILED: see above');
  process.exit(1);
}
console.log('CHECKS PASSED');
