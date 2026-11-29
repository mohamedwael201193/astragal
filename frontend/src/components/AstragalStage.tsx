import { useRef, useState } from 'react';
import { useMotionValueEvent, useScroll } from 'framer-motion';
import { Link } from 'react-router-dom';
import { Tag } from '../lib/labels';
import { facesOf, useBeaconRound, valueBytes } from '../lib/beacon';
import { AstragalArt } from './AstragalArt';

/**
 * "The throw": one astragal pinned while the page scrolls through the four
 * real windows of a round. The ring of 32 ticks is the round's value; it
 * fills as the windows pass. Text stays in normal flow inside the pin and is
 * readable at every scroll position. Window lengths are in blocks, read from
 * the live API; seconds use the measured ~1.5 s block time and say so.
 */
const BLOCK_SECONDS = 1.5;

const STEPS = [
  { key: 'commit', name: 'Commit', text: 'Each hand seals a secret behind a hash and signs it with ML-DSA-87.' },
  { key: 'ack', name: 'Acknowledge', text: 'The five keepers confirm they hold their shares of the anchor secret. The window closes on a quorum of four.' },
  { key: 'reveal', name: 'Reveal', text: 'Secrets come out. The contract checks each one against its sealed hash.' },
  { key: 'recon', name: 'Reconstruct', text: 'If an anchor stays silent, three of five keepers rebuild its secret. Then the value is final and anyone can recompute it.' },
] as const;

export function AstragalStage() {
  const ref = useRef<HTMLElement>(null);
  const beacon = useBeaconRound();
  const bytes = valueBytes(beacon.value);
  const t = facesOf(beacon.value);
  const [p, setP] = useState(0);
  const [probe, setProbe] = useState<number | null>(null);
  const { scrollYProgress } = useScroll({ target: ref, offset: ['start start', 'end end'] });
  useMotionValueEvent(scrollYProgress, 'change', (v) => setP(Math.min(1, Math.max(0, v))));

  const stepIdx = Math.min(3, Math.floor(p * 4));
  const filled = Math.min(32, Math.round(p * 36));
  const face = t.faces[stepIdx];
  const win = beacon.windows;

  return (
    <section ref={ref} className="ag-stage" aria-label="How one round is thrown" data-testid="astragal-stage">
      <div className="ag-stage__pin">
        <div className="ag-stage__art">
          <AstragalArt
            bytes={bytes}
            filled={filled}
            face={face}
            label={`A knucklebone inside a ring of 32 ticks, one tick per byte of round ${beacon.round}'s value. ${filled} of 32 bytes lit.`}
            onProbe={setProbe}
          />
          <p className="ag-mono ag-stage__probe" aria-live="polite">
            {probe !== null
              ? `byte ${probe} · 0x${bytes[probe].toString(16).padStart(2, '0')} · ${bytes[probe]}`
              : `ROUND ${beacon.round} · ${filled}/32 BYTES · FACE ${face}`}
          </p>
        </div>
        <div className="ag-stage__copy">
          <p className="ag-mono ag-stage__kicker">
            One round, four windows <Tag kind={beacon.source} title={beacon.source === 'LIVE' ? 'Read from the API on this visit' : 'Recorded snapshot, live read pending'} />
          </p>
          <h2 className="ag-h2">Nobody picks the face.</h2>
          <ol className="ag-stage__steps">
            {STEPS.map((s, i) => {
              const blocks = win ? win[s.key] : null;
              return (
                <li key={s.key} className={i === stepIdx ? 'is-on' : ''} aria-current={i === stepIdx ? 'step' : undefined}>
                  <div className="ag-stage__stephead">
                    <span className="ag-num ag-stage__n">{i + 1}</span>
                    <strong>{s.name}</strong>
                    {blocks !== null && (
                      <span className="ag-mono ag-num ag-stage__blocks">
                        {blocks} blocks · about {Math.round(blocks * BLOCK_SECONDS)} s
                      </span>
                    )}
                  </div>
                </li>
              );
            })}
          </ol>
          <div className="ag-stage__texts" aria-live="polite">
            {STEPS.map((s, i) => (
              <p key={s.key} className={i === stepIdx ? 'is-on' : ''} aria-hidden={i === stepIdx ? undefined : true}>{s.text}</p>
            ))}
          </div>
          <p className="ag-mono ag-stage__value" data-testid="stage-value">
            round {beacon.round} value 0x{[...bytes].map((b) => b.toString(16).padStart(2, '0')).join('')}
          </p>
          <div className="ag-hero__ctas ag-stage__ctas">
            <Link className="ag-btn ag-btn--primary" to="/add"><span>Add your randomness</span><span className="ag-btn__arrow" aria-hidden>→</span></Link>
            <Link className="ag-btn" to="/verify"><span>Recompute this round</span><span className="ag-btn__arrow" aria-hidden>→</span></Link>
          </div>
          <p className="ag-stage__note">Seconds are an estimate from a measured block time of about 1.5 s on Diana testnet.</p>
        </div>
      </div>
    </section>
  );
}
