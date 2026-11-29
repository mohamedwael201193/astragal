import { Suspense, lazy, useEffect } from 'react';
import { Link, Route, Routes, useLocation } from 'react-router-dom';
import { Nav } from './components/Nav';
import { preloadAllRoutes, preloadRoute } from './lib/preload';
import { recordedRounds } from './lib/labels';
import Roll from './pages/Roll';
import Lab from './pages/Lab';

const Add = lazy(() => import('./pages/Add'));
const Verify = lazy(() => import('./pages/Verify'));
const Broken = lazy(() => import('./pages/Broken'));
const Judges = lazy(() => import('./pages/Judges'));
const Compare = lazy(() => import('./pages/Compare'));
const NotFound = lazy(() => import('./pages/NotFound'));

function ScrollToTop() {
  const { pathname } = useLocation();
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [pathname]);
  return null;
}

export function Footer() {
  // J1-07: the finalized-round line is derived from rounds.json, never
  // hard-coded — it went stale at round 2 while round 13 finalized.
  const latestFinalized = [...recordedRounds.rounds].reverse().find((r) => r.statusName === 'Finalized');
  return (
    <footer style={{ borderTop: '1px solid var(--ag-line)' }}>
      {/* Real footer (parent harsh review #1): the first footer was a
          single stacked column with ~65px gaps, the right two-thirds
          empty, no copyright/year/contact/status/"Open the app", a ~140px
          void above it, and "Roll" twice (a "Roll" column heading AND a
          "Roll" link). The .ag-footgrid class it used had NO CSS rule —
          the three divs were never a grid at all. Now: four columns,
          copyright + year, status, contact, "Open the app", no duplicated
          nav. The 64px top margin is gone (the CTA band already pads 32px
          below itself); the void above the footer was margin + band
          padding stacked. */}
      <div className="ag-wrap ag-footgrid">
        <div>
          <p style={{ fontFamily: "'Fraunces Variable', Fraunces, serif", fontWeight: 650, margin: '0 0 8px' }}>Astragal</p>
          <p style={{ color: 'var(--ag-slate)', margin: 0 }}>
            A post-quantum randomness beacon for QoreChain. Testnet. Diana 9800. No real value.
          </p>
          <p style={{ color: 'var(--ag-slate)', margin: '16px 0 0' }}>
            © 2026 Astragal · Status: testnet — LIVE core deployed, Round {latestFinalized?.round ?? 11} finalized 29 Nov 2026.
          </p>
        </div>
        <div>
          <p style={{ fontWeight: 650, margin: '0 0 8px' }}>Pages</p>
          <p className="ag-footlinks" style={{ margin: 0, display: 'flex', flexDirection: 'column', gap: 8 }}>
            <Link to="/">Roll</Link>
            <Link to="/add" onMouseEnter={() => preloadRoute('/add')} onFocus={() => preloadRoute('/add')}>Add your randomness</Link>
            <Link to="/verify" onMouseEnter={() => preloadRoute('/verify')} onFocus={() => preloadRoute('/verify')}>Verify a round</Link>
            <Link to="/broken" onMouseEnter={() => preloadRoute('/broken')} onFocus={() => preloadRoute('/broken')}>Broken randomness</Link>
          </p>
        </div>
        <div>
          <p style={{ fontWeight: 650, margin: '0 0 8px' }}>Proof</p>
          <p className="ag-footlinks" style={{ margin: 0, display: 'flex', flexDirection: 'column', gap: 8 }}>
            <Link to="/judges" onMouseEnter={() => preloadRoute('/judges')} onFocus={() => preloadRoute('/judges')}>For judges</Link>
            <Link to="/lab" onMouseEnter={() => preloadRoute('/lab')} onFocus={() => preloadRoute('/lab')}>Lab</Link>
            <Link to="/compare" onMouseEnter={() => preloadRoute('/compare')} onFocus={() => preloadRoute('/compare')}>Compare</Link>
          </p>
        </div>
        <div>
          {/* C-37: the footer had no contact channel. Honest contact, no
              invented email or handle: the repo (questions go there as
              issues) and the QoreChain fest site the project is entered
              in. The project's own /p/ slug page could not be verified
              (build.qorechain.io/p/astragal 404s), so the fest site is
              linked instead of a guessed slug. */}
          <p style={{ fontWeight: 650, margin: '0 0 8px' }}>App &amp; contact</p>
          <p className="ag-footlinks" style={{ margin: 0, display: 'flex', flexDirection: 'column', gap: 8 }}>
            <Link to="/add" onMouseEnter={() => preloadRoute('/add')} onFocus={() => preloadRoute('/add')}>Open the app</Link>
            <a href="https://github.com/mohamedwael201193/astragal">Source on GitHub</a>
            <a href="https://build.qorechain.io">Build Before Q-Day — QoreChain</a>
            <a href="/ops/reverify.mjs">Run the receipt yourself</a>
          </p>
          <p style={{ color: 'var(--ag-slate)', margin: '16px 0 0' }}>
            Questions about this build: open an issue on the repo.
          </p>
        </div>
      </div>
      <div className="ag-wrap" style={{ paddingBottom: 32, color: 'var(--ag-slate)', fontSize: 13 }}>
        Bias is priced, not eliminated. Guests add entropy; one honest anchor is what matters. ML-KEM here is not a
        harvest-now defence. Code is unaudited testnet code.
      </div>
    </footer>
  );
}

export default function App() {
  // Instant navigation (user standing UX rule, 2026-11-29): preload every
  // route chunk at idle after first paint, so the first click on any nav
  // link renders from cache. requestIdleCallback with a 2s timeout, plus a
  // setTimeout safety net in case idle never fires on a busy main thread.
  useEffect(() => {
    const ric = (window as unknown as {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
      cancelIdleCallback?: (id: number) => void;
    }).requestIdleCallback;
    if (ric) {
      const id = ric(preloadAllRoutes, { timeout: 2000 });
      const t = window.setTimeout(preloadAllRoutes, 3000);
      return () => {
        (window as unknown as { cancelIdleCallback?: (id: number) => void }).cancelIdleCallback?.(id);
        window.clearTimeout(t);
      };
    }
    const t = window.setTimeout(preloadAllRoutes, 800);
    return () => window.clearTimeout(t);
  }, []);
  return (
    <>
      <Nav />
      <ScrollToTop />
      {/* Roll + Lab load eagerly: a lazy chunk mounts late and the footer
          jumps once (CLS 0.3538 on /, 0.4177 on /lab, C-5). The other routes
          stay lazy behind a NULL fallback — never a "Loading…" state (user
          standing UX rule): the chunks are preloaded at idle + on
          hover/focus intent, so the fallback should never render; if one
          ever does, it renders nothing rather than a spinner. */}
      <Suspense fallback={null}>
        <Routes>
          <Route path="/" element={<Roll />} />
          <Route path="/add" element={<Add />} />
          <Route path="/verify" element={<Verify />} />
          <Route path="/broken" element={<Broken />} />
          <Route path="/judges" element={<Judges />} />
          <Route path="/lab" element={<Lab />} />
          <Route path="/compare" element={<Compare />} />
          <Route path="*" element={<NotFound />} />
        </Routes>
      </Suspense>
      <Footer />
    </>
  );
}
