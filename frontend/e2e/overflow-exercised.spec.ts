import { test, expect } from '@playwright/test';

// Exercised-state overflow (L-1/L-2): the empty state can be clean while the
// state AFTER a click overflows. L-1 was missed exactly that way — /verify
// steps rendered fine until they were populated — and L-2 was the same class
// on /lab: the recompute-result <p> carries a 66-char hex token with no
// break opportunity, and /lab @390 went to overflowX 241 only AFTER clicking
// Recompute. Every test below measures overflow AFTER exercising the control,
// at both viewports (chromium-390 + chromium-1440 projects run this file).
//
// Overflow is documentElement.scrollWidth - clientWidth; the bar is 0.
// Console errors tolerate exactly the known VM tunnel failure
// (ERR_TUNNEL_CONNECTION_FAILED — the browser tunnel blocks external hosts
// in this VM; Node reaches them fine). CLS uses the judge's post-settle
// method (layout-shift observer + slow scroll + settle, budget < 0.1).

async function overflowX(page) {
  return page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
}

function collectErrors(page) {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  return errors;
}

function assertOnlyTunnelErrors(errors: string[], where: string) {
  const real = errors.filter((e) => !e.includes('ERR_TUNNEL_CONNECTION_FAILED'));
  expect(real, `console/page errors on ${where}: ${real.join(' | ')}`).toEqual([]);
}

async function clsAfterSettle(page) {
  await page.addInitScript(() => {
    (window as any).__shifts = [];
    new PerformanceObserver((list) => {
      for (const e of list.getEntries()) {
        if (!e.hadRecentInput) (window as any).__shifts.push(e.value);
      }
    }).observe({ type: 'layout-shift', buffered: true });
  });
  return page;
}

async function readCls(page) {
  await page.evaluate(async () => {
    const H = document.documentElement.scrollHeight - innerHeight;
    await new Promise<void>((res) => {
      const t0 = performance.now();
      const f = (n: number) => {
        const k = (n - t0) / 4000;
        scrollTo(0, H * Math.min(k, 1));
        k < 1 ? requestAnimationFrame(f) : res();
      };
      requestAnimationFrame(f);
    });
    scrollTo(0, 0);
  });
  await page.waitForTimeout(1500);
  return page.evaluate(() => (window as any).__shifts.reduce((a: number, v: number) => a + v, 0));
}

test('lab: overflowX 0 @390 AND @1440 AFTER clicking Recompute (L-2)', async ({ page }) => {
  const errors = collectErrors(page);
  await page.goto('/lab?nolenis', { waitUntil: 'networkidle' });
  expect(await overflowX(page)).toBe(0);
  await page.getByTestId('ab-recompute').click();
  await expect(page.getByTestId('ab-recomputed')).toContainText('Treatment equals the control recompute');
  expect(await overflowX(page)).toBe(0);
  assertOnlyTunnelErrors(errors, '/lab after Recompute');
});

test('verify: overflowX 0 with steps rendered + receipt checked (L-1)', async ({ page }) => {
  const errors = collectErrors(page);
  await page.goto('/verify?round=12&nolenis', { waitUntil: 'networkidle' });
  await expect(page.getByTestId('verify-round-status')).toContainText('Round 12 finalized', { timeout: 30000 });
  await expect(page.getByTestId('verify-step-1-result')).toBeVisible({ timeout: 30000 });
  expect(await overflowX(page)).toBe(0);
  await page.getByTestId('verify-receipt-textarea').fill(JSON.stringify({ version: 'astragal-receipt-v1', round: 12, value: `0x${'ab'.repeat(32)}` }));
  await page.getByTestId('verify-receipt-check').click();
  await expect(page.getByTestId('verify-receipt-result')).toContainText('Valid JSON');
  await expect(page.getByTestId('verify-receipt-result')).toContainText('sha256(pasted text)');
  expect(await overflowX(page)).toBe(0);
  assertOnlyTunnelErrors(errors, '/verify exercised');
});

test('add: overflowX 0 after keygen (backup line is a long ag1: token)', async ({ page }) => {
  const errors = collectErrors(page);
  await page.goto('/add?nolenis', { waitUntil: 'networkidle' });
  await page.getByTestId('add-create-key').click();
  await expect(page.getByText(/Backup — store it somewhere safe/)).toBeVisible({ timeout: 15000 });
  expect(await overflowX(page)).toBe(0);
  assertOnlyTunnelErrors(errors, '/add after keygen');
});

test('broken: overflowX 0 after peek + scan', async ({ page }) => {
  const errors = collectErrors(page);
  await page.goto('/broken?nolenis', { waitUntil: 'networkidle' });
  await page.getByTestId('broken-peek-run').click();
  await expect(page.getByTestId('broken-peek-result')).not.toBeEmpty({ timeout: 60000 });
  expect(await overflowX(page)).toBe(0);
  await page.getByTestId('broken-scan-run').click();
  await expect(page.getByTestId('broken-scan-row-outsideC-vegas')).toContainText(/BLOCKHASH ×|Failed:/, { timeout: 60000 });
  expect(await overflowX(page)).toBe(0);
  assertOnlyTunnelErrors(errors, '/broken exercised');
});

test('judges: overflowX 0 after Run', async ({ page }) => {
  const errors = collectErrors(page);
  await page.goto('/judges?nolenis', { waitUntil: 'networkidle' });
  await page.getByTestId('judges-run-1').click();
  await expect(page.getByTestId('judges-run-1').locator('xpath=ancestor::li[1]')).toContainText(/LIVE|PARTIAL|PASS|FAIL|NOT RUN|Could not read/, { timeout: 60000 });
  expect(await overflowX(page)).toBe(0);
  assertOnlyTunnelErrors(errors, '/judges after Run');
});

test('roll + compare: overflowX 0 on plain load', async ({ page }) => {
  const errors = collectErrors(page);
  for (const path of ['/', '/compare']) {
    await page.goto(`${path}?nolenis`, { waitUntil: 'networkidle' });
    expect(await overflowX(page), `overflow on ${path}`).toBe(0);
  }
  assertOnlyTunnelErrors(errors, '/ + /compare');
});

for (const path of ['/', '/lab', '/verify', '/broken', '/judges', '/compare', '/add']) {
  test(`CLS < 0.1 on ${path} (post-settle)`, async ({ page }) => {
    await clsAfterSettle(page);
    await page.goto(`${path}?nolenis`, { waitUntil: 'networkidle' });
    const cls = await readCls(page);
    expect(cls, `CLS on ${path} is ${cls}`).toBeLessThan(0.1);
  });
}
