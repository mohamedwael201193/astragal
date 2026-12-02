import { expect, test } from '@playwright/test';

// /account reads the chain only (pqcKeyStatus, eth_getLogs on the core, the
// views round tuple). No server, no wallet.
test('account: a mistyped qor1 address is refused by its checksum', async ({ page }) => {
  await page.goto('/account', { waitUntil: 'networkidle' });
  await page.getByTestId('acct-input').fill('qor1m9rrmauflh7lkgh2fnpp3q5ggs7vlkf6xz76j7');
  await page.getByTestId('acct-run').click();
  await expect(page.getByTestId('acct-input-err')).toContainText('checksum');
});

test('account: the QoreX sample passes the core gate and lists its rounds with recompute links', async ({ page }) => {
  test.setTimeout(150_000);
  await page.goto('/account', { waitUntil: 'networkidle' });
  await page.getByTestId('acct-sample-0').click();
  await expect(page.getByTestId('acct-gate')).toContainText('Core gate: PASS', { timeout: 30_000 });
  await expect(page.getByTestId('acct-progress')).toBeVisible();
  await expect(page.getByTestId('acct-summary')).toContainText(/Revealed or reconstructed in \d+ of \d+ round/, { timeout: 120_000 });
  const rows = page.locator('[data-testid=acct-rounds] li');
  expect(await rows.count()).toBeGreaterThanOrEqual(3);
  await expect(page.locator('[data-testid=acct-rounds]')).toContainText('Round 69');
  await expect(page.locator('[data-testid=acct-rounds] a[href="/verify?round=69"]')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
});

test('account: ?a= deep link runs the check on load', async ({ page }) => {
  test.setTimeout(150_000);
  await page.goto('/account?a=0x00631C02180B765846C1be71E1B58Bf5AC92688c', { waitUntil: 'networkidle' });
  await expect(page.getByTestId('acct-input')).toHaveValue('0x00631C02180B765846C1be71E1B58Bf5AC92688c');
  await expect(page.getByTestId('acct-found')).toBeVisible({ timeout: 120_000 });
});
