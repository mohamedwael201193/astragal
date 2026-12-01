import { useState } from 'react';
import { Link } from 'react-router-dom';
import { API_URL, PROOF_TX } from '../lib/labels';

/**
 * Q14 and Q15 from docs/PQ_CHECKLIST.md, run live by contracts/live/run.mjs
 * (record: evidence/live-suite/Q14_Q15.json). "Re-read" fetches each
 * receipt now: the request and fulfil must have status 1, the two late
 * commits must have status 0 (reverted with Expired).
 */
const ROWS: Array<{ id: string; label: string; hash: string; want: '0x1' | '0x0'; note: string }> = [
  { id: 'q14-req', label: 'Q14 · consumer request through the router (round 27)', hash: '0xd71b33e03c40d0cd0b201bfde1b15147446bbab1db2af4ad929bbc504303fc2c', want: '0x1', note: 'request 4, bound to round 27' },
  { id: 'q14-ful', label: 'Q14 · router fulfils the consumer', hash: '0xedc11329a5e6b757910e642362e7871a897dd01822cae83f17d4a3166ba2e7ff', want: '0x1', note: 'result equals the locally derived value; callback ran' },
  { id: 'q15-sig', label: 'Q15 · validly signed commit after the deadline (round 28)', hash: '0xbb04fda89eb78a87ac662de00fb59b524b949aade3f502083e31fd226752a1e7', want: '0x0', note: 'must revert: Expired' },
  { id: 'q15-bad', label: 'Q15 · garbage-signed commit after the deadline', hash: '0x986da68bd0235e43cb1a9783edfc54fbcc0303346b5db5ad95148c57e7fc9a76', want: '0x0', note: 'must revert: Expired, before any signature check' },
];

const short = (h: string) => `${h.slice(0, 10)}…${h.slice(-4)}`;

export function LiveSuiteCard() {
  const [out, setOut] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const check = async () => {
    setBusy(true);
    setOut({});
    const next: Record<string, string> = {};
    for (const r of ROWS) {
      try {
        const res = await fetch(`${API_URL}/api/proof/tx/${r.hash}`);
        const j = (await res.json()) as { status?: string; block?: number };
        const ok = j.status === r.want;
        next[r.id] = `${ok ? 'PASS' : 'FAIL'}: status ${j.status === '0x1' ? '1' : j.status === '0x0' ? '0 (reverted)' : 'unknown'}, block ${j.block?.toLocaleString('en-US') ?? '?'}`;
      } catch (e) {
        next[r.id] = `Could not read: ${e instanceof Error ? e.message : String(e)}`;
      }
      setOut({ ...next });
    }
    setBusy(false);
  };
  return (
    <section className="ag-card" data-testid="judges-live-suite" style={{ marginTop: 24 }}>
      <h2 className="ag-h2" style={{ margin: 0, fontSize: 'clamp(24px, 3vw, 32px)' }}>Consumer callback and late entries, run live</h2>
      <p style={{ margin: '8px 0 0', color: 'var(--ag-slate)' }}>
        Two checks from the post-quantum checklist, run on Diana with fresh accounts on the earlier core. Rounds 24 to 26 stay on chain as dead rounds from a first try with too little callback gas.
      </p>
      <ol style={{ listStyle: 'none', padding: 0, margin: '16px 0 0', display: 'grid', gap: 14 }}>
        {ROWS.map((r) => (
          <li key={r.id} style={{ minWidth: 0 }}>
            <strong>{r.label}</strong>
            <p style={{ margin: '4px 0 0', color: 'var(--ag-slate)', overflowWrap: 'anywhere' }}>
              <Link className="ag-tap ag-mono" to={PROOF_TX(r.hash)}>{short(r.hash)}</Link> · {r.note}
            </p>
            {out[r.id] && <p role="status" style={{ margin: '4px 0 0' }}>{out[r.id]}</p>}
          </li>
        ))}
      </ol>
      <button type="button" className="ag-btn" data-testid="judges-live-suite-run" disabled={busy} onClick={() => void check()} style={{ marginTop: 16 }}>
        <span>{busy ? 'Reading the chain…' : 'Re-read the receipts'}</span>
      </button>
    </section>
  );
}
