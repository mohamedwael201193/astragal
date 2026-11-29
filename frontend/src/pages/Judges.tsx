import { useState } from 'react';
import { JudgeContribute } from '../components/JudgeContribute';
import { SeatTable } from '../components/SeatTable';
import { Tag } from '../lib/labels';

/**
 * /judges — the 60-second checklist (plan §5.2). One-paragraph honest
 * status (incl. what is NOT done), the Contribute-as-judge button (A5),
 * then 12 rows, each with a Run button doing a live read and showing
 * PASS/FAIL — never hard-coded.
 */
const ROWS: Array<{ id: number; title: string; detail: string }> = [
  { id: 1, title: 'Contracts have code; runtime keccak256 equals deployments/diana.json', detail: 'Reads code at each deployment address and compares the hash.' },
  { id: 2, title: 'precompiles() returns the lowercase pair; immutables equal it', detail: 'pqcVerify 0x…0a01, pqcKeyStatus 0x…0a02, lowercase in source.' },
  { id: 3, title: 'Latest finalized LIVE round recomputes in the browser', detail: 'Same code as /verify and ops/reverify.mjs.' },
  { id: 4, title: 'Seat table: class, bond, first funder, funding group, KEM-key pin', detail: 'TEAM / TEAM-FUNDED / OUTSIDE / UNTRACED; counts of outside seats and independent funding groups.' },
  { id: 5, title: 'Outside counts: keepers, anchors, guests, SPONSORED guests, raffle winners', detail: 'Each stated as “addresses, not people”, with tx links.' },
  { id: 6, title: 'Lab: every attack receipt re-read (status + revert selector)', detail: 'N attacks, each with its mined tx.' },
  { id: 7, title: 'Tests: counts and coverage table', detail: 'RECORDED from COVERAGE.md / count-tests.mjs.' },
  { id: 8, title: 'QCAI Stage 1/2: ids, scores, triage link', detail: 'Scores are the auditor’s, never ours. QCAI is not fed into judging.' },
  { id: 9, title: 'Relayer health from /api/health', detail: 'Balance, window live, remaining blocks.' },
  { id: 10, title: 'Run it yourself: node ops/reverify.mjs', detail: 'Expected last line shown; the receipt is reproducible.' },
  { id: 11, title: 'A/B fault demo: three arms of the latest LIVE fault round + separate LIVE control round', detail: 'Judge 1 Dock 1 flip condition — LAB data never passes as the demo.' },
  { id: 12, title: 'Envelope availability: oldest recorded EnvelopeSealed log still served', detail: 'States the shipped availability mode honestly (chain logs, or chain calldata + mirror).' },
];

export default function Judges() {
  const [results, setResults] = useState<Record<number, string>>({});
  const run = (id: number) => {
    // Live reads land in Phase 5 (each row calls the chain/API). Until the
    // contracts are deployed, a row honestly reports NOT RUN, never PASS.
    setResults((r) => ({ ...r, [id]: 'NOT RUN — no LIVE deployment yet' }));
  };
  return (
    <main className="ag-wrap" style={{ paddingBlock: 48 }}>
      <h1 className="ag-h1" style={{ fontSize: 'clamp(36px, 5vw, 64px)' }}>For judges — 60 seconds</h1>
      <p className="ag-lead">
        Honest status: contracts are written and compiling (Builder 1), no LIVE or LAB deployment exists yet, no round
        has finalized, no outside seat exists, no attack has been mined, no QCAI run has happened. Everything below
        reads live when it exists — and says NOT RUN until then. Nothing here is hard-coded to pass.
      </p>

      <div style={{ marginTop: 24 }}>
        <JudgeContribute openRound={null} />
      </div>

      <ol style={{ listStyle: 'none', padding: 0, marginTop: 32, display: 'grid', gap: 12 }}>
        {ROWS.map((row) => (
          <li key={row.id} className="ag-card">
            <div style={{ display: 'flex', gap: 12, alignItems: 'flex-start', flexWrap: 'wrap' }}>
              <span className="ag-mono" style={{ color: 'var(--ag-ochre)', fontSize: 16 }}>{row.id}.</span>
              <div style={{ flex: 1, minWidth: 240 }}>
                <strong>{row.title}</strong>
                <p style={{ margin: '4px 0 0', color: 'var(--ag-slate)' }}>{row.detail}</p>
                {results[row.id] && <p role="status" style={{ margin: '8px 0 0' }}>{results[row.id]}</p>}
              </div>
              <button data-testid={`judges-run-${row.id}`} type="button" className="ag-btn" onClick={() => run(row.id)}>
                <span>Run</span>
              </button>
            </div>
            {row.id === 4 && (
              <div style={{ marginTop: 16 }}>
                <SeatTable seats={[]} source="snapshot" />
                <p style={{ color: 'var(--ag-slate)' }}>
                  Launch: 4 TEAM seats, status <strong>TEAM-HEAVY</strong> <Tag kind="SNAPSHOT" title="Launch plan — the registry is not deployed yet" />. The status
                  shown is always the one the chain shows.
                </p>
              </div>
            )}
          </li>
        ))}
      </ol>
    </main>
  );
}
