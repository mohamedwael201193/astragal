import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: './e2e',
  timeout: 60_000,
  expect: { timeout: 10_000 },
  fullyParallel: true,
  reporter: [['list']],
  use: { baseURL: process.env.PROTO_URL || 'http://127.0.0.1:4174', trace: 'on-first-retry' },
  webServer: {
    command: 'npm run preview -- --host 127.0.0.1 --port 4174 --strictPort',
    url: 'http://127.0.0.1:4174/',
    // NEVER reuse an existing server: port 4173 belongs to a sibling
    // project's preview server, and reusing it silently tests the WRONG
    // app (22 bogus failures, 2026-11-29). Fail loudly instead.
    reuseExistingServer: false,
    timeout: 60_000,
  },
  projects: [
    { name: 'chromium-390', use: { ...devices['Pixel 7'], viewport: { width: 390, height: 844 } } },
    { name: 'chromium-1440', use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } } },
    { name: 'webkit-390', use: { ...devices['iPhone 14'], viewport: { width: 390, height: 844 } } },
    { name: 'webkit-1440', use: { ...devices['Desktop Safari'], viewport: { width: 1440, height: 900 } } },
  ],
});
