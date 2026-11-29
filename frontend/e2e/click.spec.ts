import { test, expect } from '@playwright/test';

// Click matrix (user order 2026-11-29): every route, every control,
// desktop AND mobile. A control passes when it does its real action and
// shows the result — or, where the live backend does not exist yet, shows
// the plain reason. It fails when it does nothing, hangs, or throws a
// page error. Live-network controls (drand, Diana RPC) assert EITHER the
// live result OR the honest error state, so the matrix is deterministic
// even if the network is down.

const isMobileProject = (name: string) => name.endsWith('-390');

test('nav desktop: Proof submenu opens and navigates', async ({ page }) => {
  test.skip(isMobileProject(test.info().project.name), 'desktop only');
  await page.goto('/?nolenis', { waitUntil: 'networkidle' });
  await page.getByTestId('nav-proof').click();
  await expect(page.getByTestId('nav-proof-lab')).toBeVisible();
  await page.getByTestId('nav-proof-lab').click();
  await expect(page).toHaveURL(/\/lab$/);
  await expect(page.locator('h1')).toContainText('Lab');
});

test('nav mobile: menu sheet opens, navigates, closes; tab bar works', async ({ page }) => {
  test.skip(!isMobileProject(test.info().project.name), 'mobile only');
  await page.goto('/?nolenis', { waitUntil: 'networkidle' });
  await page.getByTestId('nav-menu').click();
  await expect(page.getByTestId('nav-sheet-close')).toBeVisible();
  await page.getByTestId('nav-sheet-compare').click();
  await expect(page).toHaveURL(/\/compare$/);
  await expect(page.getByTestId('nav-sheet-close')).toHaveCount(0);
  await page.getByTestId('tabbar-verify').click();
  await expect(page).toHaveURL(/\/verify$/);
  await expect(page.locator('h1')).toContainText('Verify a round');
});

test('nav: brand and CTA navigate home / to /add', async ({ page }) => {
  await page.goto('/verify?nolenis', { waitUntil: 'networkidle' });
  await page.getByTestId('nav-brand').click();
  await expect(page).toHaveURL(/\/$/);
  if (!isMobileProject(test.info().project.name)) {
    await page.getByTestId('nav-cta').click();
    await expect(page).toHaveURL(/\/add$/);
  }
});

test('roll: LIVE/LAB tabs switch and hero CTAs navigate', async ({ page }) => {
  await page.goto('/?nolenis', { waitUntil: 'networkidle' });
  await page.getByTestId('roll-tab-lab').click();
  await expect(page.getByText('LAB: shortened windows')).toBeVisible();
  await page.getByTestId('roll-tab-live').click();
  await expect(page.getByText('LAB: shortened windows')).toHaveCount(0);
  await page.getByTestId('roll-hero-verify').click();
  await expect(page).toHaveURL(/\/verify$/);
  await page.goto('/?nolenis', { waitUntil: 'networkidle' });
  await page.getByTestId('roll-hero-add').click();
  await expect(page).toHaveURL(/\/add$/);
});

test('roll: round card CTAs navigate', async ({ page }) => {
  await page.goto('/?nolenis', { waitUntil: 'networkidle' });
  await page.getByTestId('roll-round-add').click();
  await expect(page).toHaveURL(/\/add$/);
  await page.goto('/?nolenis', { waitUntil: 'networkidle' });
  await page.getByTestId('roll-round-verify').click();
  await expect(page).toHaveURL(/\/verify$/);
});

test('add: tabs switch guest / anchor / keeper', async ({ page }) => {
  await page.goto('/add?nolenis', { waitUntil: 'networkidle' });
  await page.getByTestId('add-tab-anchor').click();
  await expect(page.getByText('node keeper/anchor.mjs claim --bond 1')).toBeVisible();
  await page.getByTestId('add-tab-keeper').click();
  await expect(page.getByText('Seat table')).toBeVisible();
  await page.getByTestId('add-tab-guest').click();
  await expect(page.getByText('1 · Key')).toBeVisible();
});

test('add: create key is real — secret stored, backup copyable', async ({ page }) => {
  // Clipboard permissions exist only in Chromium; WebKit has no such
  // permission (grantPermissions throws). The copy assertion below only
  // runs where the grant succeeded.
  let clipboardOk = false;
  try {
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
    clipboardOk = true;
  } catch {
    clipboardOk = false;
  }
  await page.goto('/add?nolenis', { waitUntil: 'networkidle' });
  await expect(page.getByTestId('add-check-registration')).toBeDisabled();
  await page.getByTestId('add-create-key').click();
  await expect(page.getByText(/Backup — store it somewhere safe/)).toBeVisible();
  const stored = await page.evaluate(() => localStorage.getItem('astragal:master:v1'));
  expect(stored).toMatch(/^[0-9a-f]{64}$/);
  await expect(page.getByTestId('add-check-registration')).toBeEnabled();
  await page.getByTestId('add-copy-backup').click();
  if (clipboardOk) await expect(page.getByTestId('add-copy-backup')).toContainText('Copied');
});

test('add: forget deletes the key from this browser (C-31)', async ({ page }) => {
  await page.goto('/add?nolenis', { waitUntil: 'networkidle' });
  await page.getByTestId('add-create-key').click();
  await expect(page.getByText(/Backup — store it somewhere safe/)).toBeVisible();
  await expect(page.getByText(/Stored in cleartext/)).toBeVisible();
  await page.getByTestId('add-forget-key').click();
  await expect(page.getByTestId('add-create-key')).toBeVisible();
  await expect(page.getByText(/Backup — store it somewhere safe/)).toHaveCount(0);
  const stored = await page.evaluate(() => localStorage.getItem('astragal:master:v1'));
  expect(stored).toBeNull();
  await expect(page.getByRole('status')).toContainText('Key forgotten');
});

