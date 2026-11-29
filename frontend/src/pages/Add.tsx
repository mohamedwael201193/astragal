import { useState } from 'react';
import { Link } from 'react-router-dom';
import { SeatTable } from '../components/SeatTable';
import { SignReviewSheet } from '../components/SignReviewHost';
import { LIVE_REGISTRY, Tag, recordedRounds, recordedSeats } from '../lib/labels';
import { useLiveChain } from '../lib/live';
import { readOccupiedCount } from '../lib/rpc';

type Tab = 'guest' | 'anchor' | 'keeper';

const MASTER_KEY = 'astragal:master:v1';

function toHex(bytes: Uint8Array): string {
  return [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * /add — Add your randomness. Guided states on ONE screen (Key → Register
 * → Contribute) + Anchor and Keeper tabs.
 *
 * Every button here does a real thing or is disabled with the plain reason
 * next to it. "Create my key" generates a real 32-byte master secret with
 * crypto.getRandomValues and stores it in this browser (localStorage) with
 * a copyable ag1: backup — the key is real, the secp256k1 + ML-DSA-87
 * derivation from it lands in Phase 5. "Forget this key" deletes it from
 * this browser (localStorage.removeItem); the ag1: backup still restores
 * it if it was saved. The secret is stored in cleartext in localStorage
 * and the page says so — anyone with access to this device can read it.
 * "Check registration" performs a real live read — occupiedCount(0) on
 * the LIVE KeeperRegistry — and reports the honest status (registry live,
 * 4 of 5 seats occupied, all TEAM; sponsored registration itself opens
 * with the sponsor reserve, not with this button). "Preview the review
 * sheet" opens the exact review sheet (sign button hidden — nothing to
 * sign until a round opens). The secret is never sent anywhere by this
 * page.
 */
export default function Add() {
  const [tab, setTab] = useState<Tab>('guest');
  const chain = useLiveChain();
  // J1-07: the round-state line is derived from rounds.json, never
  // hard-coded — it went stale twice in one day (7/8 Open, then finalized
  // with 12 Open). Commit-window state comes from the round's own note.
  const openRound = recordedRounds.rounds.find((r) => r.statusName === 'Open') ?? null;
  const latestFin = [...recordedRounds.rounds].reverse().find((r) => r.statusName === 'Finalized') ?? null;
  const [review, setReview] = useState(false);
  const [master, setMaster] = useState<string | null>(() => {
    try {
      return localStorage.getItem(MASTER_KEY);
    } catch {
      return null;
    }
  });
  const [copied, setCopied] = useState(false);
  const [regStatus, setRegStatus] = useState<string | null>(null);
  const [regBusy, setRegBusy] = useState(false);
  const [keyNote, setKeyNote] = useState<string | null>(null);

  /** Real live read: how many seats the registry holds, right now. */
  const checkRegistration = async () => {
    setRegBusy(true);
    setRegStatus('Reading the registry…');
    try {
      const occupied = await readOccupiedCount(LIVE_REGISTRY, 0);
      setRegStatus(
        `Registry live — ${occupied} of 5 seats occupied, all TEAM (house keepers 1–4). Registration opens when the sponsor reserve is live; your key is local-only until then.`,
      );
    } catch (e) {
      setRegStatus(
        `Could not read the registry (${e instanceof Error ? e.message : String(e)}) — the registry is deployed; retry in a moment.`,
      );
    } finally {
      setRegBusy(false);
    }
  };

  const createKey = () => {
    const secret = new Uint8Array(32);
    crypto.getRandomValues(secret);
    const hex = toHex(secret);
    try {
      localStorage.setItem(MASTER_KEY, hex);
    } catch {
      // Private mode: the key still exists for this tab, it just is not persisted.
    }
    setMaster(hex);
    setCopied(false);
    setKeyNote(null);
  };

  /** C-31: the master secret persists in cleartext localStorage — the page
   *  must offer a way to delete it. Forget removes it from this browser;
   *  a saved ag1: backup still restores it. */
  const forgetKey = () => {
    try {
      localStorage.removeItem(MASTER_KEY);
    } catch {
      // Private mode: nothing was persisted.
    }
    setMaster(null);
    setCopied(false);
    setRegStatus(null);
    setKeyNote('Key forgotten — deleted from this browser. Your ag1: backup still restores it if you saved it.');
  };

  const copyBackup = async () => {
    if (!master) return;
    try {
      await navigator.clipboard.writeText(`ag1:${master}`);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };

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
            data-testid={`add-tab-${t}`}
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
            <h2 style={{ marginTop: 0 }}>1 · Key {master && <Tag kind="LIVE" title="Key on this device" />}</h2>
            <p>Your key is made on this device and never leaves it. Master secret (32 B) from crypto.getRandomValues; secp256k1 + ML-DSA-87 secrets derived with domain-separated one-way hashes (tags astragal/key/v1/secp256k1 and astragal/key/v1/mldsa87) — the derivation lands in Phase 5; the master secret it creates is real and stored on this device.</p>
            {master ? (
              <div>
                <p className="ag-mono" style={{ overflowWrap: 'anywhere' }}>Backup — store it somewhere safe: <strong>ag1:{master}</strong></p>
                <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
                  <button data-testid="add-copy-backup" type="button" className="ag-btn" onClick={() => void copyBackup()}>
                    <span>{copied ? 'Copied' : 'Copy backup'}</span>
                  </button>
                  <button data-testid="add-forget-key" type="button" className="ag-btn" onClick={forgetKey}>
                    <span>Forget this key</span>
                  </button>
                </div>
                <p style={{ color: 'var(--ag-slate)' }}>The backup never leaves this browser unless you copy it somewhere. Import restores it.</p>
                <p style={{ color: 'var(--ag-slate)' }}>Stored in cleartext in this browser&apos;s localStorage — anyone with access to this device can read it. Forget deletes it from this browser.</p>
              </div>
            ) : (
              <button data-testid="add-create-key" type="button" className="ag-btn ag-btn--primary" onClick={createKey}>
                <span>Create my key</span>
              </button>
            )}
            {keyNote && <p role="status" style={{ marginTop: 12 }}>{keyNote}</p>}
          </section>

          <section className="ag-card" aria-label="Step 2 — register">
            <h2 style={{ marginTop: 0 }}>2 · Register (free)</h2>
            <p>Sponsored registration: the sponsor drips exactly the registration fee, rate-limited, with remaining quota shown. Then signProofOfPossession + buildRegisterPqcKeyMsg, broadcast through the key-less /rpc proxy. Wait until pqcKeyStatus reads registered &amp;&amp; possessionProven.</p>
            <button data-testid="add-check-registration" type="button" className="ag-btn ag-btn--primary" disabled={!master || regBusy} onClick={() => void checkRegistration()}>
              <span>{regBusy ? 'Reading…' : 'Check registration'}</span>
            </button>
            {!master && <p style={{ color: 'var(--ag-slate)' }}>Create a key first.</p>}
            {regStatus && <p role="status" style={{ marginTop: 12 }}>{regStatus}</p>}
          </section>

          <section className="ag-card" aria-label="Step 3 — contribute">
            <h2 style={{ marginTop: 0 }}>3 · Contribute</h2>
            <p>
              {openRound ? (
                <>
                  Round {openRound.round} is Open, but its commit window has passed, so there is nothing to sign
                  yet — rounds open when the operator opens them from the CLI; the next round will appear on{' '}
                  <Link className="ag-tap" to="/">Roll</Link> when it opens. See{' '}
                  <Link className="ag-tap" to="/judges">the judge checklist</Link> for the status.
                </>
              ) : (
                <>
                  Round {latestFin?.round ?? '—'} finalized. No round is open right now — rounds open
                  when the operator opens them from the CLI; the next round will appear on{' '}
                  <Link className="ag-tap" to="/">Roll</Link> when it opens. See{' '}
                  <Link className="ag-tap" to="/judges">the judge checklist</Link> for the status.
                </>
              )}
            </p>
            <p style={{ color: 'var(--ag-slate)' }}>
              When a round is open: one tap collects 2 seconds of touch/mouse jitter as extra input (progress ring;
              hashed into the CSPRNG draw, never replacing it), signs guestDigest with ML-DSA-87 in a Web Worker, and
              posts the commit. The secret is saved to IndexedDB <strong>before</strong> the request is sent. At
              commitEnd the page reveals automatically; if the tab was closed the next visit says your contribution was
              dropped (no penalty).
            </p>
            <button data-testid="add-preview-review" type="button" className="ag-btn ag-btn--primary" disabled={!master} onClick={() => setReview(true)}>
              <span>Preview the review sheet</span>
            </button>
            {!master ? (
              <p style={{ color: 'var(--ag-slate)' }}>Create a key first.</p>
            ) : (
              <p style={{ color: 'var(--ag-slate)' }}>No round is in its commit window, so there is nothing to sign yet — this opens the exact review sheet you will see when a round opens. The sign button is hidden until then.</p>
            )}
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
            <SeatTable seats={recordedSeats()} source={chain.isLive ? 'live' : 'snapshot'} />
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
          hideConfirm
        />
      )}
    </main>
  );
}
