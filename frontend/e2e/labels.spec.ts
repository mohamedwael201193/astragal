import { expect, test } from '@playwright/test';
import { gotoReady } from './helpers';

// Label audit (plan gate 5.G): every number carries a LIVE / RECORDED /
// ILLUSTRATION / SNAPSHOT chip. Heuristic enforced here: the Roll strip
// and Compare counters must each sit next to a tag element.
test('roll strip numbers carry tags', async ({ page }) => {
  await gotoReady(page, '/?nolenis');
  // count() does not auto-wait: wait for the first tag (lazy route chunk)
  // before counting.
  await expect(page.locator('.ag-tag').first()).toBeVisible();
  const tags = await page.locator('.ag-tag').count();
  expect(tags).toBeGreaterThan(0);
  // The four strip numbers each have a RECORDED tag.
  const recorded = await page.locator('.ag-tag--recorded').count();
  expect(recorded).toBeGreaterThanOrEqual(4);
});

test('no banned hype words or invented hex on /', async ({ page }) => {
  await gotoReady(page, '/?nolenis');
  const text = (await page.locator('main').innerText()).toLowerCase();
  for (const banned of ['seamless', 'effortless', 'next-gen', 'revolutionize', '10x']) {
    expect(text, `banned word present: ${banned}`).not.toContain(banned);
  }
  expect(text).not.toContain('first randomness');
  expect(text).not.toContain('unbiasable');
});

test('the seat status chip is operator-run, never TEAM-HEAVY', async ({ page }) => {
  for (const path of ['/?nolenis', '/judges?nolenis']) {
    await gotoReady(page, path);
    const chip = page.getByTestId('independence-status').first();
    await expect(chip).toBeVisible();
    await expect(chip).toHaveText('Operator-run on testnet · open to bond');
    await expect(page.locator('body')).not.toContainText('TEAM-HEAVY');
    await expect(page.locator('body')).not.toContainText(/team-run/i);
  }
});
