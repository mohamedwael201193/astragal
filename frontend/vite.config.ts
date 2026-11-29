import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Astragal prototype. No test-mode stub exists in this codebase at all:
// the Playwright specs use route interception against the preview server.
export default defineConfig({
  plugins: [react()],
  server: { port: 5180 },
  preview: { port: 4174 },
  build: {
    sourcemap: false,
    target: 'es2022',
    /* C-1: Vite inlines small font files as data:font/woff2 in the CSS,
       which the production CSP (font-src 'self') blocks on every page load.
       Emitting fonts as files keeps font-src 'self' sufficient. */
    assetsInlineLimit: 0,
  },
});
