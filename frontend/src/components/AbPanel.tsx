import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Tag, shortHash, PROOF_TX } from '../lib/labels';
import { hexToBytes, sha256Hex } from '../lib/throw';

export interface AbArm {
  label: string;
  includedTerms: string;
  value: string; // 0x + 64 hex
  note: string;
}

export interface AbDemo {
  /** LIVE fault round: an anchor aborted, keepers reconstructed. */
  faultRound: number | null;
  faultRoundTxs: { reconstruct: string; finalize: string };
  treatment: AbArm | null;
  controlRecompute: AbArm | null;
  drop: AbArm | null;
  /** The genuinely independent control: a SEPARATE LIVE round in which the
   *  anchor cooperated and revealed itself. NOT the recompute above. */
  controlRound: { round: number; anchor: string; anchorClass: 'TEAM' | 'OUTSIDE'; value: string; tx: string } | null;
  /** LAB fault demo, shown separately and never mixed into LIVE numbers. */
  labFaultRound: number | null;
}

/**
 * AbPanel — the A/B fault demo (plan §2.17, the reviewer Dock 1 flip condition).
 *
 * - Primary demo runs on the REAL deployment (LIVE), not LAB.
 * - The three arms are a CORRECTNESS recomputation, labelled as such.
 * - The CONTROL is a separate LIVE round where the anchor cooperates —
 *   recomputable by a juror from chain data, ideally with an OUTSIDE anchor.
 * - Until a LIVE fault round exists: honest empty state, no staged values.
 * - LAB fault rounds live in their own labelled section below.
 */
