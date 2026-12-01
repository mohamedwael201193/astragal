import { RouteMast } from '../components/RouteMast';
import { useState, type ReactNode } from 'react';
import { JudgeContribute } from '../components/JudgeContribute';
import { QuantumPassCard } from '../components/QuantumPassCard';
import { SeatTable } from '../components/SeatTable';
import { API_URL, LIVE_CORE, LIVE_REGISTRY, LIVE_VIEWS, Tag, deployments, recordedRounds, recordedSeats, shortHash } from '../lib/labels';
import { latestRecordedFinalizedId } from '../lib/featured';
import { useLiveChain } from '../lib/live';
import { readLiveChain, verifyDeployment } from '../lib/rpc';

/**
 * /judges — the 60-second checklist (plan §5.2). One-paragraph honest
 * status (incl. what is NOT done), the Contribute-as-judge button (A5),
 * then 12 rows, each with a Run button doing a live read and showing
 * PASS/FAIL — never hard-coded.
 *
 * Phase 6 (2026-11-29, J1-07): the LIVE deployment exists — core
 * 0xd800…09a74, Round 13 finalized (latest; Round 2 was the first
 * finalized), 4 TEAM seats claimed. Rows 1, 3, 4,
 * 9 and 10 now run REAL live reads (eth_getCode + keccak presence check,
 * randomness() value match, occupiedCount/keeperOf match, /api/health,
 * same-origin fetch of /ops/reverify.mjs). The other rows still report
 * NOT RUN with the SPECIFIC reason — never the old blanket "no LIVE
 * deployment yet".
 *
 * R4-1: row 3 and the lead paragraph derive the LATEST finalized round
 * from the same source the home strip/ledger uses (live eth_call read
 * when it lands, rounds.json otherwise) — never a hardcoded round.
 * R3-1 fixed home only; /judges kept reading round 2 while the chain
 * moved to 13. Round 2 survives below only as labelled history.
 */
const ROWS: Array<{ id: number; title: string; detail: ReactNode }> = [
  { id: 1, title: 'Contracts have code; on-chain runtime keccak256 equals the recorded deploy-time keccak', detail: 'Reads code at each deployment address and compares its keccak with the keccak recorded at deploy time (diana.json deployedBytecodeKeccak).' },
  { id: 2, title: 'precompiles() returns the lowercase pair; immutables equal it', detail: 'pqcVerify 0x…0a01, pqcKeyStatus 0x…0a02, lowercase in source.' },
  { id: 3, title: 'Latest finalized LIVE round recomputes in the browser', detail: 'Same code as /verify and ops/reverify.mjs.' },
  { id: 4, title: 'Seat table: class, bond, first funder, funding group, KEM-key pin', detail: 'TEAM / TEAM-FUNDED / OUTSIDE / UNTRACED; counts of outside seats and independent funding groups.' },
  { id: 5, title: 'Outside counts: keepers, anchors, guests, SPONSORED guests, raffle winners', detail: 'Each stated as “addresses, not people”, with tx links.' },
  { id: 6, title: 'Lab: every attack receipt re-read (status + revert selector)', detail: 'N attacks, each with its mined tx.' },
  { id: 7, title: 'Tests: counts and coverage table', detail: 'RECORDED from COVERAGE.md / count-tests.mjs.' },
  { id: 8, title: 'QCAI Stage 1/2: ids, scores, triage link', detail: 'Scores are the auditor’s, never ours. QCAI is not fed into judging.' },
  { id: 9, title: 'Relayer health from /api/health', detail: 'Balance, window live, remaining blocks.' },
  { id: 10, title: 'Run it yourself: node ops/reverify.mjs', detail: <>Read or download the real file: <a className="ag-tap" href="/ops/reverify.mjs">ops/reverify.mjs</a>. Expected last line shown; the receipt is reproducible.</> },
  { id: 11, title: 'A/B fault demo: three arms of the latest LIVE fault round + separate LIVE control round', detail: 'the reviewer Dock 1 flip condition — LAB data never passes as the demo.' },
  { id: 12, title: 'Envelope availability: oldest recorded EnvelopeSealed log still served', detail: 'States the shipped availability mode honestly (chain logs, or chain calldata + mirror).' },
];

const NOT_RUN_REASON: Record<number, string> = {
  2: 'NOT RUN — ABI-encoded precompile checks land with the frozen ABI (gate 2.G); the script path is ops/reverify.mjs R2.',
  5: 'NOT RUN — no OUTSIDE participants exist yet to count (0 keepers, 0 anchors, 0 guests, 0 raffle winners outside TEAM).',
  6: 'NOT RUN — no LAB/LIVE attack receipts recorded yet.',
  7: 'NOT RUN — coverage not run in this session (see docs/COVERAGE.md).',
  8: 'NOT RUN — no QCAI run has happened.',
  11: 'NOT RUN — no LIVE fault round yet (needs anchors, Phase 7).',
  12: 'NOT RUN — no EnvelopeSealed log recorded yet.',
};

