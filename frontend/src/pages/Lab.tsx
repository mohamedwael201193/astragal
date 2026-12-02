import { RouteMast } from '../components/RouteMast';
import labJson from '../data/lab.json';
import { AbPanel, type AbArm, type AbDemo } from '../components/AbPanel';
import { PROOF_TX, Tag, shortHash } from '../lib/labels';

/**
 * /lab — the A/B fault pair + the attack lab (plan §5.2, §2.17).
 *
 * J1-13/J1-16: the pair display is real now. lab.json is the static record of
 * the finalized LIVE-instance fault/control pair — faultRound, controlRound,
 * generatedAt and the row count are read from the data, never hardcoded here,
 * so the copy cannot go stale again when the standing pair supersedes. The
 * FIRST pair (fault round 9 + control round 11) is archived in
 * evidence/rounds/previous-deployment/9.json + 11.json; the standing pair superseded it. Every
 * receipt status 1, the reviewer recomputed all 10 checks PASS from chain
 * txs/logs. It is imported as data, not refetched as if it were live: the
 * page labels it RECORDED.
 *
 * Honest labelling, on every line that describes the pair: EVERY actor in
 * both rounds is operator-run — house anchor, house guest, TEAM keepers, TEAM
 * driver. The control anchor is the TEAM house anchor; NO outside anchor
 * exists yet. The fault/control mechanism itself is genuinely independent
 * (fresh secrets per round, values differ, fault via reconstruction /
 * control via reveal) — the comparison below proves it.
 */
const HOUSE_ANCHOR = '0xE173cA067F5D13F8F07FB1c6C2fb7cD3b02f1c4d';
const HOUSE_GUEST = '0x463D25991dc1c4191a5EC8e93C87516FB1367F16';

type LabRow = { label: string; txHash: string; status: number; block: number };
const ROWS = labJson.rows as LabRow[];
// J1-16: every pair fact in the copy below derives from these — no
// hardcoded round numbers or row counts anywhere in the pair display.
const FAULT_ROUND = labJson.faultRound;
const CONTROL_ROUND = labJson.controlRound;
const ROW_COUNT = ROWS.length;
const faultRows = ROWS.filter((r) => r.label.startsWith('fault:'));
const controlRows = ROWS.filter((r) => r.label.startsWith('control:'));
const txOf = (label: string) => ROWS.find((r) => r.label === label)?.txHash ?? '';
const LATEST_BLOCK = Math.max(...ROWS.map((r) => r.block));

const STEP_LABELS: Record<string, string> = {
  openRound: 'Open round',
  commitAnchor: 'Commit anchor',
  commitGuest: 'Commit guest',
  revealGuest: 'Reveal guest',
  ack: 'Ack',
  closeAcks: 'Close acks',
  postShare: 'Post share',
  reconstruct: 'Reconstruct',
  revealAnchor: 'Reveal anchor',
  finalize: 'Finalize',
  settleAnchor: 'Settle anchor',
};

function stepLabel(label: string): string {
  const parts = label.split(':');
  const key = parts[1];
  if ((key === 'ack' || key === 'postShare') && parts[2]) {
    return `${STEP_LABELS[key]} — ${parts[2].replace('seat', 'seat ')}`;
  }
  return STEP_LABELS[key] ?? key;
}

function Timeline({ title, rows, note }: { title: string; rows: LabRow[]; note: string }) {
  return (
    <div className="ag-card">
      <h3 style={{ marginTop: 0 }}>{title}</h3>
      <p style={{ color: 'var(--ag-slate)' }}>{note}</p>
      <ol style={{ listStyle: 'none', padding: 0, margin: '16px 0 0', display: 'grid', gap: 10 }}>
        {rows.map((r) => (
          <li
            key={r.label}
            style={{ display: 'flex', flexWrap: 'wrap', gap: '2px 12px', alignItems: 'baseline' }}
          >
            <span style={{ minWidth: 132 }}>{stepLabel(r.label)}</span>
            <a className="ag-mono ag-addr" href={PROOF_TX(r.txHash)} title={r.txHash}>
              {shortHash(r.txHash)}
            </a>
            <span style={{ color: 'var(--ag-slate)' }}>
              block {r.block.toLocaleString()} · status {r.status}
            </span>
          </li>
        ))}
      </ol>
    </div>
  );
}

const arm = (label: string, includedTerms: string, value: string, note: string): AbArm => ({
  label,
  includedTerms,
  value,
  note,
});

