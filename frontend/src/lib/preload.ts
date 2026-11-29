/**
 * Route-chunk preloading — user standing UX rule (2026-11-29): NO LOADING
 * when navigating between tabs and pages. Navigation must be INSTANT.
 *
 * R5-1: every route is now a static import in App.tsx, so the modules are
 * in the main bundle and navigation is instant by construction — there is
 * no chunk left to warm. These helpers are kept only because Nav + footer
 * still call preloadRoute on hover/focus intent; they are no-ops now (the
 * dynamic imports they used to do only produced Vite "will not move module
 * into another chunk" warnings). Do not re-introduce lazy() routes — the
 * lazy chunk mount was the CLS 0.56/0.89 footer jump on /judges + /compare.
 */
export function preloadRoute(path: string): void {
  // No-op: every route is statically imported by App.tsx already.
  void path;
}

export function preloadAllRoutes(): void {
  // No-op: see preloadRoute.
}
