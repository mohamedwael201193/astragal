import { RouteMast } from '../components/RouteMast';
import { useState, type ReactNode } from 'react';
import { JudgeContribute } from '../components/JudgeContribute';
import { QuantumPassCard } from '../components/QuantumPassCard';
import { LiveSuiteCard } from '../components/LiveSuiteCard';
import { SeatTable } from '../components/SeatTable';
import { API_URL, LIVE_CORE, LIVE_REGISTRY, LIVE_VIEWS, Tag, deployments, recordedRounds, recordedSeats, shortHash } from '../lib/labels';
import { latestRecordedFinalizedId } from '../lib/featured';
import { useLiveChain } from '../lib/live';
import { useCadence } from '../lib/head';
import { readLiveChain, readOccupiedCount, verifyDeployment } from '../lib/rpc';
import { rowAttacks, rowEnvelopes, rowFaultPair, rowParticipants, rowPrecompiles, rowTests } from '../lib/judgeRows';

const REPO = 'https://github.com/mohamedwael201193/astragal';
const QCAI_1 = 'https://dashboard.qorechain.io/audits/QCAIA-1796178514400-7566592B';
const QCAI_2 = 'https://dashboard.qorechain.io/audits/QCAIA-1796178572204-D0AB9E87';

/**
 * /judges: the 60-second checklist. An honest status paragraph, the
 * contribute button, then 12 rows. Each Run button does a live read (or, for
 * the test counts, shows the recorded run and where CI re-runs it). The QCAI
 * row shows the two recorded dashboard audits; a page cannot re-run them.
 */
const ROWS: Array<{ id: number; title: string; detail: ReactNode }> = [
  { id: 1, title: 'Contracts have code; on-chain runtime keccak256 equals the recorded deploy-time keccak', detail: 'Reads code at each deployment address and compares its keccak with the keccak recorded at deploy time (diana.json deployedBytecodeKeccak).' },
  { id: 2, title: 'precompiles() returns the lowercase pair; immutables equal it', detail: 'pqcVerify 0x…0a01, pqcKeyStatus 0x…0a02, lowercase in source.' },
  { id: 3, title: 'Latest finalized LIVE round recomputes in the browser', detail: 'Same code as /verify and ops/reverify.mjs.' },
  { id: 4, title: 'Seat table: class, bond, first funder, funding group, KEM-key pin', detail: 'TEAM / TEAM-FUNDED / OUTSIDE / UNTRACED; counts of outside seats and independent funding groups.' },
  { id: 5, title: 'Outside counts: keepers, anchors, guests, SPONSORED guests, raffle winners', detail: 'Each stated as “addresses, not people”, with tx links.' },
  { id: 6, title: 'Attacks: every mined attack receipt re-read', detail: 'Mined attack receipts re-read now; the rest are named with where they run.' },
  { id: 7, title: 'Tests: counts and coverage table', detail: 'Recorded counts with their date and source; CI re-runs them on every push.' },
  { id: 8, title: 'QCAI audits: report ids, scores, our verdict on every finding', detail: <>Scores are the auditor’s, never ours. Reports: <a className="ag-tap" href={QCAI_1}>Astragal.flat.sol</a> and <a className="ag-tap" href={QCAI_2}>AstragalConsumers.flat.sol</a>. Verdicts and test names: <a className="ag-tap" href={`${REPO}/blob/main/docs/AUDIT.md`}>docs/AUDIT.md</a>.</> },
  { id: 9, title: 'Relayer health from /api/health', detail: 'Balance, window live, remaining blocks.' },
  { id: 10, title: 'Run it yourself: node ops/reverify.mjs', detail: <>Read or download the real file: <a className="ag-tap" href="/ops/reverify.mjs">ops/reverify.mjs</a>. Expected last line shown; the receipt is reproducible.</> },
  { id: 11, title: 'Fault and control pair: an anchor goes silent, the keepers rebuild its secret', detail: 'Both round values re-read from the chain and compared with the record. Shown in full on /broken.' },
  { id: 12, title: 'Envelope availability: every EnvelopeSealed log, and the oldest still served', detail: 'States the shipped availability mode honestly (chain logs, or chain calldata + mirror).' },
];

const RECORDED_AUDIT =
  'RECORDED · QCAI ran twice on 2 Dec 2026, 150 testnet QOR each. Astragal.flat.sol: 72/100, MEDIUM (report QCAIA-1796178514400-7566592B). AstragalConsumers.flat.sol: 75/100, MEDIUM (report QCAIA-1796178572204-D0AB9E87). Of 11 findings, 9 are false positives or not applicable and 2 are real limits (a raffle refund loop that grows with funders, and a callback that a fulfiller can under-gas when it needs about 540k gas); both are documented and covered by tests, and no contract was changed. Each verdict and its test names are in docs/AUDIT.md.';

