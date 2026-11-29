/**
 * Route-chunk preloading — user standing UX rule (2026-11-29): NO LOADING
 * when navigating between tabs and pages. Navigation must be INSTANT.
 *
 * The defect: every lazy route rendered the Suspense "Loading…" fallback
 * until its chunk arrived (parent round-1 review caught it on /judges and
 * /compare). The fix has three parts:
 * 1. preloadAllRoutes() at idle after first paint (App.tsx) — by the time
 *    the user clicks, every chunk is already in the browser cache;
 * 2. preloadRoute(path) on hover/focus intent (Nav.tsx, footer) — a
 *    pointer heading for a link warms its chunk before the click lands;
 * 3. the Suspense fallback is null — the word "Loading…" never renders.
 *
 * The dynamic imports below resolve to the SAME chunks as App.tsx's
 * lazy() calls (Vite dedupes by module id), so preloading costs one
 * fetch per chunk, total ~40 KB gzip, and never double-downloads.
 * Roll ("/") is eager already (C-5) and has no loader here.
 */
const loaders: Record<string, () => Promise<unknown>> = {
  '/add': () => import('../pages/Add'),
  '/verify': () => import('../pages/Verify'),
  '/broken': () => import('../pages/Broken'),
  '/judges': () => import('../pages/Judges'),
  '/lab': () => import('../pages/Lab'),
  '/compare': () => import('../pages/Compare'),
  '/404': () => import('../pages/NotFound'),
};

export function preloadRoute(path: string): void {
  const load = loaders[path];
  if (load) void load().catch(() => undefined);
}

export function preloadAllRoutes(): void {
  for (const load of Object.values(loaders)) void load().catch(() => undefined);
}
