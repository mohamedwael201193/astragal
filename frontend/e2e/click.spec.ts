import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';

// lab.json via fs, not a JSON import: Playwright's ESM loader rejects
// bare JSON imports ("needs an import attribute of type: json").
const labJson = JSON.parse(
  readFileSync(new URL('../src/data/lab.json', import.meta.url), 'utf-8'),
) as { faultRound: number; controlRound: number; rows: unknown[] };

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

test('roll: hero fits one screen — CTAs + mosaic above the fold (H-2)', async ({ page }) => {
  // Judge 2 #4 H-2: CTAs were below the fold at both widths (desktop CTA
  // bottom 1287 > 800px; mobile 1236 > 844px). The hero must fit ONE
  // screen: the lowest CTA bottom and the FateField canvas bottom both sit
  // inside the viewport, at 1280x800 desktop and 390x844 mobile.
  // Judge 2 #5 item 7 sub-finding: at 390px the fixed tab bar covered the
  // bottom ~22px of the second hero CTA at first paint — so on mobile the
  // CTAs must also clear the tab bar's top edge, not just the viewport.
  for (const vp of [{ width: 1280, height: 800 }, { width: 390, height: 844 }]) {
    await page.setViewportSize(vp);
    await page.goto('/?nolenis', { waitUntil: 'networkidle' });
    await page.waitForSelector('h1', { timeout: 15000 });
    await page.waitForTimeout(400);
    const boxes = await page.evaluate(() => {
      const b = (el: Element | null) => (el ? el.getBoundingClientRect().bottom : -1);
      const t = (el: Element | null) => (el ? el.getBoundingClientRect().top : -1);
      return {
        add: b(document.querySelector('[data-testid="roll-hero-add"]')),
        verify: b(document.querySelector('[data-testid="roll-hero-verify"]')),
        mosaic: b(document.querySelector('[aria-label^="96 bytes"]')),
        tabbarTop: t(document.querySelector('.ag-tabbar')),
      };
    });
    expect(Math.max(boxes.add, boxes.verify)).toBeLessThanOrEqual(vp.height);
    expect(boxes.mosaic).toBeGreaterThan(0);
    expect(boxes.mosaic).toBeLessThanOrEqual(vp.height);
    if (vp.width === 390) {
      expect(boxes.tabbarTop).toBeGreaterThan(0);
      expect(Math.max(boxes.add, boxes.verify)).toBeLessThanOrEqual(boxes.tabbarTop - 8);
    }
  }
});

