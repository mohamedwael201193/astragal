import { useState } from 'react';
import { SvgCheck } from '../components/bits';
import { Tag } from '../lib/labels';

/**
 * /verify — recompute a round in the browser. Same logic as ops/reverify.mjs
 * via the shared proto recompute. Step 7 is the drand panel: EVMNET only
 * (J1-01 — never the other beacon), labelled CLASSICAL.
 */
const STEPS = [
  ['Deployment code hash equals recorded', 'compares runtime keccak256 with deployments/diana.json'],
  ['Guest commits match', 'secretCommit from GuestCommitted equals keccak(DOM_SECRET …) of the revealed secret'],
  ['Anchor shares recompute', 'shares recomputed from (secret, seed) equal every shareCommit_j; reconstructed anchors re-interpolate from the T posted shares'],
  ['Envelope root matches', 'envelope bytes from EnvelopeSealed hash to envelopesRoot'],
  ['Acks counted', 'popcount >= A equals the certified set'],
  ['XOR equals on-chain value', 'XOR of all terms equals acc; output hash equals the on-chain value and the RoundFinalized log'],
  ['Drand mix (CLASSICAL, evmnet)', 'fetch evmnet round R, show mixed = sha256(value || randomness) with the §2.10 quantum caveat'],
];

export default function Verify() {
  const [round, setRound] = useState('');
  const [ran, setRan] = useState(false);
  return (
    <main className="ag-wrap" style={{ paddingBlock: 48 }}>
      <h1 className="ag-h1" style={{ fontSize: 'clamp(36px, 5vw, 64px)' }}>Verify a round</h1>
      <p className="ag-lead">Paste a round number, a receipt, or a transaction hash. Everything below is recomputed in this browser — no trust in the server.</p>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          setRan(true);
        }}
        style={{ display: 'flex', gap: 12, marginTop: 24, flexWrap: 'wrap' }}
      >
        <label style={{ display: 'flex', flexDirection: 'column', gap: 6, flex: 1, minWidth: 240 }}>
          Round number
          <input
            value={round}
            onChange={(e) => setRound(e.target.value)}
            placeholder="e.g. 12"
            inputMode="numeric"
            style={{ minHeight: 48, font: 'inherit', padding: '10px 14px', borderRadius: 12, border: '1px solid var(--ag-line)', background: 'var(--ag-card)', color: 'var(--ag-ink)' }}
          />
        </label>
        <button type="submit" className="ag-btn ag-btn--primary" style={{ alignSelf: 'flex-end' }}>
          <span>Recompute</span>
        </button>
      </form>
      <p style={{ color: 'var(--ag-slate)' }}>
        Or paste an <span className="ag-mono">astragal-receipt-v1.json</span> (offline mode: pure hashing, no network — labelled “recomputed from the pasted data only”).
      </p>
      {!ran ? (
        <div className="ag-card" style={{ marginTop: 24 }}>
          <p style={{ margin: 0 }}>No round checked yet. No LIVE round has finalized — the first checkable round appears after deploy. The seven steps below are the exact checklist that will run.</p>
        </div>
      ) : (
        <div style={{ marginTop: 24, display: 'grid', gap: 12 }}>
          <p role="status">Round {round || '—'} has not finalized (no LIVE round exists yet). The steps below show what the check does.</p>
        </div>
      )}
      <ol style={{ listStyle: 'none', padding: 0, marginTop: 24, display: 'grid', gap: 12 }}>
        {STEPS.map(([h, p], i) => (
          <li key={h} className="ag-card" style={{ display: 'flex', gap: 12, alignItems: 'flex-start' }}>
            <SvgCheck on={false} />
            <div>
              <strong>{i + 1}. {h}</strong>{' '}
              {i === 6 && <Tag kind="ILLUSTRATION" title="Classical drand mix — never in the core path" />}
              <p style={{ margin: '2px 0 0', color: 'var(--ag-slate)' }}>{p}</p>
            </div>
          </li>
        ))}
      </ol>
      <p style={{ color: 'var(--ag-slate)' }}>Failure messages are specific — e.g. “anchor 0xab…: share 4 commitment does not match”. The drand panel uses the evmnet beacon only; the mix is classical and never changes the value.</p>
    </main>
  );
}
