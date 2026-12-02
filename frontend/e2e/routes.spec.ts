import { expect, test } from '@playwright/test';
import { gotoReady } from './helpers';

// Routing: every Spec 5.2 route resolves directly; no /app, /raffle, /seats.
const ROUTES: Array<[string, string]> = [
  ['/', 'Roll the beacon'],
  ['/add', 'Add your randomness'],
  ['/verify', 'Verify a round'],
  ['/account', 'Is my entropy in the beacon?'],
  ['/broken', 'Broken randomness'],
  ['/judges', 'For judges'],
  ['/lab', 'Lab'],
  ['/compare', 'Compare'],
];

for (const [path, heading] of ROUTES) {
  test(`route ${path} renders`, async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    page.on('console', (m) => {
      if (m.type() === 'error') errors.push(m.text());
    });
    await gotoReady(page, path);
    await expect(page.locator('h1').first()).toContainText(heading.split(' ')[0]);
    // The live-chain fetch on /, /add, /judges fails in THIS VM only — the
    // browser tunnel blocks evm-testnet.qore.host (Node reaches it fine,
    // the reviewer's env reaches it). The app handles it with the honest-error
    // path, but the browser still logs the failed fetch; tolerate exactly
    // that message, nothing else.
    const real = errors.filter((e) => !e.includes('ERR_TUNNEL_CONNECTION_FAILED'));
    expect(real, `console/page errors on ${path}: ${real.join(' | ')}`).toEqual([]);
  });
}

test('unknown route renders 404, not a crash', async ({ page }) => {
  await gotoReady(page, '/no-such-page');
  await expect(page.locator('h1')).toContainText('No bone here');
});

test('no /app, /raffle or /seats route exists', async ({ page }) => {
  for (const path of ['/app', '/raffle', '/seats']) {
    await gotoReady(page, path);
    await expect(page.locator('h1')).toContainText('No bone here');
  }
});

test('no horizontal overflow at 390px on /', async ({ page }) => {
  await gotoReady(page, '/?nolenis');
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBe(0);
});
