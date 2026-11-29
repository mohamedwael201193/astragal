import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Count, Rise, SvgCheck } from '../components/bits';
import { BoneTray } from '../components/BoneTray';
import { ByteField } from '../components/ByteField';
import { ExpandingCta } from '../components/ExpandingCta';
import { SeatTable } from '../components/SeatTable';
import { ThrowLedger } from '../components/ThrowLedger';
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
  const artefactBytes = snapshotArtefactBytes();
  const recordedThrow = throwOf(hexToBytes(snap.gap.snapTxs[0].tx));
  const [roundTab, setRoundTab] = useState<'live' | 'lab'>('live');
  // C-34: the tickers pause on hover, but a touch screen has no hover — the
  // PQ links are a moving target on a phone. This button stops both
  // tickers so the links can be tapped.
  const [tickersPaused, setTickersPaused] = useState(false);

  return (
    <main id="top">
      {/* 1 — Artefact hero: a centred monument, not a split marketing hero
          (identity audit, 2026-11-29). The two-column headline-left /
          artefact-right layout with a filled pill + outline pill CTA pair
          was Pocket Drop's hero beat for beat — same rhythm, different
          words. Astragal's hero is the bone itself, centred, with the
          throw read off it as a ledger. No lattice background (the
          triangular mesh was Pocket Drop's hero visual, literally), no
          magnetic buttons, no cursor follower.
          Hero-full pass (2026-11-29): the monument alone still read as a
          void on a flat field, so the hero now has a generated, text-free,
          palette-locked backdrop (public/hero-bg.webp, knucklebones on
          parchment, 64KB) veiled in paper. The throws ledger sits directly
          BELOW the hero (its own section) — H-2: the hero must fit ONE
          screen (CTAs above the fold at 800px desktop / 844px mobile), so
          the ledger, the 520px bone and the 3-line caption could not stay
          inside it. The hero is the backdrop + the bone + the CTAs; the
          ledger is the first thing under it. */}
      <section className="ag-hero-bg">
        <div className="ag-wrap" style={{ paddingBlock: '32px 24px', textAlign: 'center' }}>
          <p className="ag-mono" style={{ color: 'var(--ag-slate)', margin: '0 0 20px' }}>
            ASTRAGAL · DIANA TESTNET 9800 · COMMITTEE 5 · THRESHOLD 3 · ACK QUORUM 4
          </p>
          <Rise as="h1" className="ag-h1" text="Roll the beacon." />
          <p className="ag-lead" style={{ margin: '20px auto 0', maxWidth: '40em' }}>
            BLOCKHASH is 0 on QoreChain. Astragal is the post-quantum beacon: add entropy from a phone, read it from
            any contract, recompute it in your browser.
          </p>
          <div className="ag-hero-bone" style={{ display: 'flex', justifyContent: 'center', marginTop: 24 }}>
            <ByteField bytes={artefactBytes} label="96 bytes from three recorded RandProbe snapshot transactions." />
          </div>
          <p style={{ color: 'var(--ag-slate)', margin: '32px auto 0', maxWidth: 560 }}>
            Hover a cell to read its byte. When the first LIVE round finalizes, this field shows its real 32-byte value.
          </p>
          <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', justifyContent: 'center', marginTop: 28 }}>
            <Link data-testid="roll-hero-add" className="ag-btn ag-btn--primary" to="/add">
              <span>Add your randomness</span>
              <span className="ag-btn__arrow" aria-hidden>→</span>
            </Link>
            <Link data-testid="roll-hero-verify" className="ag-btn" to="/verify">
              <span>Verify a round</span>
              <span className="ag-btn__arrow" aria-hidden>→</span>
            </Link>
          </div>
        </div>
      </section>

      {/* Throws ledger — the three recorded RandProbe throws (H-2: below the
          hero so the hero fits one screen; H-3: the mosaic provenance lives
          here now, in the ledger line — the caption no longer carries it). */}
      <section className="ag-wrap" aria-label="Recorded throws">
        <ThrowLedger txs={snap.gap.snapTxs} />
      </section>

      {/* 2 — Live big-number strip */}
      <section aria-label="Beacon numbers" style={{ borderBlock: '1px solid var(--ag-line)' }}>
        <div className="ag-wrap ag-strip">
          <div>
            <p className="ag-num" style={{ fontSize: 40, margin: 0, fontFamily: 'Fraunces, serif' }}>
              <Count to={data.rivals.outsideBRequestCount} />
            </p>
            <p style={{ margin: '4px 0 0', color: 'var(--ag-slate)' }}>OutsideB requests <Tag kind="RECORDED" title="Read 29 Nov 2026" /></p>
          </div>
          <div>
            <p className="ag-num" style={{ fontSize: 40, margin: 0, fontFamily: 'Fraunces, serif' }}>
              <Count to={data.rivals.outsideARequestCount} />
            </p>
            <p style={{ margin: '4px 0 0', color: 'var(--ag-slate)' }}>OutsideA&apos;d requests <Tag kind="RECORDED" title="Read 29 Nov 2026" /></p>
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
            <button data-testid="roll-tab-live" type="button" role="tab" aria-selected={roundTab === 'live'} className="ag-btn" style={{ minHeight: 44, padding: '10px 16px' }} onClick={() => setRoundTab('live')}>LIVE</button>
            <button data-testid="roll-tab-lab" type="button" role="tab" aria-selected={roundTab === 'lab'} className="ag-btn" style={{ minHeight: 44, padding: '10px 16px' }} onClick={() => setRoundTab('lab')}>LAB</button>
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
              <p style={{ fontSize: 13, color: 'var(--ag-slate)', margin: '6px 0 0' }}>{i + 1}. {p}</p>
            </div>
          ))}
        </div>
        <div className="ag-grid ag-grid--2" style={{ marginTop: 28 }}>
          <div className="ag-card">
            <h3 style={{ marginTop: 0 }}>No round is open</h3>
            <p>Rounds open when the first LIVE deployment lands — the operator opens them from the CLI, and this card shows the live round then. A round takes about 5–6 minutes to finish.</p>
            <BoneTray
              currentThrow={recordedThrow}
              phase="finalized"
              caption="Throw derived from the first recorded RandProbe tx — the bones show how a throw is read from value bytes. No LIVE round exists yet."
              byteNote={(i) => `byte #${i} of the recorded tx hash · 0x${hexToBytes(snap.gap.snapTxs[0].tx)[i].toString(16).padStart(2, '0')} · face ${recordedThrow.faces[i]}`}
            />
            {/* Real gap between the two buttons: the first version separated
                them with a single space inside a <p>, so on a 390px phone
                they wrapped with a 0px gap and touched (C-10). */}
            <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', marginTop: 16 }}>
              <Link data-testid="roll-round-add" className="ag-btn ag-btn--primary" to="/add"><span>Add your randomness</span></Link>
              <Link data-testid="roll-round-verify" className="ag-btn" to="/verify"><span>Verify this round</span></Link>
            </div>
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

      {/* 3 — Proof marquee (CL-1: receipts first — the judge reads the records before the mechanism) */}
      <section style={{ paddingBlock: 56 }} aria-label="Proof records">
        <div className="ag-wrap">
          <Rise as="h2" className="ag-h2" text="The chain keeps the receipts." />
          <p className="ag-lead">Real records, clickable. Nothing here is a mock.</p>
          <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 20 }}>
            <button data-testid="roll-marquee-pause" type="button" className="ag-btn" aria-pressed={tickersPaused} onClick={() => setTickersPaused((p) => !p)}>
              <span>{tickersPaused ? 'Resume the tickers' : 'Pause the tickers'}</span>
            </button>
          </div>
        </div>
        <div className="ag-marquee" style={{ marginTop: 28 }}>
          <div className="ag-marquee__track" style={{ animationPlayState: tickersPaused ? 'paused' : undefined }}>
            {[...snap.gap.snapTxs, ...snap.gap.snapTxs].map((t, i) => (
              <a key={i} className="ag-marquee__item ag-mono" href={EXPLORER_TX(t.tx)}>
                RandProbe snap · block {t.block.toLocaleString()} · {shortHash(t.tx)}
              </a>
            ))}
          </div>
        </div>
        <div className="ag-marquee" style={{ marginTop: 12 }}>
          <div className="ag-marquee__track" style={{ animationPlayState: tickersPaused ? 'paused' : undefined }}>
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

      {/* 4 — Pinned scroll story */}
      <Story
        steps={[
          ['Commit', 'Guests and anchors commit to secrets with ML-DSA-87 signatures. Anchors deal Shamir shares sealed with ML-KEM-1024 to the five keepers.'],
          ['Acknowledge', 'Keepers check the dealing and ack. An anchor needs 4 of 5 acks before it may reveal.'],
          ['Reveal', 'Guests reveal first, then anchors. An anchor that never reveals pays a 10% penalty — and its secret is reconstructed anyway.'],
          ['Finalize', 'Keepers post shares, the secret is re-interpolated, the XOR of all terms is hashed. Any contract reads the value with one call; any browser recomputes it.'],
        ]}
        preview={(step) => (
          <div className="ag-card" aria-live="polite">
            <p className="ag-mono" style={{ color: 'var(--ag-ochre-text)' }}>step {step + 1} of 4</p>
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

      {/* 5 — Shatter */}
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

      {/* 6 — Dark stage */}
      <section className="ag-dark" data-dark style={{ paddingBlock: 72 }}>
        <div className="ag-wrap">
          <Rise as="h2" className="ag-h2" text="One value. Five keepers. No single party decides it." />
          <div className="ag-grid ag-grid--2" style={{ marginTop: 28 }}>
            <div className="ag-card">
              {/* Vertical 5-step flow (C-7): the first version laid three rows
                  side by side with "reconstruct" and "finalize →" labels
                  floating at x=300, where they ran off the 400-wide
                  viewBox and were cut mid-glyph on the live page. One
                  column, labels to the right of each node — every label
                  ends well inside the viewBox on any viewport. */}
              <svg viewBox="0 0 400 280" style={{ width: '100%' }} role="img" aria-label="Round lifecycle, five steps top to bottom: phone commits, keepers ack, reveal, reconstruct, finalize">
                {/* Ochre path, verdigris end (identity audit): the first
                    version drew the whole diagram in verdigris, so the
                    dark stage read green — Pocket Drop's colour. Ochre is
                    the beacon's path; verdigris marks only the verified
                    final node. */}
                <g stroke="#E0A04A" strokeWidth="2" fill="none">
                  <path d="M60 46 V214" strokeDasharray="1 1" pathLength={1}>
                    <animate attributeName="stroke-dashoffset" from="1" to="0" dur="1.2s" fill="freeze" />
                  </path>
                  <circle cx="60" cy="30" r="16" />
                  <circle cx="60" cy="80" r="16" />
                  <circle cx="60" cy="130" r="16" />
                  <circle cx="60" cy="180" r="16" />
                  <circle cx="60" cy="230" r="16" fill="#5CC2AB" />
                </g>
                <g fill="#F1EAD9" fontSize="13" fontFamily="JetBrains Mono, monospace">
                  <text x="90" y="35">1 · phone commits</text>
                  <text x="90" y="85">2 · keepers ack (4 of 5)</text>
                  <text x="90" y="135">3 · guests + anchors reveal</text>
                  <text x="90" y="185">4 · reconstruct the secret</text>
                  <text x="90" y="235">5 · finalize → value</text>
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
              <p style={{ marginBottom: 0 }}><Link className="ag-tap" to="/broken">Run it yourself</Link></p>
            </div>
          </div>
        </div>
      </section>

      {/* 7 — Checklist & receipt */}
      <section className="ag-wrap" style={{ paddingBlock: 56 }}>
        <div className="ag-grid ag-grid--2">
          <div>
            <Rise as="h2" className="ag-h2" text="Sixty seconds to certain." />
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
            <p className="ag-mono" style={{ marginTop: 0, color: '#a59e8f' }}>$ node ops/reverify.mjs — real output, 29 Nov 2026</p>
            <pre className="ag-mono" style={{ whiteSpace: 'pre-wrap', margin: 0 }}>
{`SKIP R19 no LAB fault rounds recorded yet
SKIP R20 no seats.json yet
SKIP R21 no compare.json yet
1 passed, 0 failed, 20 skipped`}
            </pre>
            <p style={{ color: '#a59e8f' }}>The real run: R16 passes (README hashes), the other 20 checks skip honestly — nothing is claimed that the chain doesn&apos;t show. When the first round finalizes, the SKIP lines turn into PASS lines.</p>
          </div>
        </div>
      </section>

      {/* Seat table preview (launch = TEAM-HEAVY, J1-02) */}
      <section className="ag-wrap" style={{ paddingBlock: 24 }}>
        <h2 className="ag-h2">Who operates what</h2>
        <div style={{ marginTop: 20 }}>
          <SeatTable seats={[]} source="snapshot" />
        </div>
        <p><Link className="ag-tap" to="/judges">Full seat table on /judges</Link></p>
      </section>

      <ExpandingCta />
    </main>
  );
}
