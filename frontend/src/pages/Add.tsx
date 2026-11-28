import { useState } from 'react';
import { Link } from 'react-router-dom';
import { SeatTable } from '../components/SeatTable';
import { SignReviewSheet } from '../components/SignReviewHost';
import { Tag } from '../lib/labels';

type AddState = 'key' | 'register' | 'contribute';
type Tab = 'guest' | 'anchor' | 'keeper';

/**
 * /add — Add your randomness. Guided three states on ONE screen (Key →
 * Register → Contribute) + Anchor and Keeper tabs. The secret is persisted
 * BEFORE the commit request is sent; the client never reveals before
 * commitEnd; the secret is deleted only after Finalized + 30 blocks.
 * (Full contribute.ts state machine + Web Worker ML-DSA land in Phase 5
 * step 5 against the live API; this prototype walks the states visibly
 * against the snapshot so the flow can be captured and reviewed.)
 */
export default function Add() {
  const [state, setState] = useState<AddState>('key');
  const [tab, setTab] = useState<Tab>('guest');
  const [review, setReview] = useState(false);
  const [account] = useState<string | null>(null);

  return (
    <main className="ag-wrap" style={{ paddingBlock: 48 }}>
      <h1 className="ag-h1" style={{ fontSize: 'clamp(36px, 5vw, 64px)' }}>Add your randomness</h1>
      <p className="ag-lead">Your key is made on this device and never leaves it.</p>

      <div role="tablist" aria-label="Contribution role" style={{ display: 'flex', gap: 8, marginTop: 24, flexWrap: 'wrap' }}>
        {(['guest', 'anchor', 'keeper'] as Tab[]).map((t) => (
          <button
            key={t}
            type="button"
            role="tab"
            aria-selected={tab === t}
            className="ag-btn"
            style={{ minHeight: 44 }}
            onClick={() => setTab(t)}
          >
            <span>{t === 'guest' ? 'Guest' : t === 'anchor' ? 'Anchor' : 'Keeper'}</span>
          </button>
        ))}
      </div>

      {tab === 'guest' && (
        <div style={{ marginTop: 24, display: 'grid', gap: 16 }}>
          <section className="ag-card" aria-label="Step 1 — key">
            <h2 style={{ marginTop: 0 }}>1 · Key {state !== 'key' && <Tag kind="LIVE" title="Done in this session" />}</h2>
            <p>Your key is made on this device and never leaves it. Master secret (32 B) from crypto.getRandomValues; secp256k1 + ML-DSA-87 secrets derived with domain-separated one-way hashes (tags astragal/key/v1/secp256k1 and astragal/key/v1/mldsa87).</p>
            {account ? (
              <p className="ag-mono">{account}</p>
            ) : (
              <button type="button" className="ag-btn ag-btn--primary" onClick={() => setState('register')}>
                <span>Create my key</span>
              </button>
            )}
            <p style={{ color: 'var(--ag-slate)' }}>Back up copies the master as <span className="ag-mono">ag1:&lt;64 hex&gt;</span>. Import restores it. The backup never leaves this browser unless you copy it somewhere.</p>
          </section>

          <section className="ag-card" aria-label="Step 2 — register">
            <h2 style={{ marginTop: 0 }}>2 · Register (free)</h2>
            <p>Sponsored registration: the sponsor drips exactly the registration fee, rate-limited, with remaining quota shown. Then signProofOfPossession + buildRegisterPqcKeyMsg, broadcast through the key-less /rpc proxy. Wait until pqcKeyStatus reads registered &amp;&amp; possessionProven.</p>
            <button type="button" className="ag-btn ag-btn--primary" disabled={state === 'key'} onClick={() => setState('contribute')}>
              <span>Get started</span>
            </button>
            {state === 'key' && <p style={{ color: 'var(--ag-slate)' }}>Create a key first.</p>}
          </section>

          <section className="ag-card" aria-label="Step 3 — contribute">
            <h2 style={{ marginTop: 0 }}>3 · Contribute</h2>
            <p>No round is open. <Link to="/">Open a round</Link> — it takes about 4 minutes to finish.</p>
            <p style={{ color: 'var(--ag-slate)' }}>
              When a round is open: one tap collects 2 seconds of touch/mouse jitter as extra input (progress ring;
              hashed into the CSPRNG draw, never replacing it), signs guestDigest with ML-DSA-87 in a Web Worker, and
              posts the commit. The secret is saved to IndexedDB <strong>before</strong> the request is sent. At
              commitEnd the page reveals automatically; if the tab was closed the next visit says your contribution was
              dropped (no penalty).
            </p>
            <button type="button" className="ag-btn ag-btn--primary" disabled={state !== 'contribute'} onClick={() => setReview(true)}>
              <span>Add randomness</span>
            </button>
            {state !== 'contribute' && <p style={{ color: 'var(--ag-slate)' }}>Finish steps 1–2 first.</p>}
          </section>
        </div>
      )}

      {tab === 'anchor' && (
        <div className="ag-card" style={{ marginTop: 24 }}>
          <h2 style={{ marginTop: 0 }}>Anchor</h2>
          <p>Anchors carry the bias-resistance claim: they bond 1 QOR, deal Shamir shares to the keepers, and pay a 10% penalty if they abort — the round still finalizes unchanged.</p>
          <p>Copy-paste CLI:</p>
          <pre className="ag-mono" style={{ background: 'var(--ag-paper)', padding: 12, borderRadius: 12, overflowX: 'auto' }}>
{`node keeper/anchor.mjs claim --bond 1
node keeper/anchor.mjs deal --round N
node keeper/anchor.mjs reveal --round N`}
          </pre>
          <p style={{ color: 'var(--ag-slate)' }}>Advanced: anchor from this browser with a self-relay window scoped to Astragal (explicit bond field; sealing by @qorechain/qoreseal in the browser). KEM keys are registered by CLI — a web page never replaces an encryption key.</p>
        </div>
      )}

      {tab === 'keeper' && (
        <div style={{ marginTop: 24, display: 'grid', gap: 16 }}>
          <div className="ag-card">
            <h2 style={{ marginTop: 0 }}>Keeper</h2>
            <p>Requirements: PoP-proven ML-DSA-87 key, KEM key registered <strong>by CLI</strong>, seat claim, 1 QOR bond. Expected costs are the bond plus gas; the driver renews the EVM window.</p>
            <pre className="ag-mono" style={{ background: 'var(--ag-paper)', padding: 12, borderRadius: 12, overflowX: 'auto' }}>
{`node keeper/keeper.mjs claim-seat --epoch N
node keeper/keeper.mjs run   # ack, post shares, reconstruct`}
            </pre>
            <p style={{ color: 'var(--ag-slate)' }}>Guests add entropy but do not carry the bias-resistance claim; one honest anchor does.</p>
          </div>
          <div className="ag-card">
            <h2 style={{ marginTop: 0 }}>Seat table</h2>
            <SeatTable seats={[]} source="snapshot" />
          </div>
        </div>
      )}

      {review && (
        <SignReviewSheet
          title="Review your contribution"
          rows={[
            { key: 'Round', value: 'No open round — review unavailable', critical: true },
            { key: 'Action', value: 'guest commit (ML-DSA-87 signed)', critical: true },
            { key: 'Secret', value: 'Stored on this device first — never sent', critical: true },
            { key: 'Fee', value: 'Sponsored (judge/guest slot)' },
          ]}
          raw={'guestDigest: qorechain-msg-v1|qorechain-diana|0x<64 hex>\n(no open round — nothing to sign yet)'}
          onConfirm={() => setReview(false)}
          onCancel={() => setReview(false)}
        />
      )}
    </main>
  );
}
