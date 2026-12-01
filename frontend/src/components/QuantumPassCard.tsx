import { useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { API_URL, PROOF_TX } from '../lib/labels';
import { readHybridTx } from '../lib/qorex';

/**
 * The Quantum Pass requirements, each with its evidence. "Check on chain"
 * re-reads the QoreX transactions now: the native hybrid tx from Diana REST
 * (pqc_hybrid_verify) and the round-69 commit and reveal receipts through
 * the proof API. Nothing here passes without a live read.
 */
const HYBRID = '67E65E3FB248F56CD6D072BB5B1E11D9B41B34CECAE567347B7F18D078FE01D7';
const COMMIT = '0xd83c67e43553822e68aac62ee2b5a89c11f0466e3e03ae6f3b337c74098891c1';
const REVEAL = '0xaa270676aa7584b0e9e294119da855a73fdc95da3309890952e8263be0883319';
const R71_COMMIT = '0xb9cd589df0d8955f589864b88a1ca0b13c64b05acb31e3750beb3f05a524f857';
const WALLET = 'qor1m9rrmauflh7lkgh2fnpp3q5ggs7vlkf6xz76j6';

const short = (h: string) => `${h.slice(0, 10)}…${h.slice(-4)}`;

export function QuantumPassCard() {
  const [out, setOut] = useState<string[] | null>(null);
  const [busy, setBusy] = useState(false);
  const check = async () => {
    setBusy(true);
    setOut(null);
    const lines: string[] = [];
    try {
      const h = await readHybridTx(HYBRID, undefined, 2);
      lines.push(
        h.code === 0 && h.hybridStatus === 'verified' && h.hasPqcExtension
          ? `PASS: hybrid tx at block ${h.height.toLocaleString('en-US')}, code 0, pqc_hybrid_verify ${h.hybridStatus} (${h.algorithm}), PQCHybridSignature present.`
          : `FAIL: hybrid tx code ${h.code}, status ${h.hybridStatus ?? 'none'}, extension ${h.hasPqcExtension ? 'present' : 'absent'}.`,
      );
    } catch (e) {
      lines.push(`Could not read the hybrid tx: ${e instanceof Error ? e.message : String(e)}`);
    }
    for (const [label, hash] of [['round 69 commit signed by QoreX', COMMIT], ['round 69 reveal', REVEAL]] as const) {
      try {
        const r = await fetch(`${API_URL}/api/proof/tx/${hash}`);
        const j = (await r.json()) as { status?: string; block?: number };
        lines.push(j.status === '0x1' ? `PASS: ${label}, status 1, block ${j.block?.toLocaleString('en-US')}.` : `FAIL: ${label}, status ${j.status ?? 'unknown'}.`);
      } catch (e) {
        lines.push(`Could not read the ${label}: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
    setOut(lines);
    setBusy(false);
  };
  const rows: Array<[string, ReactNode]> = [
    ['Use create-qorechain-dapp', <>The scaffolder's output lives in <code className="ag-mono">apps/web</code>, structure kept (command in the README).</>],
    ['Connect QoreX', <><Link className="ag-tap" to="/add">/add</Link> opens on the QoreX path when the extension is installed.</>],
    ['Deploy on testnet', <>12 contracts on Diana, EVM chain id 9800, listed in the README.</>],
    ['One hybrid-signed transaction through QoreX, read back from the chain', <>Wallet <span className="ag-mono">{short(WALLET)}</span>: <Link className="ag-tap ag-mono" to={PROOF_TX(HYBRID)}>{short(HYBRID)}</Link>.</>],
    ['The QoreX key inside the app', <>QoreX signed the round-69 digest with ML-DSA-87 and the core checked it on chain: commit <Link className="ag-tap ag-mono" to={PROOF_TX(COMMIT)}>{short(COMMIT)}</Link>, reveal <Link className="ag-tap ag-mono" to={PROOF_TX(REVEAL)}>{short(REVEAL)}</Link>. Again on camera for round 71: commit <Link className="ag-tap ag-mono" to={PROOF_TX(R71_COMMIT)}>{short(R71_COMMIT)}</Link>.</>],
  ];
  return (
    <section className="ag-card" data-testid="judges-qp" style={{ marginTop: 24 }}>
      <h2 className="ag-h2" style={{ margin: 0, fontSize: 'clamp(24px, 3vw, 32px)' }}>Quantum Pass, requirement by requirement</h2>
      <ol style={{ listStyle: 'none', padding: 0, margin: '16px 0 0', display: 'grid', gap: 14 }}>
        {rows.map(([k, v], i) => (
          <li key={k} style={{ display: 'flex', gap: 12, minWidth: 0 }}>
            <span className="ag-mono" aria-hidden="true" style={{ color: 'var(--ag-ochre-text)', flexShrink: 0, whiteSpace: 'nowrap' }}>{i + 1}.</span>
            <div style={{ minWidth: 0 }}>
              <strong>{k}</strong>
              <p style={{ margin: '4px 0 0', color: 'var(--ag-slate)', overflowWrap: 'anywhere' }}>{v}</p>
            </div>
          </li>
        ))}
      </ol>
      <button type="button" className="ag-btn" data-testid="judges-qp-run" disabled={busy} onClick={() => void check()} style={{ marginTop: 16 }}>
        <span>{busy ? 'Reading the chain…' : 'Check on chain'}</span>
      </button>
      {out && (
        <ul role="status" data-testid="judges-qp-out" style={{ margin: '12px 0 0', paddingLeft: 20, overflowWrap: 'anywhere' }}>
          {out.map((l) => (
            <li key={l}>{l}</li>
          ))}
        </ul>
      )}
    </section>
  );
}
