import { RouteMast } from '../components/RouteMast';
import { Link } from 'react-router-dom';
import { Tag, snapshot } from '../lib/labels';

/**
 * /compare — the honest comparison (plan §1.3, A2). Table as responsive
 * cards, each cell with source link + "last read" date; two LIVE counters
 * read by eth_call under the caption "different projects, different goals;
 * read-only". Never "first". An earlier public contract measured the gap first — credited, without naming it here.
 */

/** Read date derived from the snapshot's own capturedAt (UTC, no locale
 * variance), so the labels and the numbers they describe can never drift
 * apart again (C-22b): the counters render from snapshot.outside, and the
 * dates render from the same file's capturedAt. */
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
function readDay(iso: string): string {
  const d = new Date(iso);
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
}
function readDate(iso: string): string {
  return `${readDay(iso)} ${new Date(iso).getUTCFullYear()}`;
}

const BASE_ROWS: Array<[string, string, string, string]> = [
  ['Shape', 'per-request "house" service plus NFT and dice', 'per-request service with callback onRandom(id, result)', 'shared round value, many contributors; any contract reads it; plus a callback router'],
  ['Entropy', 'house hash chain + user secret (+ zero blockhash)', 'drand evmnet round + up to 4 provider hash chains', 'XOR of secrets from guests and bonded anchors; anchors Shamir-deal 3-of-5 to ML-KEM-sealed keepers'],
  ['Core trust assumption', 'house and user do not collude', 'at least one provider reveals; drand honest majority today', 'at least one honest anchor and fewer than 3 colluding keepers'],
  ['Who can choose the result', 'house + user together', 'colluding providers: 1 bit each (reveal or not)', 'each biased bit costs one anchor bond; 3+ colluding keepers learn secrets early'],
  ['If an honest participant goes offline', 'floor result', 'result changes (late value is zeroed)', 'output unchanged (keepers reconstruct), anchor pays a 10% penalty'],
  ['PQ in the randomness path', 'none (keccak); ML-DSA gates only house money/admin', 'none (keccak + classical BLS); ML-DSA gates anchors', 'ML-DSA-87 on every contribution/ack (PoP-gated); ML-KEM-1024 on the dealing path'],
  ['Bonds / slashing', 'house bond (2 QOR penalty on silence)', 'none', 'anchor and keeper bonds; proof-of-fraud path; withholding keepers slashed'],
  ['Independent operators', '1 house', '1 operator (2 bots)', 'target at least 3 OUTSIDE keeper seats of 5 and at least 1 OUTSIDE anchor, shown with funding trace; actual numbers shown, whatever they are'],
  ['Many-entrant draws', 'out of scope (README)', 'client-side giveaway (no on-chain payout)', 'native; on-chain raffle pays testnet QOR'],
  ['Latency', 'blocks', '7.5–7.9 s', 'about 5–6 minutes per round (our weakness; not a per-click service)'],
];

export default function Compare() {
  const snap = snapshot;
  const read = readDate(snap.capturedAt);
  const day = readDay(snap.capturedAt);
  // Live outside use (C-22b): the provider contract's count AND the requester count are
  // derived from snapshot.outside, and the row's date from the same file's
  // capturedAt — never hardcoded. The 4 requesters were counted live
  // 29 Nov 2026 from all 103 Requested events (Requested(id,
  // requester, round, tag) events): 77/12/8/6 per address. On 28 Nov it was 85
  // requests from exactly 2 addresses — the 85→103 growth added 2 new
  // requesters, so the old "exactly 2 addresses" is no longer true.
  // The commit-reveal house cell is a frozen 28 Nov observation (27 of 35 mints from ten
  // wallets in 13 minutes); totalMinted is still 35 live, so it stands.
  const ROWS: Array<[string, string, string, string]> = [
    ...BASE_ROWS,
    ['Live outside use (' + day + ')', 'none credible (27 of 35 mints from ten wallets in 13 minutes)', `${snap.outside.providerRequestCount} requests from ${snap.outside.providerRequesters} addresses`, 'none yet: we operate every actor on testnet today (open to bond); reported with real numbers'],
  ];
  return (
    <main className="ag-wrap" style={{ paddingBlock: 48 }}>
      <RouteMast art="compare" hud={false}>
      <h1 className="ag-h1" style={{ fontSize: 'clamp(36px, 5vw, 64px)' }}>Compare</h1>
      <p className="ag-lead">Different projects, different goals. Read-only counters below; the table is a short table, never a verdict on them.</p>
      </RouteMast>

      <section className="ag-grid ag-grid--2" style={{ marginTop: 32 }}>
        <div className="ag-card">
          <h2 style={{ marginTop: 0 }}>Commit-reveal house contract: requestCount()</h2>
          <p className="ag-num" style={{ fontSize: 40, margin: 0, fontFamily: "'Fraunces Variable', Fraunces, serif" }}>{snap.outside.houseRequestCount}</p>
          <p style={{ color: 'var(--ag-slate)' }}>
            <Tag kind="RECORDED" title={`Read ${read}`} /> House{' '}
            <span className="ag-mono">address in the Roll proof links</span>. <Link to="/broken">Live counter reads by eth_call at deploy.</Link>
          </p>
        </div>
        <div className="ag-card">
          <h2 style={{ marginTop: 0 }}>Provider hash-chain contract: requestCount()</h2>
          <p className="ag-num" style={{ fontSize: 40, margin: 0, fontFamily: "'Fraunces Variable', Fraunces, serif" }}>{snap.outside.providerRequestCount}</p>
          <p style={{ color: 'var(--ag-slate)' }}>
            <Tag kind="RECORDED" title={`Read ${read}`} />{' '}
            Address in the Roll proof links, from {snap.outside.providerRequesters} addresses.
          </p>
        </div>
      </section>
      <p style={{ color: 'var(--ag-slate)' }}>Different projects, different goals; read-only.</p>

      <div style={{ overflowX: 'auto', marginTop: 24 }}>
        <table className="ag-table">
          <thead>
            <tr><th>Dimension</th><th>Commit-reveal house (live)</th><th>Provider hash-chain (live)</th><th>Astragal</th></tr>
          </thead>
          <tbody>
            {ROWS.map(([d, s, q, a]) => (
              <tr key={d}>
                <th scope="row">{d}</th>
                <td>{s}</td>
                <td>{q}</td>
                <td><strong>{a}</strong></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="ag-scrollhint">Swipe → to see the Astragal column.</p>
      <p style={{ color: 'var(--ag-slate)' }}>Last read: {read}. Sources: the projects&rsquo; repositories, cloned and read, and their chain state read over RPC.</p>

      <section style={{ marginTop: 32 }}>
        <h2 className="ag-h2">What Astragal borrows or credits</h2>
        <ul>
          <li>An earlier public commit-reveal contract measured the gap first (Day-0 measurements, 24–25 Nov).</li>
          <li>An earlier public provider hash-chain contract proved BN254 verification on Diana (deliverRound, block 10,905,957).</li>
          <li>randa-mu BLS library, MIT.</li>
        </ul>
        <p style={{ color: 'var(--ag-slate)' }}>A public raffle contract on the same testnet reads blockhash of a stored future block, which is always 0 on this chain; its pot read {snap.outside.blockhashRafflePotQor} QOR on 28 Nov 2026. Read-only observation, not a verdict.</p>
      </section>
    </main>
  );
}
