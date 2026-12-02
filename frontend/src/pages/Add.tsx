import { RouteMast } from '../components/RouteMast';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { GuestFlow } from '../components/GuestFlow';
import { QorexPath } from '../components/QorexPath';
import { qorexNative, rememberedPath, rememberedQorexAddr, rememberPath, useQorexNative } from '../lib/qorex';
import { SeatTable } from '../components/SeatTable';
import { LIVE_REGISTRY, Tag, recordedSeats } from '../lib/labels';
import { useLiveChain } from '../lib/live';
import { readOccupiedCount } from '../lib/rpc';

type Tab = 'guest' | 'anchor' | 'keeper';
type GuestPath = 'qorex' | 'browser';

/**
 * /add — Add your randomness. Three roles on one screen: Guest (the real
 * visitor flow: key → register → contribute), Anchor and Keeper (CLI, with
 * the exact commands and their real costs).
 *
 * The guest flow is GuestFlow: it derives the account from a 12-word phrase
 * on this device, registers the ML-DSA-87 key with a hybrid-signed broadcast,
 * commits inside the live round's commit window and reveals when it opens.
 * Every button there does its real job or is disabled with the plain reason
 * next to it; there is no walk-through and no timer theatre.
 */
export default function Add() {
  const [tab, setTab] = useState<Tab>('guest');
  // The path survives a reload: an explicit choice is remembered, a QoreX
  // connection is remembered, and a late-injected QoreX still selects it.
  const native = useQorexNative();
  const [path, setPathState] = useState<GuestPath>(() => rememberedPath() ?? (qorexNative() || rememberedQorexAddr() ? 'qorex' : 'browser'));
  const setPath = (p: GuestPath) => {
    rememberPath(p);
    setPathState(p);
  };
  useEffect(() => {
    if (native && rememberedPath() !== 'browser') setPathState('qorex');
  }, [native]);
  const chain = useLiveChain();
  const [regStatus, setRegStatus] = useState<string | null>(null);
  const [regBusy, setRegBusy] = useState(false);

  /** Real live read: how many seats the registry holds, right now. */
  const checkRegistration = async () => {
    setRegBusy(true);
    setRegStatus('Reading the registry…');
    try {
      const occupied = await readOccupiedCount(LIVE_REGISTRY, 0);
      setRegStatus(`Registry live — ${occupied} of 5 seats occupied. Seat and bond terms are in the Keeper tab.`);
    } catch (e) {
      setRegStatus(
        `Could not read the registry (${e instanceof Error ? e.message : String(e)}) — the registry is deployed; retry in a moment.`,
      );
    } finally {
      setRegBusy(false);
    }
  };

  return (
    <main className="ag-wrap" style={{ paddingBlock: 48 }}>
      <RouteMast art="add" scrollFill>
      <h1 className="ag-h1" style={{ fontSize: 'clamp(36px, 5vw, 64px)' }}>Add your randomness</h1>
      <p className="ag-lead">Sign with your QoreX wallet, or with a key made on this device. Either way the chain checks an ML-DSA-87 signature.</p>
      </RouteMast>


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
        <>
          <div className="ag-path" role="group" aria-label="How to sign">
            <button type="button" className="ag-path__opt" aria-pressed={path === 'qorex'} data-testid="add-path-qorex" onClick={() => setPath('qorex')}>
              <span className="ag-path__t">With QoreX</span>
              <span className="ag-path__s">Your wallet&rsquo;s own post-quantum key signs. One hybrid transaction, read back from the chain, then your commit.</span>
            </button>
            <button type="button" className="ag-path__opt" aria-pressed={path === 'browser'} data-testid="add-path-browser" onClick={() => setPath('browser')}>
              <span className="ag-path__t">No wallet</span>
              <span className="ag-path__s">A 12-word key made in this browser. Registration and gas are sponsored.</span>
            </button>
          </div>
          <details className="ag-why" data-testid="add-why-qorex">
            <summary>Why QoreX, and not MetaMask?</summary>
            <p>
              Every write here is a commit signed with ML-DSA-87, which the core checks with pqcVerify against the key registered for your
              address. MetaMask holds only a secp256k1 key, so it cannot sign a commit the core accepts. On QoreChain an EVM account also needs an
              open EVM authorization window before it can send at all. So this site signs with QoreX, or with a key made in this browser.
            </p>
            <p>
              Reading needs no wallet: <Link className="ag-tap" to="/verify">Verify</Link> and <Link className="ag-tap" to="/account">Account</Link> read
              the chain directly. The create-qorechain-dapp starter in <span className="ag-mono">apps/web</span> also lists MetaMask through RainbowKit,
              for reads and plain sends that need such a window.
            </p>
          </details>
          {path === 'qorex' ? <QorexPath /> : <GuestFlow />}
        </>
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
        <div style={{ marginTop: 24, display: 'grid', gap: 16, gridTemplateColumns: 'minmax(0, 1fr)' }}>
          <div className="ag-card">
            <h2 style={{ marginTop: 0 }}>Keeper</h2>
            <p>Requirements: PoP-proven ML-DSA-87 key, KEM key registered <strong>by CLI</strong>, seat claim, 1 QOR bond. Expected costs are the bond plus gas; the driver renews the EVM window.</p>
            <pre className="ag-mono" style={{ background: 'var(--ag-paper)', padding: 12, borderRadius: 12, overflowX: 'auto' }}>
{`node keeper/keeper.mjs claim-seat --epoch N
node keeper/keeper.mjs run   # ack, post shares, reconstruct`}
            </pre>
            <p style={{ color: 'var(--ag-slate)' }}>Guests add entropy but do not carry the bias-resistance claim; one honest anchor does.</p>
            <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'center' }}>
              <button data-testid="add-check-registration" type="button" className="ag-btn" disabled={regBusy} onClick={() => void checkRegistration()}>
                <span>{regBusy ? 'Reading…' : 'Check the seat registry'}</span>
              </button>
              {regStatus && <span role="status" style={{ color: 'var(--ag-slate)' }}>{regStatus}</span>}
            </div>
          </div>
          <div className="ag-card">
            <h2 style={{ marginTop: 0 }}>
              Seat table {chain.isLive ? <Tag kind="LIVE" title="Read from the live chain" /> : <Tag kind="SNAPSHOT" title="Recorded snapshot" />}
            </h2>
            <SeatTable seats={recordedSeats()} source={chain.isLive ? 'live' : 'snapshot'} />
          </div>
        </div>
      )}

      <p style={{ color: 'var(--ag-slate)', marginTop: 32 }}>
        Round status and the judge checklist live on <Link className="ag-tap" to="/">Roll</Link> and{' '}
        <Link className="ag-tap" to="/judges">Judges</Link>.
      </p>
    </main>
  );
}
