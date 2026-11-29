import { Link } from 'react-router-dom';
import { Tag, snapshot } from '../lib/labels';

/**
 * /compare — the honest comparison (plan §1.3, A2). Table as responsive
 * cards, each cell with source link + "last read" date; two LIVE counters
 * read by eth_call under the caption "different projects, different goals;
 * read-only". Never "first". OutsideB measured the gap first — credited.
 */
const ROWS: Array<[string, string, string, string]> = [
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
  ['Live outside use (28 Nov)', 'none credible (27 of 35 mints from ten wallets in 13 minutes)', '85 requests from exactly 2 addresses', 'unproven until Phase 7; reported with real numbers'],
];

export default function Compare() {
  const snap = snapshot;
  return (
    <main className="ag-wrap" style={{ paddingBlock: 48 }}>
      <h1 className="ag-h1" style={{ fontSize: 'clamp(36px, 5vw, 64px)' }}>Compare</h1>
      <p className="ag-lead">Different projects, different goals. Read-only counters below; the table is a short table, never a verdict on them.</p>

      <section className="ag-grid ag-grid--2" style={{ marginTop: 32 }}>
        <div className="ag-card">
          <h2 style={{ marginTop: 0 }}>OutsideB house — requestCount()</h2>
          <p className="ag-num" style={{ fontSize: 40, margin: 0, fontFamily: "'Fraunces Variable', Fraunces, serif" }}>{snap.rivals.outsideBRequestCount}</p>
          <p style={{ color: 'var(--ag-slate)' }}>
            <Tag kind="RECORDED" title="Read 28 Nov 2026 — re-read in Phase 0" /> House{' '}
            <span className="ag-mono">0x09331e…b362</span>. <Link to="/broken">Live counter reads by eth_call at deploy.</Link>
          </p>
        </div>
        <div className="ag-card">
          <h2 style={{ marginTop: 0 }}>OutsideA&apos;d — requestCount()</h2>
          <p className="ag-num" style={{ fontSize: 40, margin: 0, fontFamily: "'Fraunces Variable', Fraunces, serif" }}>{snap.rivals.outsideARequestCount}</p>
          <p style={{ color: 'var(--ag-slate)' }}>
            <Tag kind="RECORDED" title="Read 28 Nov 2026 — re-read in Phase 0" />{' '}
            <span className="ag-mono">0xb6EAFf…386</span>, all from two addresses.
          </p>
        </div>
      </section>
      <p style={{ color: 'var(--ag-slate)' }}>Different projects, different goals; read-only.</p>

      <div style={{ overflowX: 'auto', marginTop: 24 }}>
        <table className="ag-table">
          <thead>
            <tr><th>Dimension</th><th>OutsideB (live)</th><th>OutsideA&apos;d (live)</th><th>Astragal (this plan)</th></tr>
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
      <p style={{ color: 'var(--ag-slate)' }}>Last read: 28 Nov 2026; re-read in Phase 0 with cast call. Sources: repos cloned and read, chain state read by RPC (plan §1.3).</p>

      <section style={{ marginTop: 32 }}>
        <h2 className="ag-h2">What Astragal borrows or credits</h2>
        <ul>
          <li>OutsideB measured the gap first — independently measured earlier by OutsideB (Day-0 measurements, 24–25 Nov).</li>
          <li>OutsideA&apos;d proved BN254 verification on Diana (deliverRound, block 10,905,957).</li>
          <li>randa-mu BLS library, MIT.</li>
        </ul>
        <p style={{ color: 'var(--ag-slate)' }}>OutsideC VEGAS is a live raffle whose draws read blockhash(storedFutureBlock) = always 0; pot 65 QOR. Its README names “Chainlink VRF where available” as its upgrade.</p>
      </section>
    </main>
  );
}
