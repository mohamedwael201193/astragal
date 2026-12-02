import { Tag, shortHash, PROOF_ADDR } from '../lib/labels';

export type SeatClass = 'TEAM' | 'TEAM-FUNDED' | 'OUTSIDE' | 'SPONSORED' | 'UNTRACED';

export interface Seat {
  index: number;
  keeper: string;
  klass: SeatClass;
  bondQor: number;
  firstFunder: string | null;
  fundingGroup: string;
  kemKeyHash: string;
  kemPinOk: boolean | null; // null = not yet checked live
}

export type IndependenceStatus = 'INDEPENDENT' | 'PARTIAL' | 'TEAM-HEAVY';

/** Public wording for a computed status. Never "team-heavy" or "team-run". */
export function statusLabel(status: IndependenceStatus): string {
  if (status === 'INDEPENDENT') return 'Independent operators';
  if (status === 'PARTIAL') return 'Mixed operators · open to bond';
  return 'Operator-run on testnet · open to bond';
}

export function statusClass(status: IndependenceStatus): string {
  if (status === 'INDEPENDENT') return 'ag-status ag-status--independent';
  if (status === 'PARTIAL') return 'ag-status ag-status--partial';
  return 'ag-status ag-status--operator-run';
}

/** Computed from the seat rows, never typed (plan §2.16). Internal code remains TEAM-HEAVY. */
export function independenceStatus(seats: Seat[]): IndependenceStatus {
  const team = seats.filter((s) => s.klass === 'TEAM' || s.klass === 'TEAM-FUNDED').length;
  const outside = seats.filter((s) => s.klass === 'OUTSIDE').length;
  if (team <= 2 && outside >= 3) return 'INDEPENDENT';
  if (outside >= 1) return 'PARTIAL';
  return 'TEAM-HEAVY';
}

const CLASS_STYLE: Record<SeatClass, React.CSSProperties> = {
  TEAM: { color: 'var(--ag-oxide)' },
  'TEAM-FUNDED': { color: 'var(--ag-oxide)' },
  OUTSIDE: { color: 'var(--ag-verdigris-text)' },
  SPONSORED: { color: 'var(--ag-ochre-text)' },
  UNTRACED: { color: 'var(--ag-slate)' },
};

/**
 * SeatTable — who operates what and who paid for it (plan §2.16, A1).
 * Launch state is 4 operator-run seats of 5 (computed status TEAM-HEAVY,
 * J1-02). The public chip uses statusLabel(), never the internal code.
 * UNTRACED rows are displayed as unverified and NOT counted as OUTSIDE.
 */
export function SeatTable({ seats, source }: { seats: Seat[]; source: 'live' | 'snapshot' }) {
  const status = independenceStatus(seats);
  const outside = seats.filter((s) => s.klass === 'OUTSIDE').length;
  const groups = new Set(seats.filter((s) => s.klass === 'OUTSIDE').map((s) => s.fundingGroup)).size;
  if (seats.length === 0) {
    return (
      <div>
        <p>
          Operation:{' '}
          <span className={statusClass('TEAM-HEAVY')} data-testid="independence-status">{statusLabel('TEAM-HEAVY')}</span>{' '}
          <Tag kind="SNAPSHOT" title="Launch plan, not a chain read" />
        </p>
        <p style={{ color: 'var(--ag-slate)' }}>
          No seats recorded yet — the table fills from the first claim transactions, with funding trace per seat.
          We operate the keepers, the anchor and the relayer on this testnet today; the empty seat is open to bond.
          We never lend a bond to a seat counted as OUTSIDE.
        </p>
      </div>
    );
  }
  return (
    <div>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'center', marginBottom: 12 }}>
        <span>
          Operation:{' '}
          <span className={statusClass(status)} data-testid="independence-status">{statusLabel(status)}</span>
        </span>
        <span className="ag-num">
          {outside} outside seats · {groups} independent funding groups
        </span>
        <Tag kind={source === 'live' ? 'LIVE' : 'SNAPSHOT'} title={source === 'live' ? 'Read from the chain on this visit' : 'Recorded snapshot — launch state'} />
      </div>
      <p style={{ color: 'var(--ag-slate)', marginTop: 0 }}>
        {status === 'TEAM-HEAVY'
          ? 'We operate 4 of 5 keeper seats today, plus the anchor and the relayer. The empty seat is open to bond. We vacate seats as outside operators arrive, and we never lend a bond to a seat counted as OUTSIDE.'
          : 'Status is computed from the rows below, never typed. A handle is shown only if the operator published it themselves.'}
      </p>
      {/* C-36: this wrapper is a scroll container by design ("Swipe → to
          see all columns") — but without min-width: 0 its table's
          min-content (~750px) propagated up through the /judges grid
          and blew the page to 824px at a 390px viewport. min-width: 0
          contains it; the table keeps a 640px floor so the columns
          breathe and the wrapper scrolls instead of squeezing. */}
      <div style={{ overflowX: 'auto', minWidth: 0, width: '100%' }}>
        <table className="ag-table" style={{ minWidth: 640 }}>
          <thead>
            <tr>
              <th>Seat</th>
              <th>Keeper</th>
              <th>Class</th>
              <th>Bond</th>
              <th>First funder</th>
              <th>Funding group</th>
              <th>KEM key pin</th>
            </tr>
          </thead>
          <tbody>
            {seats.map((s) => (
              <tr key={s.index}>
                <td className="ag-num">{s.index}</td>
                <td>
                  <a className="ag-mono ag-addr" href={PROOF_ADDR(s.keeper)}>
                    {shortHash(s.keeper, 6, 4)}
                  </a>
                </td>
                <td style={CLASS_STYLE[s.klass]}>{s.klass}</td>
                <td className="ag-num">{s.bondQor} QOR</td>
                <td>{s.firstFunder ? <a className="ag-mono ag-addr" href={PROOF_ADDR(s.firstFunder)}>{shortHash(s.firstFunder, 6, 4)}</a> : '—'}</td>
                <td>{s.fundingGroup}</td>
                <td>{s.kemPinOk === null ? 'not checked yet' : s.kemPinOk ? 'match' : 'MISMATCH'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="ag-scrollhint">Swipe → to see all columns.</p>
      <p style={{ color: 'var(--ag-slate)' }}>
        Classes: TEAM (in ops/accounts.json) · TEAM-FUNDED (first inbound QOR from a TEAM address, depth 2) ·
        SPONSORED (first inbound from the sponsor contract; guests only) · OUTSIDE (none of the above, trace
        succeeded) · UNTRACED (trace failed — unverified, not counted as OUTSIDE).
      </p>
    </div>
  );
}
