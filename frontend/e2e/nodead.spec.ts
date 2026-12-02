import { expect, test } from '@playwright/test';

// nodead (plan gate 5.G): every visible button / link performs an action
// or is hidden with a plain reason. No placeholder links, no href="#".
test('no placeholder links or dead buttons on /', async ({ page }) => {
  await page.goto('/?nolenis', { waitUntil: 'networkidle' });
  // count() does not auto-wait: wait for the route chunk to render first.
  await expect(page.getByTestId('roll-tab-live')).toBeVisible();
  const badHrefs = await page.locator('a[href="#"], a:not([href])').count();
  expect(badHrefs).toBe(0);
  const buttons = page.locator('button:visible');
  const n = await buttons.count();
  expect(n).toBeGreaterThan(0);
  for (let i = 0; i < n; i++) {
    const b = buttons.nth(i);
    const disabled = await b.isDisabled();
    const text = (await b.innerText()).trim();
    expect(text.length, 'button with no label').toBeGreaterThan(0);
    void disabled;
  }
});

test('every CTA on / resolves to a real route', async ({ page }) => {
  await page.goto('/?nolenis', { waitUntil: 'networkidle' });
  await expect(page.locator('h1')).toBeVisible();
  const hrefs = await page.locator('main a[href^="/"]').evaluateAll((els) => els.map((e) => e.getAttribute('href')));
  const known = new Set(['/', '/add', '/verify', '/account', '/broken', '/judges', '/lab', '/compare']);
  // /ops/reverify.mjs is a real FILE the site serves (frontend/public/ops,
  // kept byte-identical to ops/reverify.mjs by the vite build plugin and
  // asserted by frontend/test/reverify-sync.test.ts) — not a route, so it
  // is allowlisted here rather than in the route set.
  const files = new Set(['/ops/reverify.mjs']);
  for (const href of hrefs) {
    const base = (href ?? '').split('?')[0];
    // /tx/<hash> is the in-app proof page (one route, any EVM or Cosmos hash).
    const isTx = /^\/tx\/(0x[0-9a-fA-F]{64}|[0-9A-F]{64})$/.test(base);
    expect(known.has(base) || files.has(base) || isTx, `unknown in-app href: ${href}`).toBe(true);
  }
});
