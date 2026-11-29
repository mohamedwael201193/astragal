import { RouteMast } from '../components/RouteMast';
import { useState } from 'react';
import { PROOF_ADDR, PROOF_TX, Tag, shortHash, snapshot } from '../lib/labels';
import { PEEK_SELECTOR, countOpcodes, decodePeek, rpcCall, type OpcodeCounts, type PeekResult } from '../lib/rpc';

const SCAN = [
  { name: 'Public raffle contract', addr: '0x24f9cffaf5334b2bae7a2da0c5fd8e6dffbc291e', use: 'Yes — draws with blockhash(storedFutureBlock), which is always 0; pot 65 QOR', link: 'https://build.qorechain.io' },
  { name: 'Public coin-flip contract', addr: '0x4a8de5795545fb081cb875e4ba8667290bb11c6f', use: 'Yes — coin flip, randomness pre-computable (disclosed)', link: 'https://build.qorechain.io' },
  { name: 'Public anchor-registry contract', addr: '0xa1378d6558b32e1f8d37b68cf90e3c93839da365', use: 'Not randomness, a freshness bound', link: 'https://build.qorechain.io' },
  { name: 'Public sealed-auction contract', addr: '0xd4a1196aebe17121db3d6c1d56b326575faf62b3', use: 'Uses the opcode, effect unknown', link: 'https://build.qorechain.io' },
  { name: 'Public escrow-style contract', addr: '0xb0c44d0a628c4593314a5c3c113d27f2d1842a05', use: 'Uses PREVRANDAO, effect unknown', link: 'https://build.qorechain.io' },
];

type ScanState = Record<string, { state: 'loading' } | { state: 'ok'; counts: OpcodeCounts } | { state: 'error'; message: string }>;

/** /broken — the experiment (plan §5.2). Section A: RandProbe + 3 recorded
 *  snap txs with decoded logs, plus a LIVE eth_call of peek() you run with
 *  the button (eth_call is not a mined tx — the caveat stays on screen).
 *  Section B: the 5-contract scan with a LIVE client-side disassembly you
 *  run with the button (eth_getCode, CBOR stripped, PUSH data skipped).
 *  Section C: the official promise + bug report. */
