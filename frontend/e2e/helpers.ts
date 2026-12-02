import { expect, type Page } from '@playwright/test';

/**
 * Navigate and wait for the page to be usable.
 *
 * Almost every route keeps a live poll (block number every 6 s, latest
 * round every 10 s, via RouteMast / the home beacon). Playwright's
 * `networkidle` waits for 500 ms with no connections, so those polls
 * make `goto({ waitUntil: 'networkidle' })` hang until the test timeout
 * whenever an in-flight read overlaps the next tick — which is common
 * when the API or the Diana RPC is slow. Tests therefore wait for the
 * heading (always in the first paint) and give the first API paint a
 * short, best-effort quiet window that is allowed to time out.
 */
export async function gotoReady(page: Page, path: string): Promise<void> {
  await page.goto(path, { waitUntil: 'load' });
  await expect(page.locator('h1').first()).toBeVisible({ timeout: 15_000 });
  await page.waitForLoadState('networkidle', { timeout: 5_000 }).catch(() => undefined);
}