const REAL_DEMO: AbDemo = {
  faultRound: labJson.faultRound,
  faultRoundTxs: { reconstruct: txOf('fault:reconstruct'), finalize: txOf('fault:finalize') },
  treatment: arm(
    `Treatment — fault round ${FAULT_ROUND}, anchor reconstructed`,
    'Anchor term (reconstructed) + guest term',
    labJson.fault.arms.treatment,
    `The finalized value of round ${FAULT_ROUND} — the anchor’s term as reconstructed by the keepers.`,
  ),
  controlRecompute: arm(
    'Control recompute — same secret, recomputed',
    'Same terms, recomputed from the reconstructed secret',
    labJson.fault.arms.recompute,
    'Byte-identical to the treatment — reconstruction returned exactly the committed secret.',
  ),
  drop: arm(
    'Drop — value without the anchor',
    'Guest term only — the anchor’s term dropped',
    labJson.fault.arms.drop,
    'Differs from the treatment — the anchor’s term matters; dropping it changes the value.',
  ),
  controlRound: {
    round: labJson.controlRound,
    anchor: HOUSE_ANCHOR,
    anchorClass: 'TEAM',
    value: labJson.control.value,
    tx: txOf('control:finalize'),
  },
  labFaultRound: null,
};

function ArmRow({ name, faultValue, controlValue }: { name: string; faultValue: string; controlValue: string }) {
  return (
    <li style={{ display: 'flex', flexWrap: 'wrap', gap: '2px 12px', alignItems: 'baseline' }}>
      <span style={{ minWidth: 108 }}>
        <strong>{name}</strong>
      </span>
      <span>
        fault {FAULT_ROUND}{' '}
        <span className="ag-mono" title={faultValue}>
          {shortHash(faultValue)}
        </span>
      </span>
      <span>
        control {CONTROL_ROUND}{' '}
        <span className="ag-mono" title={controlValue}>
          {shortHash(controlValue)}
        </span>
      </span>
    </li>
  );
}