test('nav: route switches never show a loading state (instant navigation)', async ({ page }) => {
  // User standing UX rule (2026-11-29): NO LOADING on navigation. Every
  // lazy chunk is preloaded at idle + on hover/focus intent, and the
  // Suspense fallback is null — so switching routes must render the target
  // page immediately with no "Loading…" text at any sampled moment.
  await page.goto('/?nolenis', { waitUntil: 'networkidle' });
  await page.waitForSelector('h1', { timeout: 15000 });
  await page.waitForTimeout(3000); // let the idle preload finish
  const noLoading = async () => {
    const text = await page.evaluate(() => document.body.innerText || '');
    expect(text).not.toContain('Loading');
  };
  // Mobile renders the tab bar + menu sheet INSTEAD of the desktop links
  // (Nav renders one chrome per breakpoint — nav-add etc. do not exist in
  // the DOM below 900px), so the test uses the viewport's own controls.
  const isMobile = (page.viewportSize()?.width ?? 1280) < 900;
  const steps: Array<[string, string, RegExp]> = isMobile
    ? [
        ['tabbar-add', 'Add your randomness', /\/add$/],
        ['tabbar-verify', 'Verify a round', /\/verify$/],
        ['tabbar-broken', 'Broken randomness on QoreChain', /\/broken$/],
      ]
    : [
        ['nav-add', 'Add your randomness', /\/add$/],
        ['nav-verify', 'Verify a round', /\/verify$/],
        ['nav-broken', 'Broken randomness on QoreChain', /\/broken$/],
      ];
  for (const [testid, h1, url] of steps) {
    await page.getByTestId(testid).click();
    await expect(page).toHaveURL(url);
    await expect(page.locator('h1', { hasText: h1 }).first()).toBeVisible();
    await noLoading();
  }
  // Proof submenu: judges, lab, compare. (The submenu closes on every
  // navigation, so each iteration re-opens it first.) On mobile the Proof
  // tab goes straight to /judges and Lab/Compare live in the menu sheet.
  if (isMobile) {
    await page.getByTestId('tabbar-proof').click();
    await expect(page).toHaveURL(/\/judges$/);
    await expect(page.locator('h1', { hasText: 'For judges — 60 seconds' }).first()).toBeVisible();
    await noLoading();
    for (const [testid, h1, url] of [
      ['nav-sheet-lab', 'Lab', /\/lab$/],
      ['nav-sheet-compare', 'Compare', /\/compare$/],
    ] as Array<[string, string, RegExp]>) {
      await page.getByTestId('nav-menu').click();
      await page.getByTestId(testid).click();
      await expect(page).toHaveURL(url);
      await expect(page.locator('h1', { hasText: h1 }).first()).toBeVisible();
      await noLoading();
    }
  } else {
    for (const [testid, h1, url] of [
      ['nav-proof-for-judges', 'For judges — 60 seconds', /\/judges$/],
      ['nav-proof-lab', 'Lab', /\/lab$/],
      ['nav-proof-compare', 'Compare', /\/compare$/],
    ] as Array<[string, string, RegExp]>) {
      await page.getByTestId('nav-proof').click();
      await page.getByTestId(testid).click();
      await expect(page).toHaveURL(url);
      await expect(page.locator('h1', { hasText: h1 }).first()).toBeVisible();
      await noLoading();
    }
  }
  // LIVE/LAB toggle + /add tabs switch instantly (state, no navigation).
  await page.goto('/?nolenis', { waitUntil: 'networkidle' });
  await page.getByTestId('roll-tab-lab').click();
  await expect(page.getByTestId('roll-tab-lab')).toHaveAttribute('aria-selected', 'true');
  await noLoading();
  await page.goto('/add?nolenis', { waitUntil: 'networkidle' });
  await page.getByTestId('add-tab-anchor').click();
  await page.getByTestId('add-tab-keeper').click();
  await noLoading();
});

test('nav: cold deep link to /judges shows no loading state', async ({ page }) => {
  // Fresh page, no idle preload yet: the chunk still fetches, but the
  // fallback is null — the word "Loading" must never appear.
  await page.goto('/judges?nolenis', { waitUntil: 'domcontentloaded' });
  for (let i = 0; i < 10; i++) {
    const text = await page.evaluate(() => document.body.innerText || '');
    expect(text).not.toContain('Loading');
    await page.waitForTimeout(100);
  }
  await expect(page.locator('h1', { hasText: 'For judges — 60 seconds' })).toBeVisible();
});

