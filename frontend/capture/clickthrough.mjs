// Click-through verification — user standing UX rule (2026-11-29): NO
// LOADING on navigation. Clicks every route (desktop nav + Proof submenu +
// footer, mobile tab bar + sheet), the LIVE/LAB toggle and the /add tabs,
// and samples the page for the word "Loading" at +0/+100/+300 ms after
// every click, recording click-to-h1 milliseconds. Also cold deep-links
// /judges with no idle preload yet. Records video evidence to
// evidence/clickthrough-{desktop,mobile}.webm and a JSON log to
// evidence/clickthrough.json. Run from frontend/ against the preview:
//   npm run preview -- --host 127.0.0.1 --port 4174 --strictPort
//   node capture/clickthrough.mjs
import { chromium } from '@playwright/test';
import { writeFileSync } from 'node:fs';

const PREVIEW = 'http://127.0.0.1:4174';
const log = [];

async function sampleLoading(page, label) {
  for (const delay of [0, 100, 300]) {
    if (delay) await page.waitForTimeout(delay);
    const text = await page.evaluate(() => document.body.innerText || '');
    const hit = text.includes('Loading');
    log.push({ label, delay, loading: hit });
    if (hit) throw new Error(`"Loading" visible: ${label} at +${delay}ms`);
  }
}

async function clickAndCheck(page, testid, urlRe, h1) {
  await page.getByTestId(testid).click();
  // Time the SITE's switch cost only (URL change -> h1 visible), not
  // Playwright's own click-actionability wait — a real user's click is
  // instant; the render after navigation is what must be instant.
  const tNav = Date.now();
  await expectUrl(page, urlRe);
  const urlMs = Date.now() - tNav;
  const h1el = page.locator('h1', { hasText: h1 }).first();
  await h1el.waitFor({ state: 'visible', timeout: 5000 });
  const ms = Date.now() - tNav;
  log.push({ click: testid, url: urlRe.toString(), urlMs, h1VisibleMs: ms });
  if (ms > 500) throw new Error(`slow switch: ${testid} took ${ms}ms from click to h1`);
  await sampleLoading(page, testid);
}

async function expectUrl(page, re) {
  await page.waitForFunction((r) => new RegExp(r).test(location.pathname + location.search), re.source, { timeout: 5000 });
}

async function runDesktop() {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({
    viewport: { width: 1280, height: 800 },
    recordVideo: { dir: 'evidence/', size: { width: 1280, height: 800 } },
  });
  const page = await ctx.newPage();
  await page.goto(`${PREVIEW}/?nolenis`, { waitUntil: 'networkidle' });
  await page.waitForSelector('h1', { timeout: 15000 });
  await page.waitForTimeout(3000); // idle preload finishes
  await clickAndCheck(page, 'nav-add', /\/add$/, 'Add your randomness');
  await clickAndCheck(page, 'nav-verify', /\/verify$/, 'Verify a round');
  await clickAndCheck(page, 'nav-broken', /\/broken$/, 'Broken randomness on QoreChain');
  await page.getByTestId('nav-proof').click();
  await clickAndCheck(page, 'nav-proof-for-judges', /\/judges$/, 'For judges');
  await page.getByTestId('nav-proof').click();
  await clickAndCheck(page, 'nav-proof-lab', /\/lab$/, 'Lab');
  await page.getByTestId('nav-proof').click();
  await clickAndCheck(page, 'nav-proof-compare', /\/compare$/, 'Compare');
  // Brand link back home (footer "Roll" has no testid; brand is the same route).
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await clickAndCheck(page, 'nav-brand', /^\/$/, 'Roll the beacon.');
  // LIVE/LAB toggle + /add tabs switch instantly (state, no navigation).
  await page.getByTestId('roll-tab-lab').click();
  await page.waitForTimeout(50);
  await sampleLoading(page, 'roll-tab-lab');
  await page.getByTestId('roll-tab-live').click();
  await page.waitForTimeout(50);
  await sampleLoading(page, 'roll-tab-live');
  await page.goto(`${PREVIEW}/add?nolenis`, { waitUntil: 'networkidle' });
  await page.getByTestId('add-tab-anchor').click();
  await page.getByTestId('add-tab-keeper').click();
  await page.getByTestId('add-tab-guest').click();
  await sampleLoading(page, 'add-tabs');
  // Cold deep link: fresh page, no idle preload yet.
  const cold = await ctx.newPage();
  await cold.goto(`${PREVIEW}/judges?nolenis`, { waitUntil: 'domcontentloaded' });
  for (let i = 0; i < 10; i++) {
    const text = await cold.evaluate(() => document.body.innerText || '');
    if (text.includes('Loading')) throw new Error('"Loading" visible on cold /judges deep link');
    await cold.waitForTimeout(100);
  }
  await cold.locator('h1', { hasText: 'For judges' }).waitFor({ state: 'visible', timeout: 5000 });
  log.push({ coldDeepLink: '/judges', loading: false });
  // saveAs() waits for the page/context to close — capture the video
  // object, close first, THEN save (calling saveAs before close deadlocks).
  const video = page.video();
  await ctx.close();
  await video.saveAs('evidence/clickthrough-desktop.webm');
  await browser.close();
}

async function runMobile() {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({
    viewport: { width: 390, height: 844 },
    recordVideo: { dir: 'evidence/', size: { width: 390, height: 844 } },
  });
  const page = await ctx.newPage();
  await page.goto(`${PREVIEW}/?nolenis`, { waitUntil: 'networkidle' });
  await page.waitForSelector('h1', { timeout: 15000 });
  await page.waitForTimeout(3000); // idle preload finishes
  await clickAndCheck(page, 'tabbar-add', /\/add$/, 'Add your randomness');
  await clickAndCheck(page, 'tabbar-verify', /\/verify$/, 'Verify a round');
  await clickAndCheck(page, 'tabbar-broken', /\/broken$/, 'Broken randomness on QoreChain');
  await clickAndCheck(page, 'tabbar-proof', /\/judges$/, 'For judges');
  // Sheet menu links.
  await page.getByTestId('nav-menu').click();
  await page.waitForTimeout(900);
  await clickAndCheck(page, 'nav-sheet-lab', /\/lab$/, 'Lab');
  await page.getByTestId('nav-menu').click();
  await page.waitForTimeout(900);
  await clickAndCheck(page, 'nav-sheet-compare', /\/compare$/, 'Compare');
  await page.getByTestId('tabbar-roll').click();
  await expectUrl(page, /^\/$/);
  await page.getByTestId('roll-tab-lab').click();
  await page.waitForTimeout(50);
  await sampleLoading(page, 'mobile-roll-tab-lab');
  const video = page.video();
  await ctx.close();
  await video.saveAs('evidence/clickthrough-mobile.webm');
  await browser.close();
}

await runDesktop();
await runMobile();
writeFileSync('evidence/clickthrough.json', JSON.stringify(log, null, 2));
const slow = log.filter((e) => e.h1VisibleMs !== undefined).map((e) => `${e.click}:${e.h1VisibleMs}ms`);
console.log('CLICKTHROUGH PASSED — zero "Loading" samples, switches:', slow.join(' '));
