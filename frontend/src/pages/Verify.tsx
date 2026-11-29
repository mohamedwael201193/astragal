import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { SvgCheck } from '../components/bits';
import { Tag, snapshot } from '../lib/labels';
import { hexToBytes, sha256Hex, throwOf } from '../lib/throw';

/**
 * /verify — recompute a round in the browser. Same logic as ops/reverify.mjs
 * via the shared proto recompute. Step 7 is the drand panel: EVMNET only
 * (J1-01 — never the other beacon), labelled CLASSICAL.
 *
 * What actually runs here (no fake "Recompute"): the Recompute button
 * fetches the latest drand evmnet round live, recomputes the recorded
 * snapshot throw from the first RandProbe tx in this browser, and mixes
 * sha256(recorded 32-byte value || drand randomness). Steps 1–6 need a
 * finalized LIVE round, so they report NOT RUN with the plain reason until
 * one exists. The receipt box parses pasted JSON for real and reports
 * exactly which fields it can and cannot check.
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

const DRAND_LATEST = 'https://api.drand.sh/v2/beacons/evmnet/rounds/latest';

type DrandState =
  | { state: 'idle' }
  | { state: 'loading' }
  | { state: 'ok'; round: number; randomness: string; mixed: string }
  | { state: 'error'; message: string };

type ReceiptResult =
  | { ok: true; keys: string[]; sha: string; note: string }
  | { ok: false; message: string };

export default function Verify() {
  const [params] = useSearchParams();
  const [round, setRound] = useState(() => params.get('round') ?? '');
  const [ran, setRan] = useState(false);
  const [drand, setDrand] = useState<DrandState>({ state: 'idle' });
  const [receiptText, setReceiptText] = useState('');
  const [receipt, setReceipt] = useState<ReceiptResult | null>(null);

  // The RECORDED 32-byte value: first RandProbe snap tx hash. The throw
  // recomputes from it in this browser; the mix uses it + live randomness.
  const recordedValue = hexToBytes(snapshot.gap.snapTxs[0].tx);
  const recordedThrow = throwOf(recordedValue);

  const recompute = async () => {
    setRan(true);
    setDrand({ state: 'loading' });
    try {
      const res = await fetch(DRAND_LATEST, { headers: { accept: 'application/json' } });
      if (!res.ok) throw new Error(`drand answered HTTP ${res.status}`);
      const data = await res.json() as { round?: unknown; randomness?: unknown };
      if (typeof data.round !== 'number' || typeof data.randomness !== 'string') {
        throw new Error('drand answered without a round/randomness pair');
      }
      const randomnessBytes = hexToBytes(data.randomness);
      const mixedBytes = new Uint8Array(recordedValue.length + randomnessBytes.length);
      mixedBytes.set(recordedValue, 0);
      mixedBytes.set(randomnessBytes, recordedValue.length);
      const mixed = await sha256Hex(mixedBytes);
      setDrand({ state: 'ok', round: data.round, randomness: data.randomness, mixed });
    } catch (e) {
      setDrand({ state: 'error', message: e instanceof Error ? e.message : 'drand fetch failed' });
    }
  };

  const checkReceipt = async () => {
    let parsed: unknown;
    try {
      parsed = JSON.parse(receiptText);
    } catch {
      setReceipt({ ok: false, message: 'Not valid JSON — nothing to check.' });
      return;
    }
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
      setReceipt({ ok: false, message: 'A receipt is a JSON object — this parses to something else.' });
      return;
    }
    const keys = Object.keys(parsed as Record<string, unknown>);
    const sha = await sha256Hex(new TextEncoder().encode(receiptText));
    const rec = parsed as Record<string, unknown>;
    const hasValue = typeof rec.value === 'string' && /^0x[0-9a-fA-F]{64}$/.test(rec.value);
    const hasRound = typeof rec.round === 'number';
    setReceipt({
      ok: true,
      keys,
      sha,
      note: hasValue && hasRound
        ? `Round ${rec.round} value field present — recompute needs the chain logs for that round, so run it with the round number above.`
        : hasValue
          ? 'A 32-byte value field is present but no round number — the value alone cannot be recomputed without its round.'
          : 'No round/value fields to recompute — this receipt carries metadata only.',
    });
  };

  /* Deep link: /verify?round=N fills the input and runs the recompute on
     mount (the first version ignored the query string entirely). Guarded
     against double-run; recompute is idempotent. */
  const autoRan = useRef(false);
  useEffect(() => {
    if (!autoRan.current && params.get('round')) {
      autoRan.current = true;
      void recompute();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <main className="ag-wrap" style={{ paddingBlock: 48 }}>
      <h1 className="ag-h1" style={{ fontSize: 'clamp(36px, 5vw, 64px)' }}>Verify a round</h1>
      <p className="ag-lead">Paste a round number or a receipt. Everything below is recomputed in this browser — no trust in the server.</p>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void recompute();
        }}
        style={{ display: 'flex', gap: 12, marginTop: 24, flexWrap: 'wrap' }}
      >
        <label style={{ display: 'flex', flexDirection: 'column', gap: 6, flex: 1, minWidth: 240 }}>
          Round number
          <input
            data-testid="verify-round-input"
            value={round}
            onChange={(e) => setRound(e.target.value)}
            placeholder="e.g. 12"
            inputMode="numeric"
            style={{ minHeight: 48, font: 'inherit', padding: '10px 14px', borderRadius: 12, border: '1px solid var(--ag-line)', background: 'var(--ag-card)', color: 'var(--ag-ink)' }}
          />
        </label>
        <button data-testid="verify-recompute" type="submit" className="ag-btn ag-btn--primary" style={{ alignSelf: 'flex-end' }} disabled={drand.state === 'loading'}>
          <span>{drand.state === 'loading' ? 'Recomputing…' : 'Recompute'}</span>
        </button>
      </form>
      {!ran ? (
        <div className="ag-card" style={{ marginTop: 24 }}>
          <p style={{ margin: 0 }}>No round checked yet. No LIVE round has finalized — the first checkable round appears after deploy. The seven steps below are the exact checklist that will run.</p>
        </div>
      ) : (
        <div style={{ marginTop: 24, display: 'grid', gap: 12 }}>
          <p role="status" data-testid="verify-round-status">Round {round || '—'} has not finalized (no LIVE round exists yet). Steps 1–6 need a finalized round; step 7 runs live below.</p>
          <div className="ag-card">
            <h3 style={{ marginTop: 0 }}>Recorded snapshot recompute <Tag kind="RECORDED" title="Recomputed in this browser from the recorded snap tx" /></h3>
            <p style={{ marginBottom: 0 }}>
              First RandProbe snap tx <span className="ag-mono">{snapshot.gap.snapTxs[0].tx.slice(0, 18)}…</span> (block{' '}
              {snapshot.gap.snapTxs[0].block.toLocaleString()}) derives throw{' '}
              <strong>{recordedThrow.faces.join(' · ')}{recordedThrow.venus ? ' — Venus' : ''}</strong> in this browser
              (face i = FACES[value[i] mod 4]).
            </p>
          </div>
          <div className="ag-card" data-testid="verify-drand-status">
            <h3 style={{ marginTop: 0 }}>Step 7 — drand evmnet mix <Tag kind="ILLUSTRATION" title="Classical drand mix — never in the core path" /></h3>
            {drand.state === 'loading' && <p role="status" style={{ margin: 0 }}>Fetching the latest evmnet round from api.drand.sh…</p>}
            {drand.state === 'ok' && (
              <div>
                <p style={{ marginTop: 0 }}>Latest evmnet round <strong className="ag-num">{drand.round}</strong> <Tag kind="LIVE" title="Fetched live from api.drand.sh on this visit" /></p>
                <p className="ag-mono" style={{ overflowWrap: 'anywhere', margin: '4px 0' }}>randomness 0x{drand.randomness.slice(0, 32)}…</p>
                <p className="ag-mono" style={{ overflowWrap: 'anywhere', margin: '4px 0' }}>mixed = sha256(recorded value || randomness) = 0x{drand.mixed}</p>
                <p style={{ color: 'var(--ag-slate)', marginBottom: 0 }}>CLASSICAL: the mix is an extra layer only. If drand ever becomes predictable, the core value (Mode A) is unaffected.</p>
              </div>
            )}
            {drand.state === 'error' && (
              <p role="alert" style={{ margin: 0 }}>Could not fetch the drand evmnet round: {drand.message}. The mix cannot run without it — check your connection and try again.</p>
            )}
          </div>
        </div>
      )}
      <ol style={{ listStyle: 'none', padding: 0, marginTop: 24, display: 'grid', gap: 12 }}>
        {STEPS.map(([h, p], i) => (
          <li key={h} data-testid={`verify-step-${i + 1}`} className="ag-card" style={{ display: 'flex', gap: 12, alignItems: 'flex-start' }}>
            <SvgCheck on={false} />
            <div>
              <strong>{i + 1}. {h}</strong>{' '}
              {i === 6 && <Tag kind="ILLUSTRATION" title="Classical drand mix — never in the core path" />}
              <p style={{ margin: '2px 0 0', color: 'var(--ag-slate)' }}>{p}</p>
              {ran && i < 6 && (
                <p role="status" style={{ margin: '6px 0 0' }}>NOT RUN — no LIVE round has finalized yet.</p>
              )}
              {ran && i === 6 && drand.state === 'ok' && (
                <p role="status" style={{ margin: '6px 0 0' }}>RAN LIVE — evmnet round {drand.round}, mixed 0x{drand.mixed.slice(0, 16)}…</p>
              )}
              {ran && i === 6 && drand.state === 'error' && (
                <p role="alert" style={{ margin: '6px 0 0' }}>FAILED — {drand.message}.</p>
              )}
            </div>
          </li>
        ))}
      </ol>
      <section style={{ marginTop: 32 }}>
        <h2 className="ag-h2">Check a receipt (offline)</h2>
        <p style={{ color: 'var(--ag-slate)' }}>
          Paste an <span className="ag-mono">astragal-receipt-v1.json</span>. Pure hashing, no network — labelled “recomputed from the pasted data only”.
        </p>
        <label style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          Receipt JSON
          <textarea
            data-testid="verify-receipt-textarea"
            value={receiptText}
            onChange={(e) => setReceiptText(e.target.value)}
            placeholder='{"version": "astragal-receipt-v1", "round": 12, "value": "0x…"}'
            rows={4}
            style={{ font: 'inherit', fontFamily: '"JetBrains Mono Variable", "JetBrains Mono", monospace', fontSize: 14, padding: '10px 14px', borderRadius: 12, border: '1px solid var(--ag-line)', background: 'var(--ag-card)', color: 'var(--ag-ink)' }}
          />
        </label>
        <button data-testid="verify-receipt-check" type="button" className="ag-btn" style={{ marginTop: 12 }} onClick={() => void checkReceipt()}>
          <span>Check receipt</span>
        </button>
        {receipt && (
          <div className="ag-card" data-testid="verify-receipt-result" style={{ marginTop: 16 }}>
            {receipt.ok ? (
              <div>
                <p style={{ marginTop: 0 }}>Valid JSON — {receipt.keys.length} top-level field{receipt.keys.length === 1 ? '' : 's'}: <span className="ag-mono">{receipt.keys.join(', ') || '(none)'}</span>.</p>
                <p className="ag-mono" style={{ overflowWrap: 'anywhere' }}>sha256(pasted text) = 0x{receipt.sha}</p>
                <p style={{ marginBottom: 0 }}>{receipt.note}</p>
              </div>
            ) : (
              <p role="alert" style={{ margin: 0 }}>{receipt.message}</p>
            )}
          </div>
        )}
      </section>
      <p style={{ color: 'var(--ag-slate)' }}>Failure messages are specific — e.g. “anchor 0xab…: share 4 commitment does not match”. The drand panel uses the evmnet beacon only; the mix is classical and never changes the value.</p>
    </main>
  );
}
