import { AnimatePresence, motion } from 'framer-motion';
import { useEffect, useState } from 'react';
import { Link, NavLink } from 'react-router-dom';
import { preloadRoute } from '../lib/preload';

/** Single active chrome per breakpoint (patterns.md §4): matchMedia decides
 *  which chrome renders — desktop links OR mobile tab bar, never both in
 *  the DOM hidden with CSS, so no data-testid ever duplicates. */

/** ONE navigation only (plan §5.2): Roll, Add, Verify, Broken, Proof
 *  (Proof opens a submenu with /judges, /lab, /compare). No /app, no
 *  /raffle, no /seats. Morphing pill on scroll; full-screen sheet < 900px. */
const LINKS: Array<[string, string]> = [
  ['Roll', '/'],
  ['Add', '/add'],
  ['Verify', '/verify'],
  ['Account', '/account'],
  ['Broken', '/broken'],
];
const PROOF_LINKS: Array<[string, string]> = [
  ['For judges', '/judges'],
  ['Lab', '/lab'],
  ['Compare', '/compare'],
];

export function Nav() {
  const [open, setOpen] = useState(false);
  const [proofOpen, setProofOpen] = useState(false);
  const [isMobile, setIsMobile] = useState(() => matchMedia('(max-width: 899px)').matches);
  useEffect(() => {
    const mq = matchMedia('(max-width: 899px)');
    const fn = () => setIsMobile(mq.matches);
    mq.addEventListener('change', fn);
    return () => mq.removeEventListener('change', fn);
  }, []);
  return (
    <>
      {/* Static header (identity audit, 2026-11-29): the morphing pill that
          shrank on scroll was a scroll-driven gimmick from the shared
          pattern library — Pocket Drop's feel, not Astragal's. The header
          is a plain bone bar now; the testnet chip left with it (the
          testnet is stated in the hero ledger line and the footer). */}
      <header className="ag-nav">
        <div className="ag-nav__inner">
          <Link data-testid="nav-brand" to="/" className="ag-nav__brand" aria-label="Astragal home">
            <svg width="26" height="26" viewBox="0 0 100 100" aria-hidden>
              <path
                d="M50 6 C66 6 78 16 80 30 C82 44 74 50 74 50 C74 50 82 56 80 70 C78 84 66 94 50 94 C34 94 22 84 20 70 C18 56 26 50 26 50 C26 50 18 44 20 30 C22 16 34 6 50 6 Z"
                fill="var(--ag-ochre)"
              />
              <circle cx="50" cy="50" r="7" fill="var(--ag-paper)" />
            </svg>
            Astragal
          </Link>
          {!isMobile && (
            <>
              <nav className="ag-nav__links" aria-label="Sections">
                {LINKS.map(([label, href]) => (
                  <NavLink data-testid={`nav-${label.toLowerCase()}`} key={href} to={href} end={href === '/'} onMouseEnter={() => preloadRoute(href)} onFocus={() => preloadRoute(href)}>
                    {label}
                  </NavLink>
                ))}
                <span style={{ position: 'relative' }}>
                  <button
                    data-testid="nav-proof"
                    type="button"
                    aria-expanded={proofOpen}
                    aria-haspopup="true"
                    onClick={() => setProofOpen(!proofOpen)}
                    style={{ background: 'none', border: 0, font: 'inherit', fontWeight: 550, padding: '12px', cursor: 'pointer', color: 'var(--ag-ink)' }}
                  >
                    Proof ▾
                  </button>
                  {proofOpen && (
                    <span style={{ position: 'absolute', top: '100%', right: 0, background: 'var(--ag-card)', border: '1px solid var(--ag-line)', borderRadius: 14, padding: 6, display: 'flex', flexDirection: 'column', minWidth: 170, boxShadow: '0 12px 32px rgba(23,19,15,0.16)' }}>
                      {PROOF_LINKS.map(([label, href]) => (
                        <NavLink data-testid={`nav-proof-${label.toLowerCase().replace(/[^a-z]+/g, '-')}`} key={href} to={href} onClick={() => setProofOpen(false)} onMouseEnter={() => preloadRoute(href)} onFocus={() => preloadRoute(href)} style={{ padding: '12px', borderRadius: 10, textDecoration: 'none', color: 'var(--ag-ink)' }}>
                          {label}
                        </NavLink>
                      ))}
                    </span>
                  )}
                </span>
              </nav>
              <Link data-testid="nav-cta" className="ag-btn ag-btn--primary" style={{ minHeight: 44, padding: '10px 16px' }} to="/add" onMouseEnter={() => preloadRoute('/add')} onFocus={() => preloadRoute('/add')}>
                <span>Add your randomness</span>
                <span className="ag-btn__arrow" aria-hidden>→</span>
              </Link>
            </>
          )}
          {isMobile && (
            <button data-testid="nav-menu" className="ag-nav__menu" aria-expanded={open} aria-label="Menu" onClick={() => setOpen(!open)}>
              ☰
            </button>
          )}
        </div>
      </header>
      <AnimatePresence>
        {open && (
          <motion.div
            className="ag-sheet"
            initial={{ clipPath: 'circle(0% at 92% 4%)' }}
            animate={{ clipPath: 'circle(150% at 92% 4%)' }}
            exit={{ clipPath: 'circle(0% at 92% 4%)' }}
            transition={{ duration: 0.55, ease: [0.65, 0, 0.35, 1] }}
          >
            <button
              data-testid="nav-sheet-close"
              type="button"
              onClick={() => setOpen(false)}
              style={{ alignSelf: 'flex-end', background: 'none', border: '1px solid var(--ag-line)', borderRadius: 12, padding: '10px 16px', font: 'inherit', minHeight: 44 }}
            >
              Close
            </button>
            {[...LINKS, ...PROOF_LINKS].map(([label, href], i) => (
              <motion.div key={href} initial={{ y: 40, opacity: 0 }} animate={{ y: 0, opacity: 1 }} transition={{ delay: 0.15 + i * 0.06 }}>
                <Link data-testid={`nav-sheet-${label.toLowerCase().replace(/[^a-z]+/g, '-')}`} className="ag-sheet__link" to={href} onClick={() => setOpen(false)} onMouseEnter={() => preloadRoute(href)} onFocus={() => preloadRoute(href)}>
                  {label}
                </Link>
              </motion.div>
            ))}
<Link data-testid="nav-sheet-cta" className="ag-btn ag-btn--primary" to="/add" onClick={() => setOpen(false)} onMouseEnter={() => preloadRoute('/add')} onFocus={() => preloadRoute('/add')} style={{ marginTop: 16, alignSelf: 'flex-start' }}>
              <span>Add your randomness</span>
              <span className="ag-btn__arrow" aria-hidden>→</span>
            </Link>
          </motion.div>
        )}
      </AnimatePresence>
      {/* Mobile bottom tab bar — rendered ONLY on the mobile breakpoint. */}
      {isMobile && (
        <nav className="ag-tabbar" aria-label="Primary">
          <NavLink data-testid="tabbar-roll" to="/" end>Roll</NavLink>
          <NavLink data-testid="tabbar-add" to="/add" onMouseEnter={() => preloadRoute('/add')} onFocus={() => preloadRoute('/add')}>Add</NavLink>
          <NavLink data-testid="tabbar-verify" to="/verify" onMouseEnter={() => preloadRoute('/verify')} onFocus={() => preloadRoute('/verify')}>Verify</NavLink>
          <NavLink data-testid="tabbar-broken" to="/broken" onMouseEnter={() => preloadRoute('/broken')} onFocus={() => preloadRoute('/broken')}>Broken</NavLink>
          <NavLink data-testid="tabbar-proof" to="/judges" onMouseEnter={() => preloadRoute('/judges')} onFocus={() => preloadRoute('/judges')}>Proof</NavLink>
        </nav>
      )}
    </>
  );
}
