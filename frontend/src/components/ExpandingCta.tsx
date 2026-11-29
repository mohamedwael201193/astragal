import type { CSSProperties } from 'react';
import { Link } from 'react-router-dom';
import { Rise } from './bits';
import { BoneTray } from './BoneTray';

/** Closing band: a static ochre card with the Venus throw (identity audit,
 *  2026-11-29). The first version grew marginInline 5% -> 0% and radius
 *  40 -> 0 on scroll over a lattice canvas — a scroll-expansion effect
 *  from the shared pattern library. No scroll animation now, no lattice:
 *  the band is simply there, and the four bones on it are the Venus throw
 *  (1 · 3 · 4 · 6, all faces differ) — the throw is the signature.
 *
 *  Text on the ochre band is ink (var(--ag-ochre-ink)): the old band
 *  inherited .ag-dark's #f1ead9, which is 3.61:1 light / 1.88:1 dark
 *  against ochre (C-2 — the headline and paragraph failed exactly like
 *  the button did). The band is not .ag-dark anymore. */
export function ExpandingCta() {
  return (
    <section style={{ paddingBlock: 48 }}>
      <div style={{ borderRadius: 20, background: 'var(--ag-ochre)', color: 'var(--ag-ochre-ink)' }}>
        <div className="ag-wrap" style={{ paddingBlock: 72, textAlign: 'center' }}>
          <div
            style={{ display: 'flex', justifyContent: 'center', '--ag-slate': 'var(--ag-ochre-ink)' } as CSSProperties}
          >
            <BoneTray
              currentThrow={{ faces: [1, 3, 4, 6], venus: true }}
              phase="finalized"
              caption="Venus — all four faces differ. The throw is read from the round value, never chosen."
            />
          </div>
          <Rise as="h2" className="ag-h2" text="Add your randomness." />
          <p style={{ maxWidth: 560, margin: '16px auto 28px', fontSize: 18 }}>
            One tap from your phone. Your key never leaves this device, and your term is in the finalized value.
          </p>
          <Link className="ag-btn" to="/add" style={{ borderColor: 'var(--ag-ochre-ink)', color: 'var(--ag-ochre-ink)' }}>
            <span>Add your randomness</span>
            <span className="ag-btn__arrow" aria-hidden>→</span>
          </Link>
        </div>
      </div>
    </section>
  );
}
