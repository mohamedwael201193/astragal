import { Link } from 'react-router-dom';
import { Rise } from './bits';
import { snapshot, Tag } from '../lib/labels';
import { hexToBytes, throwOf } from '../lib/throw';

/** Closing band: a static ochre card with the Venus throw as a TYPE
 *  moment (identity rebuild, 2026-11-29). The first version grew
 *  marginInline 5% -> 0% and radius 40 -> 0 on scroll over a lattice
 *  canvas — a scroll-expansion effect from the shared pattern library.
 *  The identity audit (2026-11-29) made it a static ochre card with the
 *  four bones on it; the parent harsh review #1 then caught the bones as
 *  crude figure-8s with the face numbers half-clipped, AND the Venus
 *  definition stated twice in two consecutive lines (the tray's own
 *  "Throw: … — Venus: all four faces differ." plus the caption
 *  "Venus — all four faces differ. The throw is read from the round
 *  value, never chosen."). Per taste-skill, one object never carries the
 *  page — the bone is already in the hero, the round card and the ledger
 *  — so the band carries the throw as large Fraunces numerals instead,
 *  with the Venus definition stated ONCE. No scroll animation, no
 *  lattice, no bones here. Section padding 48 -> 32 (the ~140px void
 *  between the band and the footer, parent harsh review #1).
 *
 *  R3-2: the numerals are the RECORDED Venus throw 4 · 1 · 6 · 3 (the
 *  first recorded RandProbe throw — the same faces the ledger reads),
 *  not the sorted face set 1 · 3 · 4 · 6 the first version showed. The
 *  face set (1/3/4/6) is the definition of the knucklebone, not a throw;
 *  showing it as a throw disagreed with the ledger's recorded Venus.
 *  The numerals are DERIVED from the first recorded snap tx (the same
 *  throwOf the ledger and Dice card read), never a literal — so the band
 *  cannot drift from the ledger again.
 *
 *  Text on the ochre band is ink (var(--ag-ochre-ink)): the old band
 *  inherited .ag-dark's #f1ead9, which is 3.61:1 light / 1.88:1 dark
 *  against ochre (C-2 — the headline and paragraph failed exactly like
 *  the button did). The band is not .ag-dark anymore.
 *
 *  R4-4: the numerals now carry their own provenance — a RECORDED tag
 *  plus the clause "read from the recorded first RandProbe throw". The
 *  tray above states it too, but the band alone must not present the
 *  throw as an unlabelled number. */
export function ExpandingCta() {
  // Recorded Venus throw: the first recorded RandProbe snap tx, read the
  // same way the ledger reads it (throwOf) — 4 · 1 · 6 · 3.
  const venusThrow = throwOf(hexToBytes(snapshot.gap.snapTxs[0].tx)).faces.join(' · ');
  return (
    <section style={{ paddingBlock: 32 }}>
      <div style={{ borderRadius: 12, background: 'var(--ag-ochre)', color: 'var(--ag-ochre-ink)' }}>
        <div className="ag-wrap" style={{ paddingBlock: 72, textAlign: 'center' }}>
          <p style={{ fontFamily: "'Fraunces Variable', Fraunces, serif", fontWeight: 700, fontSize: 'clamp(56px, 9vw, 110px)', lineHeight: 1, margin: 0, letterSpacing: '0.04em' }}>
            {venusThrow}
          </p>
          <p style={{ maxWidth: 560, margin: '16px auto 0', fontSize: 18 }}>
            <Tag kind="RECORDED" title="Derived from the first recorded RandProbe tx — the same throw the ledger reads" />{' '}
            Venus — all four faces differ. The throw is read from the recorded first RandProbe throw, never chosen.
          </p>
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
