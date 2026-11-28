import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

// Vitest must NOT collect the Playwright specs in e2e/ (they run under
// `npx playwright test` against the preview server, not under vitest).
export default defineConfig({
  plugins: [react()],
  test: {
    include: ['test/**/*.test.ts'],
    exclude: ['e2e/**', 'node_modules/**', 'dist/**'],
  },
});