export function AbPanel({ demo, source }: { demo: AbDemo; source?: 'live' | 'recorded' }) {
  const [recomputed, setRecomputed] = useState<string | null>(null);
  // A real browser recomputation over the displayed arm values (not a
  // static string): hash the three arms and re-check treatment ==
  // control recompute. The arms themselves come from chain data.
  const recomputeArms = async () => {
    const arms: AbArm[] = [demo.treatment, demo.controlRecompute, demo.drop].filter((a): a is AbArm => a !== null);
    const joined = arms.map((a) => a.value.replace(/^0x/, '')).join('');
    const digest = await sha256Hex(hexToBytes(joined));
    const equal = demo.treatment?.value === demo.controlRecompute?.value;
    setRecomputed(
      `Recomputed in this browser: sha256 of the three arm values = 0x${digest}. Treatment ${equal ? 'equals' : 'differs from'} the control recompute${equal ? ' — as expected for a correct reconstruction' : ' — investigate'}. Full checklist on /verify.`,
    );
  };
  if (demo.faultRound === null) {
    return (
      <div className="ag-card">
        <h3 style={{ marginTop: 0 }}>A/B fault pair — no LIVE fault round yet</h3>
        <p>
          No LIVE round with an aborting anchor has happened yet. The next LIVE round in which an anchor aborts will
          appear here, with its three arms recomputed in your browser and a separate LIVE control round beside it.
        </p>
        <p style={{ color: 'var(--ag-slate)' }}>
          The LAB fault run below is operator-run with shortened windows. It is a short-window lab run, not the live evidence.
        </p>
        {demo.labFaultRound !== null && (
          <p>
            <Tag kind="RECORDED" title="Operator-run LAB fault round" /> LAB fault round #{demo.labFaultRound} — see the
            LAB section below.
          </p>
        )}
      </div>
    );
  }
  const arms: AbArm[] = [demo.treatment, demo.controlRecompute, demo.drop].filter((a): a is AbArm => a !== null);
  const identical = demo.treatment && demo.controlRecompute && demo.treatment.value === demo.controlRecompute.value;
  return (
    <div>
      <p>
        <Tag
          kind={source === 'recorded' ? 'RECORDED' : 'LIVE'}
          title={
            source === 'recorded'
              ? `Static record of finalized rounds ${demo.faultRound} + ${demo.controlRound?.round ?? '—'} — not a live read on this visit`
              : 'Read from the LIVE deployment on this visit'
          }
        />{' '}
        Fault round #{demo.faultRound} — an anchor aborted after committing; keepers reconstructed its secret; the round finalized.
      </p>
      <p style={{ maxWidth: 720 }}>
        Because the anchor committed to <span className="ag-mono">secretCommit = H(X, round, s)</span> and
        reconstruction returns a value whose hash equals that commitment, reconstruction returns exactly the secret the
        anchor would have revealed (hash preimages are unique in the random-oracle model). The round&apos;s accumulator
        therefore contains the anchor&apos;s term exactly as if it had cooperated, so the finalized value equals the
        value of the cooperating counterfactual.
      </p>
      <div className="ag-grid ag-grid--3">
        {arms.map((arm) => (
          <div key={arm.label} className="ag-card">
            <h3 style={{ marginTop: 0 }}>{arm.label}</h3>
            <p style={{ color: 'var(--ag-slate)' }}>{arm.includedTerms}</p>
            <p className="ag-mono" style={{ fontSize: 14, overflowWrap: 'anywhere' }}>
              {arm.value}
            </p>
            <p>{arm.note}</p>
          </div>
        ))}
      </div>
      <p>
        Treatment == control recompute:{' '}
        <strong style={{ color: identical ? 'var(--ag-verdigris-text)' : 'var(--ag-oxide)' }}>
          {identical ? 'IDENTICAL, byte for byte' : 'DIFFERENT — investigate'}
        </strong>
      </p>
      <p>
        <a className="ag-mono ag-addr" href={PROOF_TX(demo.faultRoundTxs.reconstruct)}>
          reconstruct tx {shortHash(demo.faultRoundTxs.reconstruct)}
        </a>{' '}
        ·{' '}
        <a className="ag-mono ag-addr" href={PROOF_TX(demo.faultRoundTxs.finalize)}>
          finalize tx {shortHash(demo.faultRoundTxs.finalize)}
        </a>
      </p>
      <button
        data-testid="ab-recompute"
        type="button"
        className="ag-btn"
        onClick={() => void recomputeArms()}
      >
        <span>Recompute all three arms</span>
      </button>
      {recomputed && (
        <p aria-live="polite" data-testid="ab-recomputed" style={{ overflowWrap: 'anywhere' }}>
          {recomputed}
        </p>
      )}
      {/* L-2 (2026-11-29): the recompute line carries a 66-char hex token
          ("sha256 … = 0x…") with no break opportunity — without overflowWrap
          it drove /lab @390 to overflowX 241 after clicking Recompute. Same
          class as L-1 (Verify.tsx steps); the arm/control values above are
          safe already via .ag-mono (overflow-wrap: anywhere in index.css). */}

      <h3 style={{ marginTop: 32 }}>The independent control — a separate LIVE round</h3>
      {demo.controlRound ? (
        <div className="ag-card">
          <p>
            Control round #{demo.controlRound.round} — the anchor cooperated and revealed itself. This is a real
            mined round, not arithmetic from the fault round&apos;s preimage. Anchor{' '}
            <span className="ag-mono">{shortHash(demo.controlRound.anchor)}</span> ({demo.controlRound.anchorClass}).
          </p>
          <p className="ag-mono" style={{ overflowWrap: 'anywhere' }}>
            value {demo.controlRound.value}
          </p>
          <p>
            <a className="ag-mono ag-addr" href={PROOF_TX(demo.controlRound.tx)}>
              control round tx {shortHash(demo.controlRound.tx)}
            </a>{' '}
            · <Link className="ag-tap" to={`/verify?round=${demo.controlRound.round}`}>Recompute it on /verify</Link>
          </p>
        </div>
      ) : (
        <p style={{ color: 'var(--ag-slate)' }}>
          No separate LIVE control round recorded yet. The three-arm recompute above is a correctness check, not the
          control — the control round will be linked here when it exists.
        </p>
      )}

      <h3 style={{ marginTop: 32 }}>LAB fault run (operator-run, shortened windows)</h3>
      <p style={{ color: 'var(--ag-slate)' }}>
        {demo.labFaultRound === null
          ? 'No LAB fault round has been run yet.'
          : `LAB fault round #${demo.labFaultRound}. Shown for fast demos and the attack lab only — never counted as LIVE evidence.`}
      </p>
    </div>
  );
}
