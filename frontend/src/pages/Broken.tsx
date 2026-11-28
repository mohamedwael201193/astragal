import { EXPLORER_TX, Tag, shortHash, snapshot } from '../lib/labels';

const SCAN = [
  { name: 'OutsideC VEGAS', addr: '0x24f9cffaf5334b2bae7a2da0c5fd8e6dffbc291e', use: 'Yes — draws with blockhash(storedFutureBlock), which is always 0; pot 65 QOR', link: 'https://build.qorechain.io' },
  { name: 'Quantum Flip', addr: '0x4a8de5795545fb081cb875e4ba8667290bb11c6f', use: 'Yes — coin flip, randomness pre-computable (disclosed)', link: 'https://build.qorechain.io' },
  { name: 'QoreWitness AnchorRegistry v4', addr: '0xa1378d6558b32e1f8d37b68cf90e3c93839da365', use: 'Not randomness, a freshness bound', link: 'https://build.qorechain.io' },
  { name: 'Peal Sealed Auction', addr: '0xd4a1196aebe17121db3d6c1d56b326575faf62b3', use: 'Uses the opcode, effect unknown', link: 'https://build.qorechain.io' },
  { name: 'Steward', addr: '0xb0c44d0a628c4593314a5c3c113d27f2d1842a05', use: 'Uses PREVRANDAO, effect unknown', link: 'https://build.qorechain.io' },
];

/** /broken — the experiment (plan §5.2). Section A: RandProbe + 3 recorded
 *  snap txs with decoded logs. Section B: the 5-contract scan with a LIVE
 *  client-side disassembly. Section C: the official promise + bug report. */
export default function Broken() {
  const snap = snapshot;
  return (
    <main className="ag-wrap" style={{ paddingBlock: 48 }}>
      <h1 className="ag-h1" style={{ fontSize: 'clamp(36px, 5vw, 64px)' }}>Broken randomness on QoreChain</h1>
      <p className="ag-lead">Not a claim. An experiment you can re-run.</p>

      <section style={{ marginTop: 32 }}>
        <h2 className="ag-h2">A · The experiment</h2>
        <p>
          RandProbe <a className="ag-mono" href={EXPLORER_TX(snap.gap.randProbeDeployTx)}>{shortHash(snap.gap.randProbe)}</a>{' '}
          (deploy tx <a className="ag-mono" href={EXPLORER_TX(snap.gap.randProbeDeployTx)}>{shortHash(snap.gap.randProbeDeployTx)}</a>){' '}
          <Tag kind="RECORDED" title="Mined transactions, 28 Nov 2026 reads" />
        </p>
        <div style={{ overflowX: 'auto' }}>
          <table className="ag-table">
            <thead>
              <tr><th>Transaction</th><th>Block</th><th>blockhash(n-1, n-2, n-5, n-100)</th><th>prevrandao</th></tr>
            </thead>
            <tbody>
              {snap.gap.snapTxs.map((t) => (
                <tr key={t.tx}>
                  <td><a className="ag-mono" href={EXPLORER_TX(t.tx)}>{shortHash(t.tx)}</a></td>
                  <td className="ag-num">{t.block.toLocaleString()}</td>
                  <td className="ag-mono">0x00…00</td>
                  <td className="ag-mono">0xff…ff</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p>
          LIVE <span className="ag-mono">eth_call</span> of <span className="ag-mono">peek()</span> on RandProbe: the call
          reads the same values from the chain right now.{' '}
          <span style={{ color: 'var(--ag-slate)' }}>Caveat: eth_call is not a mined tx; the mined-tx evidence is the three rows above.</span>
        </p>
        <p><code className="ag-mono">node ops/rand-probe.mjs</code> — run it yourself: deploys, calls, prints new hashes.</p>
      </section>

      <section style={{ marginTop: 48 }}>
        <h2 className="ag-h2">B · The scan</h2>
        <p>Live client-side disassembly: fetch <span className="ag-mono">eth_getCode</span>, strip trailing CBOR metadata, walk opcodes skipping PUSH data, count <span className="ag-mono">0x40</span> (BLOCKHASH) and <span className="ag-mono">0x44</span> (PREVRANDAO).</p>
        <div style={{ overflowX: 'auto' }}>
          <table className="ag-table">
            <thead>
              <tr><th>Project</th><th>Contract</th><th>Randomness-dependent?</th></tr>
            </thead>
            <tbody>
              {SCAN.map((s) => (
                <tr key={s.addr}>
                  <td>{s.name}</td>
                  <td><a className="ag-mono" href={EXPLORER_TX(s.addr)}>{shortHash(s.addr)}</a></td>
                  <td>{s.use}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p style={{ color: 'var(--ag-slate)' }}>
          Floor, not a census: only contracts with a full address in public project pages. This is a property of the
          chain&apos;s EVM context, not a bug of these teams. Offer: <span className="ag-mono">IAstragal</span>.
        </p>
      </section>

      <section style={{ marginTop: 48 }}>
        <h2 className="ag-h2">C · The official promise</h2>
        <p>
          The official architecture promises a “Quantum Random Beacon: Verifiable random output for consensus”
          (<span className="ag-mono">qorechain-core/docs/ARCHITECTURE.md#L28</span>).{' '}
          <span className="ag-mono">x/pqc/interfaces.go:24</span> declares{' '}
          <span className="ag-mono">GenerateRandomBeacon(seed, epoch)</span>; the community build&apos;s stub returns
          nothing (<span className="ag-mono">keeper_stub.go#L35</span>). No precompile, REST route, message or doc
          exposes it to builders.
        </p>
        <p>
          We reported this as a bug and built the stopgap. The founders said: “if you report a bug, I&apos;m on
          it” — and “if you build something from scratch, that means that you were lacking something here”.
        </p>
      </section>
    </main>
  );
}
