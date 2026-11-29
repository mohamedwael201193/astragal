import { Suspense, lazy, useEffect } from 'react';
import { Link, Route, Routes, useLocation } from 'react-router-dom';
import { Nav } from './components/Nav';
import Roll from './pages/Roll';

const Add = lazy(() => import('./pages/Add'));
const Verify = lazy(() => import('./pages/Verify'));
const Broken = lazy(() => import('./pages/Broken'));
const Judges = lazy(() => import('./pages/Judges'));
const Lab = lazy(() => import('./pages/Lab'));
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
  return (
    <footer style={{ borderTop: '1px solid var(--ag-line)', marginTop: 64 }}>
      <div className="ag-wrap ag-footgrid">
        <div>
          <p style={{ fontFamily: 'Fraunces, serif', fontWeight: 650, margin: '0 0 8px' }}>Astragal</p>
          <p style={{ color: 'var(--ag-slate)', margin: 0 }}>
            A post-quantum randomness beacon for QoreChain. Testnet. Diana 9800. No real value.
          </p>
        </div>
        <div>
          <p style={{ fontWeight: 650, margin: '0 0 8px' }}>Roll</p>
          <p className="ag-footlinks" style={{ margin: 0, display: 'flex', flexDirection: 'column', gap: 6 }}>
            <Link to="/">Roll</Link>
            <Link to="/add">Add your randomness</Link>
            <Link to="/verify">Verify a round</Link>
            <Link to="/broken">Broken randomness</Link>
          </p>
        </div>
        <div>
          <p style={{ fontWeight: 650, margin: '0 0 8px' }}>Proof</p>
          <p className="ag-footlinks" style={{ margin: 0, display: 'flex', flexDirection: 'column', gap: 6 }}>
            <Link to="/judges">For judges</Link>
            <Link to="/lab">Lab</Link>
            <Link to="/compare">Compare</Link>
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
  return (
    <>
      <Nav />
      <ScrollToTop />
      {/* Roll loads eagerly: the landing chunk mounted late and the footer
          jumped once (CLS 0.3538, C-5). The other routes stay lazy behind a
          reserved-height fallback so their swap cannot shift the footer. */}
      <Suspense fallback={<main className="ag-wrap" style={{ paddingBlock: 80, minHeight: '60vh' }}>Loading…</main>}>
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