export default function Judges() {
  const [results, setResults] = useState<Record<number, string>>({});
  const chain = useLiveChain();
  const cadence = useCadence();
  // R4-1: the latest finalized round, derived the same way Roll does —
  // live eth_call read when it lands, rounds.json otherwise.
  const allRounds = chain.data
    ? chain.data.rounds.map((r) => ({ id: r.id, statusName: r.statusName }))
    : recordedRounds.rounds.map((r) => ({ id: r.round, statusName: r.statusName }));
  const latestFinId = latestRecordedFinalizedId(allRounds, recordedRounds.rounds);
  // The newest finalized round on chain (any round, not only recorded ones).
  const liveFin = chain.data ? [...chain.data.rounds].reverse().find((r) => r.statusName === 'Finalized') : undefined;
  const finCount = chain.data ? chain.data.rounds.filter((r) => r.statusName === 'Finalized').length : recordedRounds.rounds.filter((r) => r.statusName === 'Finalized').length;
  const failCount = chain.data ? chain.data.rounds.filter((r) => r.statusName === 'Failed').length : recordedRounds.rounds.filter((r) => r.statusName === 'Failed').length;
  const latestRec = recordedRounds.rounds.find((r) => r.round === latestFinId)!;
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
        const r = [...live.rounds].reverse().find((x) => x.statusName === 'Finalized');
        const rec = r ? recordedRounds.rounds.find((x) => x.round === r.id) : undefined;
        out = !r
          ? 'FAIL · the live read found no finalized round.'
          : rec && rec.value && r.value.toLowerCase() !== rec.value.toLowerCase()
            ? `FAIL · round ${r.id}: live value ${r.value} differs from the record ${rec.value}.`
            : `LIVE · round ${r.id} is the newest finalized round, value ${shortHash(r.value)} (ready)${rec ? ', equal to the archived record' : ''}. Recompute it from the chain logs on /verify?round=${r.id}.`;
      } else if (id === 4) {
        const live = await readLiveChain(LIVE_VIEWS, LIVE_REGISTRY);
        const seats = recordedSeats();
        const keepersMatch =
          live.keepers.length === seats.length &&
          live.keepers.every((k, i) => k.toLowerCase() === seats[i].keeper.toLowerCase());
        out =
          live.occupied === seats.length && keepersMatch
            ? `LIVE · ${live.occupied} of 5 seats occupied, the keepers on chain match the recorded seat list; all operator-run, open to bond.`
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
      } else if (id === 2) {
        out = await rowPrecompiles();
      } else if (id === 5) {
        out = await rowParticipants(chain.data?.occupied ?? (await readOccupiedCount(LIVE_REGISTRY, 0)));
      } else if (id === 6) {
        out = await rowAttacks();
      } else if (id === 7) {
        out = rowTests();
      } else if (id === 11) {
        out = await rowFaultPair();
      } else if (id === 12) {
        out = await rowEnvelopes((d, t) => setResults((r) => ({ ...r, [12]: `Reading the core's logs… ${d} of ${t} block ranges` })));
      } else {
        out = id === 8 ? RECORDED_AUDIT : 'NOT RUN — no live read exists for this row yet.';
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
      <p className="ag-lead" data-testid="judges-status">
        Live core <span className="ag-mono">{shortHash(LIVE_CORE)}</span>, deployed 29 Nov 2026. Newest finalized round:{' '}
        {liveFin ? (
          <>
            <strong>round {liveFin.id}</strong>, value <span className="ag-mono">{shortHash(liveFin.value)}</span>
          </>
        ) : (
          <>
            <strong>round {latestFinId}</strong>, value <span className="ag-mono">{shortHash(latestRec.value ?? '')}</span>
          </>
        )}{' '}
        <Tag kind={roundsTag} title={chain.data ? 'Read from the chain on this visit' : 'Recorded snapshot, live read pending'} />. {finCount} rounds
        finalized and {failCount} failed so far. Every row below has a Run button that reads the chain now; the QCAI row shows the two
        audit runs recorded on 2 Dec 2026, which a page cannot re-run.
      </p>
      <p className="ag-lead" data-testid="judges-not-done" style={{ marginTop: 12 }}>
        <strong>The honest limit.</strong> Every keeper seat (4 of 5 occupied), the one bonded anchor and the relayer are run by us and funded
        from our deployer. This testnet is operator-run and open to bond; no round yet shows outside participation. {cadence?.autoDrive ? `Each round opens by itself after about ${cadence.driveIdleMin} idle minutes, anyone can open one (at most one per ${cadence.openCooldownMin} minutes)` : cadence ? 'Anyone can open a round' : 'Each round opens by itself after a few idle minutes, anyone can open one (at most one every few minutes)'}{' '}
        and join it as a guest; a round opened while the keeper worker was off failed with no keepers. See docs/KNOWN_ISSUES.md.
      </p>
      </RouteMast>

      <QuantumPassCard />
      <LiveSuiteCard />

      <div style={{ marginTop: 24 }}>
      <JudgeContribute />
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
                  <strong>Launch: 4 of 5 keeper seats are operator-run, open to bond.</strong> All four launch seats are
                  run by us; no OUTSIDE seat exists yet. Verified live: occupiedCount(0)==4, keepers match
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