test('roll: ticker pause stops the marquees so the links can be tapped (C-34)', async ({ page }) => {  await page.goto('/?nolenis', { waitUntil: 'networkidle' });
  await page.waitForSelector('h1', { timeout: 15000 });
  const btn = page.getByTestId('roll-marquee-pause');
  await expect(btn).toHaveText('Pause the tickers');
  await btn.click();
  await expect(btn).toHaveText('Resume the tickers');
  const state = await page.evaluate(() => {
    const t = document.querySelector('.ag-marquee__track') as HTMLElement | null;
    return t ? getComputedStyle(t).animationPlayState : 'missing';
  });
  expect(state).toBe('paused');
  await btn.click();
  await expect(btn).toHaveText('Pause the tickers');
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

test('add: disabled buttons look disabled (R5-3)', async ({ page }) => {
  await page.goto('/add?nolenis', { waitUntil: 'networkidle' });
  // Fresh profile: no key yet, so both buttons are disabled — and they
  // must LOOK disabled (muted fill, reduced opacity, not-allowed cursor),
  // not pixel-identical to the enabled primary CTA.
  const disabled = await page.getByTestId('add-check-registration').evaluate((el) => {
    const cs = getComputedStyle(el);
    return { bg: cs.backgroundColor, opacity: cs.opacity, cursor: cs.cursor };
  });
  const preview = await page.getByTestId('add-preview-review').evaluate((el) => {
    const cs = getComputedStyle(el);
    return { bg: cs.backgroundColor, opacity: cs.opacity, cursor: cs.cursor };
  });
  const enabled = await page.getByTestId('add-create-key').evaluate((el) => {
    const cs = getComputedStyle(el);
    return { bg: cs.backgroundColor, opacity: cs.opacity, cursor: cs.cursor };
  });
  expect(disabled.opacity).toBe('0.6');
  expect(disabled.cursor).toBe('not-allowed');
  expect(disabled.bg).not.toBe(enabled.bg);
  expect(preview.opacity).toBe('0.6');
  expect(preview.cursor).toBe('not-allowed');
  expect(preview.bg).not.toBe(enabled.bg);
  expect(enabled.cursor).toBe('pointer');
  // The selected Guest tab carries the primary fill; the unselected tabs do not.
  const guestBg = await page.getByTestId('add-tab-guest').evaluate((el) => getComputedStyle(el).backgroundColor);
  const anchorBg = await page.getByTestId('add-tab-anchor').evaluate((el) => getComputedStyle(el).backgroundColor);
  expect(guestBg).toBe(enabled.bg);
  expect(anchorBg).not.toBe(guestBg);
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

test('add: check registration reads the live registry', async ({ page }) => {
  await page.goto('/add?nolenis', { waitUntil: 'networkidle' });
  await page.getByTestId('add-create-key').click();
  await page.getByTestId('add-check-registration').click();
  // Live eth_call to the KeeperRegistry, or the honest error if the RPC
  // is unreachable — never the old "Registry not deployed yet".
  await expect(page.getByRole('status')).toContainText(/Registry live — 4 of 5 seats occupied|Could not read the registry/, { timeout: 30000 });
  await expect(page.getByRole('status')).not.toContainText('not deployed');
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
  // R5-2: round 12 IS finalized — the page must say so and run steps 1–6
  // against its recorded data (never "has not finalized" / "NOT RUN").
  await expect(page.getByTestId('verify-round-status')).toContainText('Round 12 finalized');
  await expect(page.getByTestId('verify-round-status')).toContainText('0x67f2…8fc2');
  await expect(page.getByTestId('verify-drand-status')).toContainText(/Latest evmnet round|Could not fetch/, { timeout: 30000 });
  await expect(page.getByTestId('verify-step-1')).toContainText(/Recorded deployment|PARTIAL|Could not read the chain/);
  await expect(page.getByTestId('verify-step-2')).toContainText('PASS');
  await expect(page.getByTestId('verify-step-2')).toContainText('Guest commit');
  await expect(page.getByTestId('verify-step-3')).toContainText('PASS');
  await expect(page.getByTestId('verify-step-3')).toContainText('recompute == treatment');
  await expect(page.getByTestId('verify-step-5')).toContainText('PASS');
  await expect(page.getByTestId('verify-step-5')).toContainText('4 ack txs recorded');
  await expect(page.getByTestId('verify-step-6')).toContainText(/Recomputed in this browser|LIVE — round 12 value|Could not read the chain/);
  await expect(page.getByText(/derives throw/)).toBeVisible();
});

test('verify: ?round=N deep link fills the input and runs the recompute', async ({ page }) => {
  await page.goto('/verify?round=12&nolenis', { waitUntil: 'networkidle' });
  await expect(page.getByTestId('verify-round-input')).toHaveValue('12');
  await expect(page.getByTestId('verify-round-status')).toContainText('Round 12 finalized');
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

test('judges: Run buttons read live where possible; the rest report NOT RUN with a reason', async ({ page }) => {
  test.setTimeout(120000);
  await page.goto('/judges?nolenis', { waitUntil: 'networkidle' });
  await expect(page.getByRole('button', { name: 'Open a round' })).toHaveCount(0);
  await expect(page.getByTestId('judge-no-round')).toBeVisible();
  // Let the mount-time live-chain query settle before clicking: it changes
  // row content when it resolves/fails (in this VM the RPC is unreachable,
  // so it renders the honest error), and a click mid-shift lands on the
  // sticky nav / neighbouring card instead of the button. Scroll each
  // button to the viewport CENTRE first (the sticky nav covers anything
  // scrolled to the top edge), wait until its box is unchanged for a full
  // second, then click at its centre coordinates — Playwright's own
  // re-scroll re-races the shift, so the test drives the click point.
  await page.waitForTimeout(2500);
  const clickRun = async (id: number) => {
    const btn = page.getByTestId(`judges-run-${id}`);
    await btn.evaluate(async (el) => {
      el.scrollIntoView({ block: 'center' });
      const start = performance.now();
      let last = '';
      let stableSince = 0;
      for (;;) {
        const r = el.getBoundingClientRect();
        const key = `${r.x}|${r.y}|${r.width}|${r.height}`;
        const now = performance.now();
        if (key === last) {
          if (now - stableSince > 1000 || now - start > 10000) return;
        } else {
          last = key;
          stableSince = now;
        }
        await new Promise((res) => setTimeout(res, 100));
      }
    });
    const box = await btn.boundingBox();
    await page.mouse.click(box!.x + box!.width / 2, box!.y + box!.height / 2);
  };
  // Rows with real live reads (1: code presence, 3: round-2 value match,
  // 4: seat match, 9: /api/health, 10: /ops/reverify.mjs fetch) report a
  // live result or the honest RPC error — never the old "no LIVE
  // deployment yet".
  for (const id of [1, 3, 4, 9, 10]) {
    await clickRun(id);
    const row = page.getByTestId(`judges-run-${id}`).locator('xpath=ancestor::li[1]');
    await expect(row).toContainText(/LIVE|PARTIAL|PASS|FAIL|Could not read/, { timeout: 60000 });
    await expect(row).not.toContainText('no LIVE deployment yet');
  }
  // Rows with no live read yet report NOT RUN with the specific reason.
  for (const id of [2, 5, 6, 7, 8, 11, 12]) {
    await clickRun(id);
    await expect(page.getByTestId(`judges-run-${id}`).locator('xpath=ancestor::li[1]')).toContainText('NOT RUN');
  }
});

test('lab: A/B pair mined — pair copy matches lab.json, recompute works', async ({ page }) => {
  await page.goto('/lab?nolenis', { waitUntil: 'networkidle' });
  // J1-16 regression guard: the pair copy must match lab.json, so the next
  // pair swap is caught by the test instead of a judge re-read. The first
  // pair (9/11) survives only as the archived-pair note.
  await expect(page.getByText(`Fault round #${labJson.faultRound}`)).toBeVisible();
  await expect(page.getByText(`Control round #${labJson.controlRound}`)).toBeVisible();
  await expect(page.getByText(`Fault round ${labJson.faultRound} +`)).toBeVisible();
  await expect(page.getByText(`${labJson.rows.length} rows, every receipt`)).toBeVisible();
  await expect(page.getByText('The first pair')).toContainText('fault round 9 + control round 11');
  await expect(page.getByText('Pair ok:')).toBeVisible();
  await expect(page.getByTestId('ab-recompute')).toHaveCount(1);
  await page.getByTestId('ab-recompute').click();
  await expect(page.getByTestId('ab-recomputed')).toContainText('Treatment equals the control recompute');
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
