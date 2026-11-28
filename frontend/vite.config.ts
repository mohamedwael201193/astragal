import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Astragal prototype. No test-mode stub exists in this codebase at all:
// the Playwright specs use route interception against the preview server.
export default defineConfig({
  plugins: [react()],
  server: { port: 5180 },
  preview: { port: 4173 },
  build: { sourcemap: false, target: 'es2022' },
});
