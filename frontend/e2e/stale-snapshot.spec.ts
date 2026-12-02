import { expect, test } from '@playwright/test';
import { gotoReady } from './helpers';

/**
 * Regression: with rounds.json older than the live chain, Roll and Judges
 * crashed and rendered a blank page. Every route must mount real content and
 * throw no page error. Run against a build made with the rounds sync off
 * (ASTRAGAL_API_URL pointing nowhere) so the snapshot is stale, as in prod.
 */
const ROUTES = ['/', '/judges', '/add', '/verify', '/broken', '/lab', '/compare'];

for (const route of ROUTES) {
  test(`route ${route} mounts with a stale snapshot`, async ({ page }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (e) => pageErrors.push(String(e)));
    await gotoReady(page, `${route}?nolenis`);
    await page.waitForTimeout(3000);
    const len = await page.evaluate(() => document.getElementById('root')?.innerHTML.length ?? 0);
    expect(len, `${route} rendered an empty root`).toBeGreaterThan(2000);
    expect(pageErrors, `${route} page errors`).toEqual([]);
  });
}