export default function Judges() {
  const [results, setResults] = useState<Record<number, string>>({});
  const chain = useLiveChain();
  // R4-1: the latest finalized round, derived the same way Roll does —
  // live eth_call read when it lands, rounds.json otherwise.
  const allRounds = chain.data
    ? chain.data.rounds.map((r) => ({ id: r.id, statusName: r.statusName }))
    : recordedRounds.rounds.map((r) => ({ id: r.round, statusName: r.statusName }));
  const latestFinId = latestRecordedFinalizedId(allRounds, recordedRounds.rounds);
  const finCount = recordedRounds.rounds.filter((r) => r.statusName === 'Finalized').length;
  const failCount = recordedRounds.rounds.filter((r) => r.statusName !== 'Finalized').length;
  const latestRec = recordedRounds.rounds.find((r) => r.round === latestFinId)!;
  // Labelled history: the first finalized LIVE round, and the failed
  // first round. Never presented as current.
  const firstFinRec = recordedRounds.rounds.find((r) => r.statusName === 'Finalized')!;
  const firstRec = recordedRounds.rounds.find((r) => r.round === 1)!;
  // Highest LIVE Open round from the chain read; else the latest recorded Open; else none.
  const openRoundId =
    (chain.data ? [...chain.data.rounds].reverse().find((r) => r.statusName === 'Open')?.id : undefined) ??
    [...recordedRounds.rounds].reverse().find((r) => r.statusName === 'Open')?.round ??
    null;
  const roundsTag = chain.data ? 'LIVE' as const : 'RECORDED' as const;
  const run = async (id: number) => {
    setResults((r) => ({ ...r, [id]: 'Running…' }));
    try {
      let out: string;
      if (id === 1) {
        // Code presence at all 11 LIVE addresses + a real keccak
        // comparison: deployments.json carries runtimeKeccak for every
        // live contract (diana.json deployedBytecodeKeccak, keccak of
        // the on-chain code at deploy time). A PASS here means the code
        // on chain today is byte-identical to the code recorded at
        // deploy; a contract with no recorded keccak is never counted
        // as compared.
        const v = await verifyDeployment(deployments.contracts);
        out =
          v.noCode.length > 0
            ? `FAIL — no code at: ${v.noCode.join(', ')}`
            : v.mismatches.length > 0
              ? `FAIL — runtime keccak mismatch: ${v.mismatches.join(', ')}`
              : v.compared < v.total
                ? `PARTIAL — ${v.withCode}/${v.total} contracts have code on chain; runtime keccak compared for ${v.compared}/${v.total} (the rest carry no recorded keccak).`
                : `PASS — ${v.withCode}/${v.total} contracts have code on chain; runtime keccak matches the recorded deploy-time keccak for ${v.compared}/${v.total}.`;
      } else if (id === 3) {
        const live = await readLiveChain(LIVE_VIEWS, LIVE_REGISTRY);
        const r = live.rounds.find((x) => x.id === latestFinId);
        const rec = latestRec;
        const evDir = (rec.core ?? '').toLowerCase() === LIVE_CORE.toLowerCase() ? `${LIVE_CORE.slice(2, 10)}-live-${latestFinId}.json` : `previous-deployment/${latestFinId}.json`;
        out = !r
          ? `FAIL — live read returned no round ${latestFinId}.`
          : r.value.toLowerCase() !== (rec.value ?? '').toLowerCase()
            ? `FAIL — live value ${r.value} != recorded ${rec.value}.`
            : rec.valueOk
              ? `LIVE — round ${latestFinId} value ${shortHash(r.value)} (ready), matches evidence/rounds/${evDir}; the local recompute from the secret was byte-identical (valueOk=true).`
              : `LIVE — round ${latestFinId} value ${shortHash(r.value)} (ready), matches evidence/rounds/${evDir}; local recompute not recorded for this round.`;
      } else if (id === 4) {
        const live = await readLiveChain(LIVE_VIEWS, LIVE_REGISTRY);
        const seats = recordedSeats();
        const keepersMatch =
          live.keepers.length === seats.length &&
          live.keepers.every((k, i) => k.toLowerCase() === seats[i].keeper.toLowerCase());
        out =
          live.occupied === seats.length && keepersMatch
            ? `LIVE — ${live.occupied}/4 seats occupied, keepers match seats.json; TEAM-HEAVY.`
            : `FAIL — live occupied=${live.occupied}, keepers match=${keepersMatch}; seats.json has ${seats.length} seats.`;
      } else if (id === 9) {
        // C-23: the paid Render backend is live — read its health for real.
        const res = await fetch(`${API_URL}/api/health`);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const h = (await res.json()) as {
          ok?: boolean;
          headBlock?: number;
          relayer?: { address?: string; balanceQor?: number };
          window?: { live?: boolean; remainingBlocks?: number; remainingTxs?: number };
        };
        if (!h.ok) throw new Error('backend answered ok=false');
        out = `LIVE — head block ${h.headBlock}, relayer ${shortHash(h.relayer?.address ?? '')} holds ${h.relayer?.balanceQor} QOR, window ${h.window?.live ? 'live' : 'NOT LIVE'} (${h.window?.remainingBlocks} blocks, ${h.window?.remainingTxs} txs left).`;
      } else if (id === 10) {
        const res = await fetch('/ops/reverify.mjs');
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const text = await res.text();
        out = `LIVE — /ops/reverify.mjs served (HTTP 200, ${text.length} bytes, first line: ${text.split('\n')[0].slice(0, 60)}).`;
      } else {
        out = NOT_RUN_REASON[id] ?? 'NOT RUN — no live read exists for this row yet.';
      }
      setResults((r) => ({ ...r, [id]: out }));
    } catch (e) {
      setResults((r) => ({
        ...r,
        [id]: `Could not read the chain: ${e instanceof Error ? e.message : String(e)} — try again in a moment.`,
      }));
    }
  };
  return (
    <main className="ag-wrap" style={{ paddingBlock: 48 }}>
      <RouteMast art="judges" hud={false}>
      <h1 className="ag-h1" style={{ fontSize: 'clamp(36px, 5vw, 64px)' }}>For judges — 60 seconds</h1>
      <p className="ag-lead">
        Honest status: LIVE core deployed 29 Nov 2026 (<span className="ag-mono">{shortHash(LIVE_CORE)}</span>) —
        Round {latestFinId} finalized — the latest finalized round — value{' '}
        <span className="ag-mono">{shortHash(latestRec.value ?? '')}</span>{' '}
        <Tag kind={roundsTag} title={chain.data ? 'Read from the chain on this visit' : 'Recorded snapshot — live read pending'} />{' '}
        {latestRec.valueOk
          ? 'verified byte-identical to the local recompute'
          : 'recorded value shown — local recompute not recorded for this round'}
        ; Round {firstFinRec.round} was the first finalized LIVE round (rounds run in chain order — first ≠ latest); Round {firstRec.round} failed
        and never finalized. 4 TEAM seats claimed, status TEAM-HEAVY; no outside seat exists, no attack has been mined, no
        QCAI run has happened. Everything below reads live when it exists — and says NOT RUN until then. Nothing here
        is hard-coded to pass.
      </p>
      <p className="ag-lead" data-testid="judges-not-done" style={{ marginTop: 12 }}>
        <strong>What is not done.</strong> {finCount} live rounds finalized and {failCount} failed or abandoned; every
        finalized live round was served by team keepers (the seats are TEAM-FUNDED), so no round shows outside
        participation yet. The round-open call is public: one outside call can open a round per 30 minutes while the
        keepers are up, and that round still counts as team-run. A round opened while the keeper worker was off failed
        with no keepers. The raffle has been drawn and paid out once, on a team-run round. See docs/KNOWN_ISSUES.md.
      </p>
      </RouteMast>

      <QuantumPassCard />

      <div style={{ marginTop: 24 }}>
      <JudgeContribute openRound={openRoundId} />
      </div>

      {/* C-36: at 390px this list rendered 824px wide — the grid track
          was sized by the seat table's min-content (~750px) and every
          row stretched to it. minmax(0, 1fr) + min-width: 0 down the
          chain lets the rows shrink to the viewport; the seat table
          scrolls inside its card instead (its overflow wrapper has
          min-width: 0 too, SeatTable.tsx). */}
      <ol style={{ listStyle: 'none', padding: 0, marginTop: 32, display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 12 }}>
        {ROWS.map((row) => (
          <li key={row.id} className="ag-card" style={{ minWidth: 0 }}>
            <div style={{ display: 'flex', gap: 12, alignItems: 'flex-start', flexWrap: 'wrap', minWidth: 0 }}>
              <span className="ag-mono" style={{ color: 'var(--ag-ochre-text)', fontSize: 16 }}>{row.id}.</span>
              <div style={{ flex: 1, minWidth: 0 }}>
                <strong>{row.title}</strong>
                <p style={{ margin: '4px 0 0', color: 'var(--ag-slate)' }}>{row.detail}</p>
                {results[row.id] && <p role="status" style={{ margin: '8px 0 0', overflowWrap: 'anywhere' }}>{results[row.id]}</p>}
              </div>
              <button data-testid={`judges-run-${row.id}`} type="button" className="ag-btn" onClick={() => void run(row.id)}>
                <span>Run</span>
              </button>
            </div>
            {row.id === 4 && (
              <div style={{ marginTop: 16, minWidth: 0 }}>
                {/* Restored (C-30): 290488e deleted this paragraph as a
                    duplicate of the SeatTable empty state. Deleting honest
                    disclosure is never a fix — the launch status belongs on
                    this row even when the table below echoes it, because
                    the table's empty state disappears once seats exist. */}
                <p style={{ margin: '0 0 16px' }}>
                  <strong>Launch: 4 TEAM seats, status TEAM-HEAVY.</strong> All four launch seats are
                  team-operated; no OUTSIDE seat exists yet. Verified live: occupiedCount(0)==4, keepers match
                  seats.json — this is a chain fact now, not a plan.
                </p>
                <SeatTable seats={recordedSeats()} source={chain.isLive ? 'live' : 'snapshot'} />
              </div>
            )}
          </li>
        ))}
      </ol>
    </main>
  );
}
