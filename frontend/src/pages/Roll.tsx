import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Count, Rise, SvgCheck } from '../components/bits';
import { BoneTray } from '../components/BoneTray';
import { ExpandingCta } from '../components/ExpandingCta';
import { AstragalArt } from '../components/AstragalArt';
import { AstragalStage } from '../components/AstragalStage';
import { facesOf, useBeaconRound, valueBytes } from '../lib/beacon';
import { SeatTable } from '../components/SeatTable';
import { ThrowLedger } from '../components/ThrowLedger';
import { Shatter } from '../components/Shatter';
import { Story } from '../components/Story';
import { LIVE_CORE, PROOF_ADDR, PROOF_TX, Tag, deployments, recordedRounds, recordedSeats, recordedSeatsData, shortHash, snapshot, useLiveWithSnapshot } from '../lib/labels';
import { latestRecordedFinalizedId } from '../lib/featured';
import { useLiveChain } from '../lib/live';
import { hexToBytes, throwOf } from '../lib/throw';
import labJson from '../data/lab.json';
import ownJson from '../data/own.json';

const PHASES = ['Commit', 'Ack + guest reveal', 'Anchor reveal', 'Reconstruct', 'Final'];

/** A tx link that never renders dead: with no recorded hash it says so. */
function TxRef({ hash }: { hash?: string | null }) {
  if (!hash) return <span style={{ color: 'var(--ag-slate)' }}>not recorded</span>;
  return <a className="ag-mono ag-addr" href={PROOF_TX(hash)}>{shortHash(hash)}</a>;
}

/** " · block N" only when the block is recorded. */
function BlockRef({ block }: { block?: number | null }) {
  return block ? <>{' '}· block {block.toLocaleString()}</> : null;
}

