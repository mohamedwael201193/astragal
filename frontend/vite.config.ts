import { copyFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

/**
 * R4-2: the served /ops/reverify.mjs must never drift from
 * ops/reverify.mjs again. The public copy predated 26a195d, so the site
 * advertised a stale verifier (14 passed / 7 skipped, R19 SKIP) while
 * the repo script passed 15 / 6 with R19 PASS — and round 3's "live md5
 * == repo file" closure quoted the stale copy's hash. This plugin copies
 * the repo file over the served copy at the start of every build (before
 * Vite copies public/), so the served file is byte-identical by
 * construction. frontend/test/reverify-sync.test.ts asserts the same
 * invariant in CI, so a drift fails loudly instead of shipping.
 */
function syncReverifyPlugin() {
  return {
    name: 'astragal-sync-reverify',
    buildStart() {
      const root = resolve(dirname(fileURLToPath(import.meta.url)));
      const src = resolve(root, '../ops/reverify.mjs');
      const dst = resolve(root, 'public/ops/reverify.mjs');
      // Vercel builds frontend/ alone; there the committed public copy is
      // already byte-identical (reverify-sync.test.ts enforces it in CI).
      if (!existsSync(src)) {
        console.log('[sync-reverify] ../ops not in this build context; serving the committed copy');
        return;
      }
      const srcBuf = readFileSync(src);
      const dstBuf = existsSync(dst) ? readFileSync(dst) : null;
      if (!dstBuf || !srcBuf.equals(dstBuf)) {
        mkdirSync(dirname(dst), { recursive: true });
        copyFileSync(src, dst);
        console.log('[sync-reverify] copied ops/reverify.mjs -> frontend/public/ops/reverify.mjs');
      }
    },
  };
}

// Astragal prototype. No test-mode stub exists in this codebase at all:
// the Playwright specs use route interception against the preview server.
export default defineConfig({
  plugins: [react(), syncReverifyPlugin()],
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
