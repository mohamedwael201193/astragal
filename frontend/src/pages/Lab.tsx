import { AbPanel, type AbDemo } from '../components/AbPanel';
import { Tag } from '../lib/labels';

/**
 * /lab — attacks and the A/B panel (plan §5.2, §2.17). One card per attack
 * row (A1–A24 in the full build; none mined yet — honest empty state), plus
 * the A/B panel per the Judge 1 Dock 1 flip condition: LIVE fault round +
 * separate LIVE control round; LAB only in its own labelled section.
 */
const EMPTY_DEMO: AbDemo = {
  faultRound: null,
  faultRoundTxs: { reconstruct: '', finalize: '' },
  treatment: null,
  controlRecompute: null,
  drop: null,
  controlRound: null,
  labFaultRound: null,
};

export default function Lab() {
  return (
    <main className="ag-wrap" style={{ paddingBlock: 48 }}>
      <h1 className="ag-h1" style={{ fontSize: 'clamp(36px, 5vw, 64px)' }}>Lab</h1>
      <p className="ag-lead">Every attack is a mined transaction with an explicit gas limit — or it is not listed as done.</p>

      <section style={{ marginTop: 32 }}>
        <h2 className="ag-h2">A/B fault demo</h2>
        <div style={{ marginTop: 16 }}>
          <AbPanel demo={EMPTY_DEMO} />
        </div>
      </section>

      <section style={{ marginTop: 48 }}>
        <h2 className="ag-h2">Attacks</h2>
        <p>
          <Tag kind="SNAPSHOT" title="Attack lab runs in Phase 3/6" /> No attack has been mined yet. The lab runs
          A1–A24 (forged signature, legacy account, wrong share, inconsistent dealing, keeper withholding, replay
          across rounds and instances, and more) — each with its mined tx, explorer link, status, a Re-check button
          that re-reads the receipt, and the reproduce command{' '}
          <code className="ag-mono">node contracts/lab/attacks.mjs --only A6</code>.
        </p>
        {/* C-13(b): the second paragraph promised "Rows A17/A18 carry the
            label ..." and a "Filter: refused vs succeeded" — neither the
            rows nor the filter exist (empty state). Removed, not
            implemented: there is nothing to filter yet. The row labels
            will be stated on the rows themselves when the first attack
            is mined. */}
      </section>
    </main>
  );
}