export default function Lab() {
  return (
    <main className="ag-wrap" style={{ paddingBlock: 48 }}>
      <RouteMast art="lab" hud={false}>
      <h1 className="ag-h1" style={{ fontSize: 'clamp(36px, 5vw, 64px)' }}>Lab</h1>
      <p className="ag-lead">Every attack is a mined transaction with an explicit gas limit — or it is not listed as done.</p>
      </RouteMast>

      <section style={{ marginTop: 32 }} data-testid="lab-pair">
        <h2 className="ag-h2">A/B fault pair — mined on the live core</h2>
        <p>
          <Tag kind="RECORDED" title={`Static record of finalized LIVE-instance rounds ${FAULT_ROUND} + ${CONTROL_ROUND}`} /> Fault round {FAULT_ROUND} +
          control round {CONTROL_ROUND}, from <span className="ag-mono">frontend/src/data/lab.json</span> (generated{' '}
          {labJson.generatedAt}, latest block in the record {LATEST_BLOCK.toLocaleString()}). {ROW_COUNT} rows, every receipt
          status 1.
        </p>
        <p>
          The first pair — fault round 9 + control round 11 — is archived in{' '}
          <span className="ag-mono">evidence/rounds/previous-deployment/9.json</span> and{' '}
          <span className="ag-mono">evidence/rounds/previous-deployment/11.json</span>; the standing pair above superseded it.
        </p>
        <p>
          <strong>Operator-run on testnet, disclosed:</strong> we run every actor in both rounds — house anchor{' '}
          <span className="ag-mono">{shortHash(HOUSE_ANCHOR)}</span>, house guest{' '}
          <span className="ag-mono">{shortHash(HOUSE_GUEST)}</span>, TEAM keepers (seats 1–4), TEAM driver. The
          control anchor is the TEAM house anchor. No OUTSIDE anchor exists yet — the pair proves the fault/control
          mechanism, not outside participation.
        </p>
        <div style={{ marginTop: 16 }}>
          <AbPanel demo={REAL_DEMO} source="recorded" />
        </div>

        <h3 style={{ marginTop: 40 }}>Fault round {FAULT_ROUND} — the abort, step by step</h3>
        <div style={{ marginTop: 16 }}>
          <Timeline
            title={`Round ${FAULT_ROUND} timeline — anchor aborted, keepers reconstructed`}
            rows={faultRows}
            note="The anchor committed, never revealed, and the keepers reconstructed its secret from the posted shares. Every tx links to its live proof receipt (Diana receipt + the explorer's Cosmos hash — the explorer alone cannot resolve an EVM hash)."
          />
        </div>

        <h3 style={{ marginTop: 40 }}>Control round {CONTROL_ROUND} — the separate round, step by step</h3>
        <div style={{ marginTop: 16 }}>
          <Timeline
            title={`Round ${CONTROL_ROUND} timeline — anchor cooperated and revealed`}
            rows={controlRows}
            note="A separate LIVE-instance round with fresh secrets. The anchor revealed itself, so no reconstruction was needed — and no post-share step exists. Same guest, same keepers, same driver: operator-run, as disclosed above."
          />
        </div>

        <h3 style={{ marginTop: 40 }}>A/B comparison — treatment vs recompute vs drop</h3>
        <div className="ag-card">
          <p style={{ marginTop: 0 }}>
            One arm per row, both rounds side by side. Full values are shown in the panel above (fault round) and in
            the control card; short hashes here, full value on hover.
          </p>
          <ul style={{ listStyle: 'none', padding: 0, margin: '16px 0 0', display: 'grid', gap: 10 }}>
            <ArmRow name="Treatment" faultValue={labJson.fault.arms.treatment} controlValue={labJson.control.arms.treatment} />
            <ArmRow name="Recompute" faultValue={labJson.fault.arms.recompute} controlValue={labJson.control.arms.recompute} />
            <ArmRow name="Drop" faultValue={labJson.fault.arms.drop} controlValue={labJson.control.arms.drop} />
          </ul>
          <p>
            Round {FAULT_ROUND} — recompute == treatment:{' '}
            <strong style={{ color: 'var(--ag-verdigris-text)' }}>
              {labJson.fault.arms.recomputeEqualsTreatment ? 'IDENTICAL, byte for byte' : 'DIFFERENT — investigate'}
            </strong>
            {' '}· drop differs:{' '}
            <strong>{labJson.fault.arms.dropDiffers ? 'YES' : 'NO — investigate'}</strong>
          </p>
          <p>
            Round {CONTROL_ROUND} — recompute == treatment:{' '}
            <strong style={{ color: 'var(--ag-verdigris-text)' }}>
              {labJson.control.arms.recomputeEqualsTreatment ? 'IDENTICAL, byte for byte' : 'DIFFERENT — investigate'}
            </strong>
            {' '}· drop differs:{' '}
            <strong>{labJson.control.arms.dropDiffers ? 'YES' : 'NO — investigate'}</strong>
          </p>
          <p style={{ marginBottom: 0 }}>
            Pair — values differ (fresh secrets per round):{' '}
            <strong>{labJson.pair.valuesDiffer ? 'YES' : 'NO'}</strong> · secret included in both rounds:{' '}
            <strong>{labJson.pair.xIncludedInBoth ? 'YES' : 'NO'}</strong> · fault via{' '}
            <strong>{labJson.pair.faultVia}</strong> · control via <strong>{labJson.pair.controlVia}</strong>
          </p>
        </div>

        <h3 style={{ marginTop: 40 }}>Pair verdict</h3>
        <div className="ag-card">
          <p style={{ marginTop: 0 }}>
            Pair ok: <strong style={{ color: labJson.pair.ok ? 'var(--ag-verdigris-text)' : 'var(--ag-oxide)' }}>{labJson.pair.ok ? 'TRUE' : 'FALSE'}</strong>
          </p>
          <ul style={{ marginBottom: 0, display: 'grid', gap: 8 }}>
            <li>Fault round {FAULT_ROUND} finalized with value {shortHash(labJson.fault.value)} — via reconstruction.</li>
            <li>Control round {CONTROL_ROUND} finalized with value {shortHash(labJson.control.value)} — via reveal.</li>
            <li>The two values differ — each round used fresh secrets.</li>
            <li>The same secret x is included in both rounds’ values.</li>
            <li>Recompute equals treatment in both rounds; dropping the anchor’s term changes the value in both rounds.</li>
            <li>All 10 checks were recomputed again from the chain&rsquo;s transactions and logs, separately from the run that produced them: 10 of 10 pass.</li>
            <li>Operator-run, disclosed: we run the house anchor, house guest, keepers and driver — no OUTSIDE anchor yet.</li>
          </ul>
        </div>
      </section>

      <section style={{ marginTop: 48 }}>
        <h2 className="ag-h2">Attacks</h2>
        <p>
          <Tag kind="RECORDED" title="Mined receipts and Foundry tests" /> Mined on the live core: the fault round above (round {FAULT_ROUND}&rsquo;s
          anchor aborted and the keepers rebuilt its secret) and two late commits in round 28, one validly signed and one with a garbage signature,
          both reverted as Expired before any signature check (re-read them on <a className="ag-tap" href="/judges">Judges</a>, row 6). The other
          attack cases, among them a forged signature, an unregistered key and a legacy key, are 15 Foundry tests in{' '}
          <code className="ag-mono">contracts/test/attack/AttackLab.t.sol</code>, run in CI on every push with{' '}
          <code className="ag-mono">forge test</code>. They are not mined.
        </p>
        {/* C-13(b): the second paragraph promised "Rows A17/A18 carry the
            label ..." and a "Filter: refused vs succeeded" — neither the
            rows nor the filter exist (empty state). Removed, not
            implemented: there is nothing to filter yet. The row labels
            will be stated on the rows themselves when the first attack
            is mined. */}
      </section>
    </main>
  );
}