export default function Broken() {
  const snap = snapshot;
  const [peek, setPeek] = useState<{ state: 'idle' } | { state: 'loading' } | { state: 'ok'; result: PeekResult } | { state: 'error'; message: string }>({ state: 'idle' });
  const [scan, setScan] = useState<ScanState>({});

  const runPeek = async () => {
    setPeek({ state: 'loading' });
    try {
      const result = await rpcCall('eth_call', [{ to: snap.gap.randProbe, data: PEEK_SELECTOR }, 'latest']);
      setPeek({ state: 'ok', result: decodePeek(result) });
    } catch (e) {
      setPeek({ state: 'error', message: e instanceof Error ? e.message : 'eth_call failed' });
    }
  };

  const runScan = async () => {
    setScan(Object.fromEntries(SCAN.map((s) => [s.addr, { state: 'loading' as const }])));
    for (const s of SCAN) {
      try {
        const code = await rpcCall('eth_getCode', [s.addr, 'latest']);
        setScan((prev) => ({ ...prev, [s.addr]: { state: 'ok', counts: countOpcodes(code) } }));
      } catch (e) {
        setScan((prev) => ({ ...prev, [s.addr]: { state: 'error', message: e instanceof Error ? e.message : 'eth_getCode failed' } }));
      }
    }
  };

  const scanDone = SCAN.every((s) => scan[s.addr] && scan[s.addr].state !== 'loading');
  const scanRunning = SCAN.some((s) => scan[s.addr]?.state === 'loading');

  return (
    <main className="ag-wrap" style={{ paddingBlock: 48 }}>
      <RouteMast art="broken" variant="dead">
      <h1 className="ag-h1" style={{ fontSize: 'clamp(36px, 5vw, 64px)' }}>Broken randomness on QoreChain</h1>
      <p className="ag-lead">Not a claim. An experiment you can re-run.</p>
      </RouteMast>

      <section style={{ marginTop: 32 }}>
        <h2 className="ag-h2">A · The experiment</h2>
        {/* C-15: the contract + deploy-tx links stand on their own lines
            with real padding (>= 44px) instead of sitting inline in the
            sentence at 15px. */}
        <div style={{ display: 'grid', gap: 4 }}>
          <span>
            RandProbe{' '}
            <a className="ag-mono ag-addr" href={PROOF_ADDR(snap.gap.randProbe)}>{shortHash(snap.gap.randProbe)}</a>
          </span>
          <span>
            deploy tx{' '}
            <a className="ag-mono ag-addr" href={PROOF_TX(snap.gap.randProbeDeployTx)}>{shortHash(snap.gap.randProbeDeployTx)}</a>{' '}
            <Tag kind="RECORDED" title="Mined transactions, 28 Nov 2026 reads" />
          </span>
        </div>
        <div style={{ overflowX: 'auto' }}>
          <table className="ag-table">
            <thead>
              <tr><th>Transaction</th><th>Block</th><th>blockhash(n-1, n-2, n-5, n-100)</th><th>prevrandao</th></tr>
            </thead>
            <tbody>
              {snap.gap.snapTxs.map((t) => (
                <tr key={t.tx}>
                  <td><a className="ag-mono ag-addr" href={PROOF_TX(t.tx)}>{shortHash(t.tx)}</a></td>
                  <td className="ag-num">{t.block.toLocaleString()}</td>
                  <td className="ag-mono">0x00…00</td>
                  <td className="ag-mono">0xff…ff</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="ag-scrollhint">Swipe → to see all columns.</p>
        <p>
          LIVE <span className="ag-mono">eth_call</span> of <span className="ag-mono">peek()</span> on RandProbe: the call
          reads the same values from the chain right now.{' '}
          <span style={{ color: 'var(--ag-slate)' }}>Caveat: eth_call is not a mined tx; the mined-tx evidence is the three rows above.</span>
        </p>
        <button data-testid="broken-peek-run" type="button" className="ag-btn ag-btn--primary" onClick={() => void runPeek()} disabled={peek.state === 'loading'}>
          <span>{peek.state === 'loading' ? 'Calling…' : 'Run eth_call now'}</span>
        </button>
        <div data-testid="broken-peek-result" style={{ marginTop: 16 }}>
          {peek.state === 'ok' && (
            <div className="ag-card">
              <p style={{ marginTop: 0 }}><Tag kind="LIVE" title="Read from the chain on this visit" /> peek() just now:</p>
              <dl style={{ margin: 0, display: 'grid', gap: 6 }}>
                <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}><dt className="ag-mono">blockhash(n-1)</dt><dd className="ag-mono" style={{ margin: 0 }}>{peek.result.blockhashes[0].slice(0, 18)}…</dd></div>
                <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}><dt className="ag-mono">blockhash(n-2)</dt><dd className="ag-mono" style={{ margin: 0 }}>{peek.result.blockhashes[1].slice(0, 18)}…</dd></div>
                <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}><dt className="ag-mono">blockhash(n-5)</dt><dd className="ag-mono" style={{ margin: 0 }}>{peek.result.blockhashes[2].slice(0, 18)}…</dd></div>
                <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}><dt className="ag-mono">blockhash(n-100)</dt><dd className="ag-mono" style={{ margin: 0 }}>{peek.result.blockhashes[3].slice(0, 18)}…</dd></div>
                <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}><dt className="ag-mono">prevrandao</dt><dd className="ag-mono" style={{ margin: 0 }}>{peek.result.prevrandao.slice(0, 18)}…</dd></div>
                <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}><dt className="ag-mono">timestamp</dt><dd className="ag-mono" style={{ margin: 0 }}>{peek.result.timestamp.toString()}</dd></div>
                <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}><dt className="ag-mono">chainid</dt><dd className="ag-mono" style={{ margin: 0 }}>{peek.result.chainid.toString()}</dd></div>
              </dl>
              <p style={{ color: 'var(--ag-slate)', marginBottom: 0 }}>If the four blockhashes read 0x00…00, the gap is live right now — same reading as the mined rows.</p>
            </div>
          )}
          {peek.state === 'error' && (
            <p role="alert" style={{ overflowWrap: 'anywhere' }}>The eth_call failed: {peek.message}. The mined rows above still stand; check your connection and try again.</p>
          )}
        </div>
        <p><code className="ag-mono">node ops/rand-probe.mjs</code> — run it yourself: deploys, calls, prints new hashes.</p>
      </section>

      <section style={{ marginTop: 48 }}>
        <h2 className="ag-h2">B · The scan</h2>
        <p>Live client-side disassembly: fetch <span className="ag-mono">eth_getCode</span>, strip trailing CBOR metadata, walk opcodes skipping PUSH data, count <span className="ag-mono">0x40</span> (BLOCKHASH) and <span className="ag-mono">0x44</span> (PREVRANDAO).</p>
        <button data-testid="broken-scan-run" type="button" className="ag-btn ag-btn--primary" onClick={() => void runScan()} disabled={scanRunning}>
          <span>{scanRunning ? 'Scanning…' : scanDone && Object.keys(scan).length > 0 ? 'Re-run the scan' : 'Run the scan now'}</span>
        </button>
        <div style={{ overflowX: 'auto', marginTop: 16 }}>
          <table className="ag-table">
            <thead>
              <tr><th>Project</th><th>Contract</th><th>Randomness-dependent?</th><th>Live opcode scan</th></tr>
            </thead>
            <tbody>
              {SCAN.map((s) => {
                const st = scan[s.addr];
                return (
                  <tr key={s.addr} data-testid={`broken-scan-row-${s.name.replace(/[^a-z0-9]/gi, '-').toLowerCase()}`}>
                    <td>{s.name}</td>
                    <td><a className="ag-mono ag-addr" href={PROOF_ADDR(s.addr)}>{shortHash(s.addr)}</a></td>
                    <td>{s.use}</td>
                    <td>
                      {!st && '—'}
                      {st?.state === 'loading' && 'Reading code…'}
                      {st?.state === 'ok' && (
                        <span className="ag-mono">BLOCKHASH ×{st.counts.blockhash} · PREVRANDAO ×{st.counts.prevrandao} · {st.counts.codeBytes.toLocaleString()} B code</span>
                      )}
                      {st?.state === 'error' && <span role="alert">Failed: {st.message}</span>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <p className="ag-scrollhint">Swipe → to see all columns.</p>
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
