import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Count, Magnetic, Rise, SvgCheck } from '../components/bits';
import { BoneTray } from '../components/BoneTray';
import { ByteField } from '../components/ByteField';
import { ExpandingCta } from '../components/ExpandingCta';
import { Lattice } from '../components/Lattice';
import { SeatTable } from '../components/SeatTable';
import { Shatter } from '../components/Shatter';
import { Story } from '../components/Story';
import { EXPLORER_ADDR, EXPLORER_TX, Tag, shortHash, snapshot, useLiveWithSnapshot } from '../lib/labels';
import { hexToBytes, snapshotArtefactBytes, throwOf } from '../lib/throw';

const PHASES = ['Commit', 'Ack + guest reveal', 'Anchor reveal', 'Reconstruct', 'Final'];

export default function Roll() {
  const snap = snapshot;
  // No LIVE round exists yet: the strip renders the RECORDED snapshot and
  // upgrades to LIVE when /api/round answers (useLiveWithSnapshot).
  const live = useLiveWithSnapshot(snap, async () => null);
  const data = live.data;
  const source = live.source;
  const artefactBytes = snapshotArtefactBytes();
  const recordedThrow = throwOf(hexToBytes(snap.gap.snapTxs[0].tx));
  const [roundTab, setRoundTab] = useState<'live' | 'lab'>('live');

  return (
    <main id="top">
      {/* 1 — Artefact hero */}
      <section style={{ position: 'relative', overflow: 'hidden' }}>
        <Lattice variant="paper" />
        <div className="ag-wrap ag-hero" style={{ position: 'relative' }}>
          <div>
            <Rise as="h1" className="ag-h1" text="Roll the beacon QoreChain promised." />
            <p className="ag-lead" style={{ marginTop: 20 }}>
              On QoreChain, BLOCKHASH is 0 inside real transactions. Astragal is a many-party, post-quantum beacon:
              add entropy from a phone, read the round value from any contract, recompute it in your browser.
            </p>
            <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', marginTop: 28 }}>
              <Magnetic>
                <Link data-testid="roll-hero-add" className="ag-btn ag-btn--primary" to="/add">
                  <span>Add your randomness</span>
                  <span className="ag-btn__arrow" aria-hidden>→</span>
                </Link>
              </Magnetic>
              <Magnetic>
                <Link data-testid="roll-hero-verify" className="ag-btn" to="/verify">
                  <span>Verify a round</span>
                  <span className="ag-btn__arrow" aria-hidden>→</span>
                </Link>
              </Magnetic>
            </div>
            <p className="ag-mono" style={{ marginTop: 24, color: 'var(--ag-slate)' }}>
              <Tag kind={source === 'live' ? 'LIVE' : 'SNAPSHOT'} title={source === 'live' ? 'Live chain read' : 'Recorded snapshot — no LIVE round yet'} />{' '}
              Diana testnet · EVM 9800 · committee 5 · threshold 3 · ack quorum 4
            </p>
          </div>
          <div>
            <ByteField bytes={artefactBytes} label="Each cell is one byte of the three recorded RandProbe snapshot transactions." />
            <p style={{ color: 'var(--ag-slate)', marginTop: 40, maxWidth: 420 }}>
              Each cell is one byte of the three recorded RandProbe transactions that proved BLOCKHASH is 0. Hover a
              cell to inspect its byte. When the first LIVE round finalizes, this field shows its real 32-byte value.
            </p>
          </div>
        </div>
      </section>

      {/* 2 — Live big-number strip */}
      <section aria-label="Beacon numbers" style={{ borderBlock: '1px solid var(--ag-line)' }}>
        <div className="ag-wrap ag-strip">
          <div>
            <p className="ag-num" style={{ fontSize: 40, margin: 0, fontFamily: 'Fraunces, serif' }}>
              <Count to={data.rivals.outsideBRequestCount} />
            </p>
            <p style={{ margin: '4px 0 0', color: 'var(--ag-slate)' }}>OutsideB requests <Tag kind="RECORDED" title="Read 28 Nov 2026" /></p>
          </div>
          <div>
            <p className="ag-num" style={{ fontSize: 40, margin: 0, fontFamily: 'Fraunces, serif' }}>
              <Count to={data.rivals.outsideARequestCount} />
            </p>
            <p style={{ margin: '4px 0 0', color: 'var(--ag-slate)' }}>OutsideA&apos;d requests <Tag kind="RECORDED" title="Read 28 Nov 2026" /></p>
          </div>
          <div>
            <p className="ag-num" style={{ fontSize: 40, margin: 0, fontFamily: 'Fraunces, serif' }}>
              <Count to={data.rivals.outsideCPotQor} />
            </p>
            <p style={{ margin: '4px 0 0', color: 'var(--ag-slate)' }}>QOR in the OutsideC pot that reads blockhash <Tag kind="RECORDED" title="Read 28 Nov 2026" /></p>
          </div>
          <div>
            <p className="ag-num" style={{ fontSize: 40, margin: 0, fontFamily: 'Fraunces, serif' }}>
              <Count to={data.pq.mldsa87.sigBytes} />
            </p>
            <p style={{ margin: '4px 0 0', color: 'var(--ag-slate)' }}>bytes in an ML-DSA-87 signature <Tag kind="RECORDED" title="On-chain algorithm fact" /></p>
          </div>
        </div>
        <p className="ag-wrap" style={{ color: 'var(--ag-slate)', paddingBottom: 20, marginTop: 0 }}>
          Counts are addresses and reads, not people. Astragal rounds: none finalized yet — the first LIVE round will
          appear here with its real counts. <Link to="/judges">See the judge checklist</Link>.
        </p>
      </section>

      {/* Live round */}
      <section className="ag-wrap" style={{ paddingBlock: 56 }} aria-label="Live round">
        <div style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
          <h2 className="ag-h2" style={{ margin: 0 }}>The round</h2>
          <div role="tablist" aria-label="Instance" style={{ display: 'flex', gap: 6, marginLeft: 'auto' }}>
            <button data-testid="roll-tab-live" type="button" role="tab" aria-selected={roundTab === 'live'} className="ag-btn" style={{ minHeight: 40, padding: '8px 16px' }} onClick={() => setRoundTab('live')}>LIVE</button>
            <button data-testid="roll-tab-lab" type="button" role="tab" aria-selected={roundTab === 'lab'} className="ag-btn" style={{ minHeight: 40, padding: '8px 16px' }} onClick={() => setRoundTab('lab')}>LAB</button>
          </div>
        </div>
        {roundTab === 'lab' && (
          <p role="status" style={{ background: 'var(--ag-card)', border: '1px solid var(--ag-line)', borderRadius: 12, padding: 12 }}>
            LAB: shortened windows, team-run keepers, used for the attack lab and fast demos.
          </p>
        )}
        <div className="ag-phasebar" style={{ marginTop: 24 }} aria-label="Round phases">
          {PHASES.map((p, i) => (
            <div key={p} style={{ flex: 1 }}>
              <div className="ag-phase"><i style={{ width: '0%' }} /></div>
              <p style={{ fontSize: 12, color: 'var(--ag-slate)', margin: '6px 0 0' }}>{i + 1}. {p}</p>
            </div>
          ))}
        </div>
        <div className="ag-grid ag-grid--2" style={{ marginTop: 28 }}>
          <div className="ag-card">
            <h3 style={{ marginTop: 0 }}>No round is open</h3>
            <p>Rounds open when the first LIVE deployment lands — the operator opens them from the CLI, and this card shows the live round then. A round takes about 4 minutes to finish.</p>
            <BoneTray
              currentThrow={recordedThrow}
              phase="finalized"
              caption="Throw derived from the first recorded RandProbe tx — the bones show how a throw is read from value bytes. No LIVE round exists yet."
              byteNote={(i) => `byte #${i} of the recorded tx hash · 0x${hexToBytes(snap.gap.snapTxs[0].tx)[i].toString(16).padStart(2, '0')} · face ${recordedThrow.faces[i]}`}
            />
            <p style={{ marginTop: 16 }}>
              <Link data-testid="roll-round-add" className="ag-btn ag-btn--primary" to="/add"><span>Add your randomness</span></Link>{' '}
              <Link data-testid="roll-round-verify" className="ag-btn" to="/verify"><span>Verify this round</span></Link>
            </p>
          </div>
          <div className="ag-card">
            <h3 style={{ marginTop: 0 }}>Who is in this round</h3>
            <p style={{ color: 'var(--ag-slate)' }}>
              No contributors yet. Guests, anchors and keepers will be split TEAM vs OUTSIDE here, using
              ops/accounts.json. Labels are ours — see <Link to="/judges">/judges</Link>.
            </p>
            <h3>What happened</h3>
            <p style={{ color: 'var(--ag-slate)' }}>No events yet. RoundOpened, commits, acks, reveals, reconstruct and finalize will list here with tx links.</p>
          </div>
        </div>

        {/* Raffle strip + Dice */}
        <div className="ag-grid ag-grid--2" style={{ marginTop: 16 }}>
          <div className="ag-card">
            <h3 style={{ marginTop: 0 }}>Raffle</h3>
            <p>
              <Tag kind="SNAPSHOT" title="Recorded snapshot" /> No raffle has run yet. TEAM entrants only so far — no
              OUTSIDE winner exists. Raffles paid to OUTSIDE addresses: <strong className="ag-num">0 of 0</strong>.
            </p>
            <p style={{ color: 'var(--ag-slate)' }}>The raffle pays real testnet QOR from the beacon. The house guest still enters its own raffle — that is disclosed here, not hidden.</p>
          </div>
          <div className="ag-card">
            <h3 style={{ marginTop: 0 }}>Dice — free play</h3>
            <p style={{ color: 'var(--ag-slate)' }}>
              No throws yet. Dice is free play — no wagering, no house, no payable dice. Last throws will list here.
            </p>
          </div>
        </div>
      </section>

      {/* 3 — Pinned scroll story */}
      <Story
        steps={[
          ['Commit', 'Guests and anchors commit to secrets with ML-DSA-87 signatures. Anchors deal Shamir shares sealed with ML-KEM-1024 to the five keepers.'],
          ['Acknowledge', 'Keepers check the dealing and ack. An anchor needs 4 of 5 acks before it may reveal.'],
          ['Reveal', 'Guests reveal first, then anchors. An anchor that never reveals pays a 10% penalty — and its secret is reconstructed anyway.'],
          ['Finalize', 'Keepers post shares, the secret is re-interpolated, the XOR of all terms is hashed. Any contract reads the value with one call; any browser recomputes it.'],
        ]}
        preview={(step) => (
          <div className="ag-card" aria-live="polite">
            <p className="ag-mono" style={{ color: 'var(--ag-ochre)' }}>step {step + 1} of 4</p>
            <p style={{ fontSize: 18 }}>
              {[
                'secretCommit = H(anchor, round, s) — the commitment binds the secret before anyone sees it.',
                '4 of 5 keeper acks certify the dealing. Uncertified anchors cannot reveal.',
                'Reveal order is enforced: guests first, anchors second. Early reveals are refused.',
                'value = H(XOR of all terms). Recompute it on /verify from the chain logs alone.',
              ][step]}
            </p>
            <p style={{ color: 'var(--ag-slate)' }}>Committee: 5 keepers · threshold 3 · ack quorum 4 · round ≈ 230 blocks (≈ 5.5 min).</p>
          </div>
        )}
      />

      {/* 4 — Shatter */}
      <section className="ag-wrap" style={{ paddingBlock: 56 }}>
        <Rise as="h2" className="ag-h2" text="The old randomness is already broken." />
        <p className="ag-lead">Scroll — the legacy value falls apart. The beacon value holds.</p>
        <div style={{ marginTop: 28 }}>
          <Shatter legacy="BLOCKHASH  0x0000…0000" steady="ASTRAGAL — first LIVE round not finalized yet" />
        </div>
        <p style={{ color: 'var(--ag-slate)' }}>
          <Link to="/broken">See the experiment</Link> — three mined transactions, decoded logs, and the five
          contracts that read the opcode.
        </p>
      </section>

      {/* 5 — Dark stage */}
      <section className="ag-dark" data-dark style={{ paddingBlock: 72 }}>
        <div className="ag-wrap">
          <Rise as="h2" className="ag-h2" text="One value. Five keepers. No single party decides it." />
          <div className="ag-grid ag-grid--2" style={{ marginTop: 28 }}>
            <div className="ag-card">
              <svg viewBox="0 0 400 220" style={{ width: '100%' }} role="img" aria-label="Round lifecycle diagram: phone commits, keepers ack, reveal, reconstruct, finalize">
                <g stroke="#5CC2AB" strokeWidth="2" fill="none">
                  <path d="M20 40 H120 M20 90 H120 M20 140 H120" strokeDasharray="1 1" pathLength={1}>
                    <animate attributeName="stroke-dashoffset" from="1" to="0" dur="1.2s" fill="freeze" />
                  </path>
                  <circle cx="200" cy="40" r="18" />
                  <circle cx="200" cy="90" r="18" />
                  <circle cx="200" cy="140" r="18" />
                  <path d="M220 40 H300 M220 90 H300 M220 140 H300" />
                  <circle cx="330" cy="90" r="26" />
                </g>
                <g fill="#F1EAD9" fontSize="13" fontFamily="JetBrains Mono, monospace">
                  <text x="20" y="30">phone commits</text>
                  <text x="20" y="80">keepers ack</text>
                  <text x="20" y="130">reveal</text>
                  <text x="300" y="60">reconstruct</text>
                  <text x="300" y="180">finalize →</text>
                </g>
              </svg>
            </div>
            <div className="ag-card">
              <p className="ag-mono" style={{ marginTop: 0 }}>live log — RECORDED, first entries land at deploy</p>
              <pre className="ag-mono" style={{ whiteSpace: 'pre-wrap', margin: 0 }}>
{`$ node ops/rand-probe.mjs
BLOCKHASH(n-1) = 0x00..00
BLOCKHASH(n-2) = 0x00..00
PREVRANDAO    = 0xff..ff
# three mined txs, blocks 10891083 / 85 / 87`}
              </pre>
              <p style={{ marginBottom: 0 }}><Link to="/broken">Run it yourself</Link></p>
            </div>
          </div>
        </div>
      </section>

      {/* 6 — Proof marquee */}
      <section style={{ paddingBlock: 56 }} aria-label="Proof records">
        <div className="ag-wrap">
          <Rise as="h2" className="ag-h2" text="Every claim has a transaction." />
          <p className="ag-lead">Real records, clickable. Nothing here is a mock.</p>
        </div>
        <div className="ag-marquee" style={{ marginTop: 28 }}>
          <div className="ag-marquee__track">
            {[...snap.gap.snapTxs, ...snap.gap.snapTxs].map((t, i) => (
              <a key={i} className="ag-marquee__item ag-mono" href={EXPLORER_TX(t.tx)}>
                RandProbe snap · block {t.block.toLocaleString()} · {shortHash(t.tx)}
              </a>
            ))}
          </div>
        </div>
        <div className="ag-marquee" style={{ marginTop: 12 }}>
          <div className="ag-marquee__track">
            {[
              { label: `OutsideB house requestCount() = ${data.rivals.outsideBRequestCount}`, href: EXPLORER_ADDR(snap.rivals.outsideBHouse) },
              { label: `OutsideA requestCount() = ${data.rivals.outsideARequestCount}`, href: EXPLORER_ADDR(snap.rivals.outsideA) },
              { label: `OutsideC VEGAS pot ${data.rivals.outsideCPotQor} QOR`, href: EXPLORER_ADDR(snap.rivals.outsideCVegas) },
              { label: 'ML-DSA-87 pk 2,592 B · sig 4,627 B', href: '/broken' },
              { label: 'ML-KEM-1024 pk 1,568 B', href: '/broken' },
            ].concat([
              { label: `OutsideB house requestCount() = ${data.rivals.outsideBRequestCount}`, href: EXPLORER_ADDR(snap.rivals.outsideBHouse) },
              { label: `OutsideA requestCount() = ${data.rivals.outsideARequestCount}`, href: EXPLORER_ADDR(snap.rivals.outsideA) },
              { label: `OutsideC VEGAS pot ${data.rivals.outsideCPotQor} QOR`, href: EXPLORER_ADDR(snap.rivals.outsideCVegas) },
              { label: 'ML-DSA-87 pk 2,592 B · sig 4,627 B', href: '/broken' },
              { label: 'ML-KEM-1024 pk 1,568 B', href: '/broken' },
            ]).map((r, i) => (
              <a key={i} className="ag-marquee__item ag-mono" href={r.href}>{r.label}</a>
            ))}
          </div>
        </div>
      </section>

      {/* 7 — Checklist & receipt */}
      <section className="ag-wrap" style={{ paddingBlock: 56 }}>
        <div className="ag-grid ag-grid--2">
          <div>
            <Rise as="h2" className="ag-h2" text="Check it yourself." />
            <ul style={{ listStyle: 'none', padding: 0, marginTop: 24, display: 'grid', gap: 16 }}>
              {[
                ['Open /judges', 'Twelve live reads. No hard-coded PASS.'],
                ['Recompute a round', '/verify runs the same code as ops/reverify.mjs, in your browser.'],
                ['Read the seat table', 'Who operates what, who paid for it, funding trace per seat.'],
                ['Run the A/B demo', '/lab shows the abort, the reconstruction, and the separate LIVE control round.'],
              ].map(([h, p]) => (
                <li key={h} style={{ display: 'flex', gap: 12, alignItems: 'flex-start' }}>
                  <SvgCheck on />
                  <div><strong>{h}</strong><p style={{ margin: '2px 0 0', color: 'var(--ag-slate)' }}>{p}</p></div>
                </li>
              ))}
            </ul>
          </div>
          <div className="ag-card ag-dark" data-dark>
            <p className="ag-mono" style={{ marginTop: 0, color: '#a59e8f' }}>$ node ops/reverify.mjs — expected last line</p>
            <pre className="ag-mono" style={{ whiteSpace: 'pre-wrap', margin: 0 }}>
{`reverify: 0 rounds finalized yet.
R1..R20: NOT RUN (no LIVE round)
status: waiting for first LIVE round`}
            </pre>
            <p style={{ color: '#a59e8f' }}>The receipt is honest about what does not exist yet. When the first round finalizes, this receipt turns green, line by line.</p>
          </div>
        </div>
      </section>

      {/* Seat table preview (launch = TEAM-HEAVY, J1-02) */}
      <section className="ag-wrap" style={{ paddingBlock: 24 }}>
        <h2 className="ag-h2">Who operates what</h2>
        <div style={{ marginTop: 20 }}>
          <SeatTable seats={[]} source="snapshot" />
        </div>
        <p><Link to="/judges">Full seat table on /judges</Link></p>
      </section>

      <ExpandingCta />
    </main>
  );
}