export default function Roll() {
  const seatsClaimed = recordedSeatsData.seats.filter((x) => x.keeper).length;
  const seatsTeam = recordedSeatsData.seats.filter((x) => x.keeper && x.class === 'TEAM').length;
  const snap = snapshot;
  const beacon = useBeaconRound();
  const heroBytes = valueBytes(beacon.value);
  const heroThrow = facesOf(beacon.value);
  /** Read date derived from the snapshot's own capturedAt (UTC, no locale
   * variance) — same pattern as Compare.tsx (C-22b): the raffle pot value
   * renders from snapshot.outside, so its read date renders from the same
   * file's capturedAt, never a hard-coded date again. */
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const readDate = (iso: string): string => {
    const d = new Date(iso);
    return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
  };
  const read = readDate(snap.capturedAt);
  // The strip renders the RECORDED snapshot and upgrades to LIVE when
  // /api/round answers (useLiveWithSnapshot).
  const live = useLiveWithSnapshot(snap, async () => null);
  const data = live.data;
  // J1-07: the rounds and seats come from the recorded data files AND a
  // live eth_call read (useLiveChain). The page renders the RECORDED
  // values immediately and flips the tags to LIVE when the read lands —
  // never a spinner, never a denial of deployments that exist.
  const chain = useLiveChain();
  // J1-07: the rounds and seats come from the recorded data files AND a
  // live eth_call read (useLiveChain). The page renders the RECORDED
  // values immediately and flips the tags to LIVE when the read lands —
  // never a spinner, never a denial of deployments that exist.
  // R3-1: the ledger features the LATEST finalized round, derived from
  // the same latestFinalized the strip uses. The old code looked up
  // round 2 specifically (find(r => r.round === 2)), so the ledger froze
  // at Round 2 while the chain moved on to Round 13. Round 2 survives
  // below only as labelled history (first finalized LIVE round).
  const allRounds = chain.data
    ? chain.data.rounds.map((r) => ({ id: r.id, statusName: r.statusName }))
    : recordedRounds.rounds.map((r) => ({ id: r.round, statusName: r.statusName }));
  const openRoundIds = allRounds.filter((r) => r.statusName === 'Open').map((r) => r.id);
  const latestFinalized = [...allRounds].reverse().find((r) => r.statusName === 'Finalized');
  // Only a round with a recorded entry can be featured (see lib/featured.ts).
  const latestFinId = latestRecordedFinalizedId(allRounds, recordedRounds.rounds);
  const latestRec = recordedRounds.rounds.find((r) => r.round === latestFinId)!;
  const latestLive = chain.data?.rounds.find((r) => r.id === latestFinId) ?? null;
  // The value/status upgrade to the live read when it lands; the
  // participant counts are the recorded round's own record (rounds.json),
  // which the live /api/rounds snapshot agrees with for round 13.
  const latest = {
    id: latestRec.round,
    statusName: latestLive?.statusName ?? latestRec.statusName,
    value: latestLive?.value ?? latestRec.value ?? '',
    ready: latestLive?.ready ?? latestRec.ready,
    guests: latestLive?.guests ?? latestRec.guestsIncluded,
    anchors: latestRec.anchorsIncluded,
    strong: latestRec.isStrong,
  };
  const roundsTag = chain.data ? 'LIVE' as const : 'RECORDED' as const;
  // History, labelled as history: the first finalized LIVE round and
  // the failed first round (1). Never presented as current.
  const firstFinRec = recordedRounds.rounds.find((r) => r.statusName === 'Finalized')!;
  const firstRec = recordedRounds.rounds.find((r) => r.round === 1)!;
  // The A/B pair this round belongs to, if any (lab.json is the record —
  // never hard-coded: the pair changed from 9/11 to 12/13, J1-16).
  // Round numbers repeat across deployments: the pair counts only when lab.json was
  // recorded on the LIVE core.
  const labIsLive = String((labJson as { deployment?: string }).deployment ?? '').toLowerCase().includes(LIVE_CORE.toLowerCase());
  const pairRole = !labIsLive
    ? null
    : latest.id === labJson.faultRound ? 'fault' : latest.id === labJson.controlRound ? 'control' : null;
  // The house guest + house anchor are the operator-run actors (own.json =
  // ops/accounts.json verbatim); their addresses are stable across rounds.
  const houseGuest = ownJson.accounts.find((a) => a.role === 'house-guest')!.address;
  const houseAnchor = ownJson.accounts.find((a) => a.role === 'house-anchor')!.address;
  const recordedThrow = throwOf(hexToBytes(snap.gap.snapTxs[0].tx));
  // C-26: the Dice card lists the last throws — these are them, the
  // three recorded RandProbe throws (same faces the ledger reads).
  const recordedThrows = snap.gap.snapTxs.map((t) => throwOf(hexToBytes(t.tx)));
  const [roundTab, setRoundTab] = useState<'live' | 'lab'>('live');
  // C-34: the tickers pause on hover, but a touch screen has no hover — the
  // PQ links are a moving target on a phone. This button stops both
  // tickers so the links can be tapped.
  const [tickersPaused, setTickersPaused] = useState(false);

  return (
    <main id="top">
      {/* 1 — Hero: a generated stipple illustration (public/art/hero.webp,
          tagged Illustration) with the live round value drawn on top as a
          labelled frame: the 32-byte ring is the only data layer. */}
      <section className="ag-hero ag-hero--stage">
        <picture className="ag-hero__bg" aria-hidden>
          <source media="(max-width: 860px)" srcSet="/art/hero-sm.webp" />
          <img src="/art/hero.webp" alt="" width={1920} height={1080} decoding="async" fetchPriority="high" />
        </picture>
        <div className="ag-wrap ag-hero__content">
          <p className="ag-mono ag-hero__ledger">
            Diana testnet 9800 · round {beacon.round} finalized <Tag kind={beacon.source} title={beacon.source === 'LIVE' ? 'Read from the API on this visit' : 'Recorded snapshot, live read pending'} /> <Tag kind="ILLUSTRATION" title="The backdrop is a generated illustration, not a measurement" />
          </p>
          <Rise as="h1" className="ag-h1" text="Roll the beacon." immediate />
          <p className="ag-lead">
            BLOCKHASH is 0 on QoreChain. Astragal is the post-quantum beacon: add entropy from a phone, read it from
            any contract, recompute it in your browser.
          </p>
          <div className="ag-hero__ctas">
            <Link data-testid="roll-hero-add" className="ag-btn ag-btn--primary" to="/add">
              <span>Add your randomness</span>
              <span className="ag-btn__arrow" aria-hidden>→</span>
            </Link>
            <Link data-testid="roll-hero-verify" className="ag-btn" to="/verify">
              <span>Verify a round</span>
              <span className="ag-btn__arrow" aria-hidden>→</span>
            </Link>
          </div>
          <p className="ag-hero__who" data-testid="hero-who">
            Every round, on chain: the core verifies each ML-DSA-87 commit, refuses late or forged ones, and the value recomputes in
            your browser. The limit: we run every actor today ({seatsTeam} of 5 keeper seats, the anchor, the relayer);{' '}
            <span style={{ whiteSpace: 'nowrap' }}>ML-KEM</span> protects at round time only.{' '}
            <Link className="ag-tap" to="/judges">Who runs what</Link>
          </p>
        </div>
        <figure className="ag-hud" data-testid="hero-art">
          <div className="ag-hud__ring">
            <AstragalArt
              bytes={heroBytes}
              filled={32}
              face={heroThrow.faces[0]}
              spin
              label={`Round ${beacon.round}'s 32-byte value drawn as a ring of 32 ticks around a knucklebone showing face ${heroThrow.faces[0]}.`}
            />
          </div>
          <figcaption className="ag-mono ag-hud__cap">
            <span>ROUND {beacon.round} · 32 BYTES</span>
            <span>FACE {heroThrow.faces[0]}</span>
          </figcaption>
        </figure>
      </section>

      {/* 2 — Live big-number strip */}
      <section aria-label="Beacon numbers" style={{ borderBlock: '1px solid var(--ag-line)' }}>
        <div className="ag-wrap ag-strip">
          <div>
            <p className="ag-num" style={{ fontSize: 40, margin: 0, fontFamily: "'Fraunces Variable', Fraunces, serif" }}>
              <Count to={data.outside.houseRequestCount} />
            </p>
            <p style={{ margin: '4px 0 0', color: 'var(--ag-slate)' }}>Commit-reveal house requests <Tag kind="RECORDED" title="Read 29 Nov 2026" /></p>
          </div>
          <div>
            <p className="ag-num" style={{ fontSize: 40, margin: 0, fontFamily: "'Fraunces Variable', Fraunces, serif" }}>
              <Count to={data.outside.providerRequestCount} />
            </p>
            <p style={{ margin: '4px 0 0', color: 'var(--ag-slate)' }}>Provider hash-chain requests <Tag kind="RECORDED" title="Read 29 Nov 2026" /></p>
          </div>
          <div>
            <p className="ag-num" style={{ fontSize: 40, margin: 0, fontFamily: "'Fraunces Variable', Fraunces, serif" }}>
              <Count to={data.outside.blockhashRafflePotQor} />
            </p>
            <p style={{ margin: '4px 0 0', color: 'var(--ag-slate)' }}>QOR in the blockhash raffle pot <Tag kind="RECORDED" title={`Read ${read}`} /></p>
          </div>
          <div>
            <p className="ag-num" style={{ fontSize: 40, margin: 0, fontFamily: "'Fraunces Variable', Fraunces, serif" }}>
              <Count to={data.pq.mldsa87.sigBytes} />
            </p>
            <p style={{ margin: '4px 0 0', color: 'var(--ag-slate)' }}>bytes in an ML-DSA-87 signature <Tag kind="RECORDED" title="On-chain algorithm fact" /></p>
          </div>
        </div>
        <p className="ag-wrap" style={{ color: 'var(--ag-slate)', paddingBottom: 20, marginTop: 0 }}>
          Counts are addresses and reads, not people. Astragal rounds: Round {latest.id} finalized — value{' '}
          <span className="ag-mono">{shortHash(latest.value)}</span>, {latest.guests} guest, {latest.anchors} anchor
          {latest.anchors === 1 ? '' : 's'}, {latest.strong ? 'a strong round' : 'guest-only, not a strong round'}.
          Round {firstFinRec.round} was the earliest finalized LIVE round (guest-only, {firstFinRec.guestsIncluded} guest,{' '}
          {firstFinRec.anchorsIncluded} anchors); Round {firstRec.round} {firstRec.statusName.toLowerCase()} and never finalized.{' '}
          <Link className="ag-tap" to="/judges">See the judge checklist</Link>.
        </p>
      </section>

      <AstragalStage />

      {/* Throws ledger — the three recorded RandProbe throws (H-2: below the
          hero so the hero fits one screen). */}
      <section className="ag-wrap" aria-label="Recorded throws">
        <ThrowLedger txs={snap.gap.snapTxs} />
      </section>


      {/* Live round */}
      <section className="ag-wrap" style={{ paddingBlock: 48 }} aria-label="Live round">
        <div style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
          <h2 className="ag-h2" style={{ margin: 0 }}>The round</h2>
          <div role="tablist" aria-label="Instance" style={{ display: 'flex', gap: 12, marginLeft: 'auto' }}>
            <button data-testid="roll-tab-live" type="button" role="tab" aria-selected={roundTab === 'live'} className="ag-btn" style={{ minHeight: 44, padding: '10px 16px' }} onClick={() => setRoundTab('live')}>LIVE</button>
            <button data-testid="roll-tab-lab" type="button" role="tab" aria-selected={roundTab === 'lab'} className="ag-btn" style={{ minHeight: 44, padding: '10px 16px' }} onClick={() => setRoundTab('lab')}>LAB</button>
          </div>
        </div>
        <p role="status" style={{ color: 'var(--ag-slate)', marginTop: 12 }}>
          {roundTab === 'live' ? (
            <>
              LIVE instance · Round {latest.id} finalized — value{' '}
              <span className="ag-mono">{shortHash(latest.value)}</span>{' '}
              <Tag kind={roundsTag} title={chain.data ? 'Read from the chain on this visit' : 'Recorded snapshot — live read pending'} />{' '}
              Finalize tx{' '}
              <TxRef hash={latestRec.txs.finalize} />
              <BlockRef block={latestRec.finalizeBlock} />.{' '}
              {openRoundIds.length > 0
                ? `${openRoundIds.length === 1 ? `Round ${openRoundIds[0]} is` : `Rounds ${openRoundIds.join(' and ')} are`} still Open (never finalized); latest finalized round is ${latestFinalized?.id ?? '—'}.`
                : 'No round is open right now.'}
            </>
          ) : (
            <>
              LAB instance · Core deployed 29 Nov 2026 (<span className="ag-mono">{shortHash(deployments.lab.contracts.astragal.address)}</span>) — no LAB round has run yet.
            </>
          )}
        </p>
        {roundTab === 'lab' && (
          <p role="status" style={{ background: 'var(--ag-card)', border: '1px solid var(--ag-line)', borderRadius: 12, padding: 12 }}>
            LAB: shortened windows, operator-run keepers, used for the attack lab and short-window tests.
          </p>
        )}
        <div className="ag-phasebar" style={{ marginTop: 24 }} aria-label="Round phases">
          {PHASES.map((p, i) => (
            <div key={p} className="ag-phasebar__item">
              <div className="ag-phase"><i style={{ width: latest.statusName === 'Finalized' ? '100%' : '0%' }} /></div>
              <p style={{ fontSize: 15, color: 'var(--ag-slate)', margin: '6px 0 0' }}>{i + 1}. {p}</p>
            </div>
          ))}
        </div>
        <div className="ag-grid ag-grid--2" style={{ marginTop: 28 }}>
          <div className="ag-card">
            <h3 style={{ marginTop: 0 }}>Round {latest.id} finalized <Tag kind={roundsTag} title={chain.data ? 'Read from the chain on this visit' : 'Recorded snapshot — live read pending'} /></h3>
            <p>
              Value <span className="ag-mono" title={latest.value}>{shortHash(latest.value)}</span> — {latest.guests} guest,{' '}
              {latest.anchors} anchor{latest.anchors === 1 ? '' : 's'},{' '}
              {latest.strong ? (
                <>a <strong>strong round</strong> (isStrong=true: the anchor committed and revealed).</>
              ) : (
                <>guest-only round, <strong>not a strong round</strong> (isStrong=false: no anchor commits).</>
              )}{' '}
              {latestRec.valueOk ? 'The value is byte-identical to the local recompute from the secret.' : 'The value has not been recomputed locally yet.'}{' '}
              Finalize tx{' '}
              <TxRef hash={latestRec.txs.finalize} />
              <BlockRef block={latestRec.finalizeBlock} />. A round takes about 5–6 minutes to finish.
            </p>
            <p style={{ color: 'var(--ag-slate)' }}>
              {latestRec.txs.revealAnchor
                ? 'The anchor committed and revealed itself, in the enforced order (guests first, anchors second); no reconstruction was needed.'
                : latestRec.txs.commitAnchor
                  ? 'The anchor never revealed; keepers reconstructed its secret.'
                  : latest.anchors === 0
                    ? 'No anchor took part in this round, so there was nothing to reveal or reconstruct.'
                    : 'An anchor took part; its reveal tx is not recorded.'}{' '}
              {pairRole === 'control'
                ? `Round ${latest.id} is the A/B pair's control arm — the full pair, fault round ${labJson.faultRound} + control round ${labJson.controlRound}, is on /lab.`
                : pairRole === 'fault'
                  ? `Round ${latest.id} is the A/B pair's fault arm — the anchor aborted after committing and keepers reconstructed its secret; the full pair, fault round ${labJson.faultRound} + control round ${labJson.controlRound}, is on /lab.`
                  : 'The A/B fault/control pair is on /lab.'}
            </p>
            <BoneTray
              currentThrow={recordedThrow}
              phase="finalized"
              caption={`Throw derived from the first recorded RandProbe tx — the bones show how a throw is read from value bytes. The LIVE round value above is the real round-${latest.id} value.`}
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
            <p>
              {latest.guests > 0 ? (
                <>
                  Guest: house guest{' '}
                  <a className="ag-mono ag-addr" href={PROOF_ADDR(houseGuest)}>{shortHash(houseGuest)}</a>
                  {' '}· committed + revealed.{' '}
                </>
              ) : (
                <>Guests: none in this round. </>
              )}
              Anchor: house anchor{' '}
              <a className="ag-mono ag-addr" href={PROOF_ADDR(houseAnchor)}>{shortHash(houseAnchor)}</a>
              {' '}· committed + revealed. Keepers: {seatsClaimed} of {recordedSeatsData.seats.length} seats claimed{seatsClaimed === seatsTeam ? ', all operator-run' : `, ${seatsTeam} operator-run`}. Anchors: {latest.anchors}
              {latest.strong
                ? ' — this round is strong (isStrong=true: the anchor committed and revealed).'
                : ' — no anchors participated; strong rounds need anchor commits.'}
            </p>
            <h3>What happened</h3>
            <p style={{ color: 'var(--ag-slate)' }}>
              Round {latest.id}: opened{' '}
              <TxRef hash={latestRec.txs.open} />
              <BlockRef block={latestRec.openBlock} />
              {([
                ['commit anchor', latestRec.txs.commitAnchor],
                ['commit guest', latestRec.txs.commitGuest],
                ['reveal guest', latestRec.txs.revealGuest],
                ['reveal anchor', latestRec.txs.revealAnchor],
                ['reconstruct', latestRec.txs.reconstruct],
                ['settle anchor', latestRec.txs.settleAnchor],
              ] as Array<[string, string | null | undefined]>)
                .filter((s): s is [string, string] => !!s[1])
                .map(([label, h]) => (
                  <span key={label}>
                    {' '}· {label}{' '}
                    <a className="ag-mono ag-addr" href={PROOF_TX(h)}>{shortHash(h)}</a>
                  </span>
                ))}
              {' '}· finalized{' '}
              <TxRef hash={latestRec.txs.finalize} />
              <BlockRef block={latestRec.finalizeBlock} />. Round {firstFinRec.round} was the first
              finalized LIVE round: opened block {firstFinRec.openBlock.toLocaleString()}, finalized block{' '}
              {firstFinRec.finalizeBlock?.toLocaleString() ?? 'not recorded'}.
            </p>
          </div>
        </div>

        {/* Raffle strip + Dice — C-26: both cards were empty placeholders
            ("No raffle has run yet" / "No throws yet"). They now carry
            real recorded content: the raffle states why no raffle ran
            (no finalized round has ever had an OUTSIDE entrant — the
            latest finalized round's only guest was the house guest, TEAM
            — 0 of 0 paid outside), and Dice lists the last throws, which
            are the three recorded RandProbe throws. R4-3: the reason
            cites the standing state, not the first round (Round 2). */}
        <div className="ag-grid ag-grid--2" style={{ marginTop: 16 }}>
          <div className="ag-card">
            <h3 style={{ marginTop: 0 }}>Raffle</h3>
            <p>
              <Tag kind="SNAPSHOT" title="Recorded snapshot" /> No raffle has run yet. Only our own entrants so far — no
              OUTSIDE winner exists. Raffles paid to OUTSIDE addresses: <strong className="ag-num">0 of 0</strong>.
            </p>
            <p style={{ color: 'var(--ag-slate)' }}>The raffle pays real testnet QOR from the beacon. The house guest still enters its own raffle — that is disclosed here, not hidden. Round {latest.id} — the latest finalized round — had {latestRec.guestsIncluded} guest (house, TEAM) and 0 OUTSIDE entrants, and no finalized round so far has had an OUTSIDE entrant, so there was nobody outside to pay — no raffle ran.</p>
            <p><Link className="ag-tap" to="/judges">Outside counts on /judges</Link></p>
          </div>
          <div className="ag-card">
            <h3 style={{ marginTop: 0 }}>Dice — free play</h3>
            <p style={{ color: 'var(--ag-slate)' }}>
              Dice is free play — no wagering, no house, no payable dice. The last throws are the three recorded
              RandProbe throws — the same faces the ledger reads, from the round value, never chosen.
            </p>
            <ul style={{ listStyle: 'none', padding: 0, margin: '12px 0 0', display: 'grid', gap: 12 }}>
              {snap.gap.snapTxs.map((t, i) => (
                <li key={t.tx}>
                  <strong>{recordedThrows[i].faces.join(' · ')}</strong> — {recordedThrows[i].venus ? 'Venus' : 'not Venus'} · block{' '}
                  {t.block.toLocaleString()}{' '}
                  <a className="ag-mono ag-addr" href={PROOF_TX(t.tx)}>{shortHash(t.tx)}</a>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </section>

      {/* 3 — Proof marquee (CL-1: receipts first — the judge reads the records before the mechanism) */}
      <section style={{ paddingBlock: 48 }} aria-label="Proof records">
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
              <a key={i} className="ag-marquee__item ag-mono" href={PROOF_TX(t.tx)}>
                RandProbe snap · block {t.block.toLocaleString()} · {shortHash(t.tx)}
              </a>
            ))}
          </div>
        </div>
        <div className="ag-marquee" style={{ marginTop: 12 }}>
          <div className="ag-marquee__track" style={{ animationPlayState: tickersPaused ? 'paused' : undefined }}>
            {[
              { label: `Commit-reveal house requestCount() = ${data.outside.houseRequestCount}`, href: PROOF_ADDR(snap.outside.houseContract) },
              { label: `Provider hash-chain requestCount() = ${data.outside.providerRequestCount}`, href: PROOF_ADDR(snap.outside.providerContract) },
              { label: `Blockhash raffle pot ${data.outside.blockhashRafflePotQor} QOR`, href: PROOF_ADDR(snap.outside.blockhashRaffle) },
              { label: 'ML-DSA-87 pk 2,592 B · sig 4,627 B', href: '/broken' },
              { label: 'ML-KEM-1024 pk 1,568 B', href: '/broken' },
            ].concat([
              { label: `Commit-reveal house requestCount() = ${data.outside.houseRequestCount}`, href: PROOF_ADDR(snap.outside.houseContract) },
              { label: `Provider hash-chain requestCount() = ${data.outside.providerRequestCount}`, href: PROOF_ADDR(snap.outside.providerContract) },
              { label: `Blockhash raffle pot ${data.outside.blockhashRafflePotQor} QOR`, href: PROOF_ADDR(snap.outside.blockhashRaffle) },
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
      <section className="ag-wrap" style={{ paddingBlock: 40 }}>
        <Rise as="h2" className="ag-h2" text="The old randomness is already broken." />
        <p className="ag-lead">Scroll — the legacy value falls apart. The beacon value holds.</p>
        <div style={{ marginTop: 28 }}>
          <Shatter legacy="BLOCKHASH  0x0000…0000" steady={`ASTRAGAL — Round ${latest.id} finalized · value ${shortHash(latest.value)}`} />
        </div>
        <p style={{ color: 'var(--ag-slate)' }}>
          <Link className="ag-tap" to="/broken">See the experiment</Link> — three mined transactions, decoded logs, and the five
          contracts that read the opcode.
        </p>
      </section>

      {/* 6 — Dark stage */}
      <section className="ag-dark" data-dark style={{ paddingBlock: 56 }}>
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
                <g fill="#EFE7D6" fontSize="16" fontFamily="'JetBrains Mono Variable', 'JetBrains Mono', monospace">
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
# three mined txs, blocks 10943817 / 18 / 19`}
              </pre>
              <p style={{ color: 'var(--ag-slate)' }}>
                The probe is the experiment, not the claim: it calls peek() on RandProbe and prints what the chain
                returns.
              </p>
              <p style={{ marginBottom: 0 }}>
                Probe{' '}
                <a className="ag-mono ag-addr" href={PROOF_ADDR(snap.gap.randProbe)}>{shortHash(snap.gap.randProbe)}</a>
                {' '}· <Link className="ag-tap" to="/broken">Run it yourself</Link>
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* 7 — Checklist & receipt */}
      <section className="ag-wrap" style={{ paddingBlock: 48 }}>
        <div className="ag-grid ag-grid--2">
          <div>
            <Rise as="h2" className="ag-h2" text="The record, check by check." />
            <ul style={{ listStyle: 'none', padding: 0, marginTop: 24, display: 'grid', gap: 16 }}>
              {[
                ['Open /judges', 'Twelve live reads. No hard-coded PASS.'],
                ['Recompute a round', '/verify runs the same code as ops/reverify.mjs, in your browser.'],
                ['Read the seat table', 'Who operates what, who paid for it, funding trace per seat.'],
                ['Run the A/B pair', '/lab shows the abort, the reconstruction, and the separate LIVE control round.'],
              ].map(([h, p]) => (
                <li key={h} style={{ display: 'flex', gap: 12, alignItems: 'flex-start' }}>
                  <SvgCheck on />
                  <div><strong>{h}</strong><p style={{ margin: '2px 0 0', color: 'var(--ag-slate)' }}>{p}</p></div>
                </li>
              ))}
            </ul>
          </div>
          <div className="ag-card ag-dark" data-dark>
            <p className="ag-mono" style={{ marginTop: 0, color: '#6b6352' }}>
              $ node{' '}
              <a className="ag-tap" href="/ops/reverify.mjs">ops/reverify.mjs</a>
              {' '}— real output, 2 Dec 2026, with API_URL set
            </p>
            <pre className="ag-mono" style={{ whiteSpace: 'pre-wrap', margin: 0 }}>
{`PASS R6 rounds 65-85: 21 anchors' sharesRoot = keccak256 of their 5 share commitments; 8 revealed dealings re-dealt (secret + seed, Shamir 3-of-5) with every share commitment matching
PASS R7 rounds 65-85: 21 anchors' envelopesRoot recomputed from 84 EnvelopeSealed logs (an empty seat hashes the empty string)
PASS R8 rounds 65-85: 21 rounds' AcksClosed (certifiedMask, unresolved) recomputed from the Acked logs, certified at 4 or more seat acks
PASS R19 recorded pair (first deployment) 12(reconstructed)+13(revealed): values match chain, both arms recompute==treatment!=drop, 30/30 rows mined status 1
PASS R20 OUTSIDE seats=0 funding groups=0 team=4
PASS R21 3 compare rows dated
21 passed, 0 failed, 0 skipped`}
            </pre>
            <p style={{ color: '#6b6352' }}>The real run: all 21 checks pass — deployments, rounds, seats, scans and the receipt itself. R6 to R8 re-deal the shares, re-hash the envelope root and recount the acks from the live core's logs. Without API_URL, R12 and R15 skip (they read the API).</p>
          </div>
        </div>
      </section>

      {/* Seat table preview (launch is operator-run on testnet, open to bond, J1-02 — now a chain fact:
          4 TEAM seats claimed, occupiedCount(0)==4, keepers match seats.json) */}
      <section className="ag-wrap" style={{ paddingBlock: 24 }}>
        <h2 className="ag-h2">Who operates what</h2>
        <div style={{ marginTop: 20 }}>
          <SeatTable seats={recordedSeats()} source={chain.isLive ? 'live' : 'snapshot'} />
        </div>
        <p><Link className="ag-tap" to="/judges">Full seat table on /judges</Link></p>
      </section>

      <ExpandingCta />
    </main>
  );
}
