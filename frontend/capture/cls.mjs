// CLS check (C-5, budget < 0.1): layout-shift entries on / (desktop 1280 +
// mobile 390), mount + a slow scroll through the page, no input.
// Usage: PROTO_URL=http://127.0.0.1:4174 node capture/cls.mjs
import { chromium } from '@playwright/test';

const BASE = process.env.PROTO_URL || 'http://127.0.0.1:5180';
const b = await chromium.launch();

async function measure(viewport, label) {
  const ctx = await b.newContext({ viewport });
  const page = await ctx.newPage();
  const errs = [];
  page.on('pageerror', (e) => errs.push(String(e)));
  page.on('console', (m) => {
    if (m.type() === 'error') errs.push(m.text());
  });
  await page.addInitScript(() => {
    window.__shifts = [];
    new PerformanceObserver((list) => {
      for (const e of list.getEntries()) {
        if (!e.hadRecentInput) window.__shifts.push(e.value);
      }
    }).observe({ type: 'layout-shift', buffered: true });
  });
  await page.goto(`${BASE}/`, { waitUntil: 'networkidle' });
  await page.waitForSelector('h1', { timeout: 15000 });
  // Slow scroll to the bottom and back: surfaces shifts from late mounts
  // (the C-5 footer jump happened at t≈2.5s, after the lazy chunk landed).
  await page.evaluate(async () => {
    const H = document.documentElement.scrollHeight - innerHeight;
    await new Promise((res) => {
      const t0 = performance.now();
      const f = (n) => {
        const k = (n - t0) / 4000;
        scrollTo(0, H * Math.min(k, 1));
        k < 1 ? requestAnimationFrame(f) : res();
      };
      requestAnimationFrame(f);
    });
    scrollTo(0, 0);
  });
  await page.waitForTimeout(1500);
  const { cls, n } = await page.evaluate(() => ({
    cls: window.__shifts.reduce((a, v) => a + v, 0),
    n: window.__shifts.length,
  }));
  console.log(JSON.stringify({ check: `cls-${label}`, cls: Number(cls.toFixed(4)), shifts: n, consoleErrors: errs.length }));
  await ctx.close();
  return cls;
}

const d = await measure({ width: 1280, height: 800 }, 'desktop-1280');
const m = await measure({ width: 390, height: 844 }, 'mobile-390');
await b.close();
if (d >= 0.1 || m >= 0.1) {
  console.log('CLS FAILED: budget <0.1');
  process.exit(1);
}
console.log('CLS PASSED');