test('add: check registration reports the honest status', async ({ page }) => {
  await page.goto('/add?nolenis', { waitUntil: 'networkidle' });
  await page.getByTestId('add-create-key').click();
  await page.getByTestId('add-check-registration').click();
  await expect(page.getByRole('status')).toContainText('Registry not deployed yet');
});

test('add: review sheet opens without a sign button and closes', async ({ page }) => {
  await page.goto('/add?nolenis', { waitUntil: 'networkidle' });
  await page.getByTestId('add-create-key').click();
  await page.getByTestId('add-preview-review').click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await expect(page.getByTestId('confirm-approve')).toHaveCount(0);
  await page.getByTestId('review-close').click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('verify: recompute runs the live drand mix or an honest error', async ({ page }) => {
  await page.goto('/verify?nolenis', { waitUntil: 'networkidle' });
  await page.getByTestId('verify-round-input').fill('12');
  await page.getByTestId('verify-recompute').click();
  await expect(page.getByTestId('verify-round-status')).toContainText('Round 12 has not finalized');
  await expect(page.getByTestId('verify-drand-status')).toContainText(/Latest evmnet round|Could not fetch/, { timeout: 30000 });
  await expect(page.getByTestId('verify-step-1')).toContainText('NOT RUN');
  await expect(page.getByText(/derives throw/)).toBeVisible();
});

test('verify: ?round=N deep link fills the input and runs the recompute', async ({ page }) => {
  await page.goto('/verify?round=12&nolenis', { waitUntil: 'networkidle' });
  await expect(page.getByTestId('verify-round-input')).toHaveValue('12');
  await expect(page.getByTestId('verify-round-status')).toContainText('Round 12 has not finalized');
  await expect(page.getByTestId('verify-drand-status')).toContainText(/Latest evmnet round|Could not fetch/, { timeout: 30000 });
});

test('verify: receipt check rejects bad JSON and reports good JSON', async ({ page }) => {
  await page.goto('/verify?nolenis', { waitUntil: 'networkidle' });
  await page.getByTestId('verify-receipt-textarea').fill('{nope');
  await page.getByTestId('verify-receipt-check').click();
  await expect(page.getByTestId('verify-receipt-result')).toContainText('Not valid JSON');
  await page.getByTestId('verify-receipt-textarea').fill(JSON.stringify({ version: 'astragal-receipt-v1', round: 12, value: `0x${'ab'.repeat(32)}` }));
  await page.getByTestId('verify-receipt-check').click();
  const result = page.getByTestId('verify-receipt-result');
  await expect(result).toContainText('Valid JSON');
  await expect(result).toContainText('sha256(pasted text)');
});

test('broken: peek eth_call runs live or an honest error', async ({ page }) => {
  await page.goto('/broken?nolenis', { waitUntil: 'networkidle' });
  await page.getByTestId('broken-peek-run').click();
  await expect(page.getByTestId('broken-peek-result')).toContainText(/peek\(\) just now|eth_call failed/, { timeout: 30000 });
});

test('broken: opcode scan runs live or an honest error per row', async ({ page }) => {
  test.setTimeout(90000);
  await page.goto('/broken?nolenis', { waitUntil: 'networkidle' });
  await page.getByTestId('broken-scan-run').click();
  await expect(page.getByTestId('broken-scan-run')).toContainText('Re-run the scan', { timeout: 60000 });
  for (const row of ['outsideC-vegas', 'quantum-flip', 'qorewitness-anchorregistry-v4', 'peal-sealed-auction', 'steward']) {
    await expect(page.getByTestId(`broken-scan-row-${row}`)).toContainText(/BLOCKHASH ×|Failed:/);
  }
});

test('judges: all 12 Run buttons report NOT RUN; no dead Open-a-round button', async ({ page }) => {
  await page.goto('/judges?nolenis', { waitUntil: 'networkidle' });
  await expect(page.getByRole('button', { name: 'Open a round' })).toHaveCount(0);
  await expect(page.getByTestId('judge-no-round')).toBeVisible();
  for (let id = 1; id <= 12; id++) {
    await page.getByTestId(`judges-run-${id}`).click();
    await expect(page.getByTestId(`judges-run-${id}`).locator('xpath=ancestor::li[1]')).toContainText('NOT RUN');
  }
});

test('lab: A/B empty state, no dead controls', async ({ page }) => {
  await page.goto('/lab?nolenis', { waitUntil: 'networkidle' });
  await expect(page.getByText('A/B fault demo — no LIVE fault round yet')).toBeVisible();
  await expect(page.locator('main button')).toHaveCount(0);
});

test('compare: counters render, no buttons on the page', async ({ page }) => {
  await page.goto('/compare?nolenis', { waitUntil: 'networkidle' });
  await expect(page.getByText('OutsideB house — requestCount()')).toBeVisible();
  await expect(page.locator('main button')).toHaveCount(0);
});

test('no page has an Open-a-round button', async ({ page }) => {
  for (const route of ['/', '/add', '/verify', '/broken', '/judges', '/lab', '/compare']) {
    await page.goto(`${route}?nolenis`, { waitUntil: 'networkidle' });
    await expect(page.getByRole('button', { name: /open a round/i })).toHaveCount(0);
  }
});

test('unknown route renders the 404 page with a working home link', async ({ page }) => {
  await page.goto('/nope?nolenis', { waitUntil: 'networkidle' });
  await expect(page.locator('h1')).toContainText('No bone here.');
  await page.getByRole('link', { name: 'Roll the beacon' }).click();
  await expect(page).toHaveURL(/\/$/);
});
