import type { ReactNode } from 'react';
import { useRef, useState } from 'react';
import { useScroll, useMotionValueEvent, useTransform, motion, useReducedMotion } from 'framer-motion';
import { AstragalArt } from './AstragalArt';
import { Tag } from '../lib/labels';
import { facesOf, useBeaconRound, valueBytes } from '../lib/beacon';
import { headOf, phaseOf, PHASE_LABEL, useHeadBlock, useLatestRound } from '../lib/head';

const ZERO = new Uint8Array(32);

/**
 * Route masthead: heading and lead, then a wide generated illustration
 * (public/art/<art>.webp, tagged Illustration) with a labelled frame that
 * draws the live ring. The picture drifts slowly with scroll (parallax);
 * it is always painted, never hidden.
 * - "round": newest finalized round's 32 bytes (LIVE or RECORDED). With
 *   `scrollFill` the ring lights one tick per 1/32 of the page scrolled.
 * - "dead": all ticks at minimum, BLOCKHASH reads 0 on QoreChain;
 *   tagged Illustration because it draws that fact.
 */
export function RouteMast({
  art,
  variant = 'round',
  scrollFill = false,
  hud = true,
  children,
}: {
  art: 'add' | 'verify' | 'broken' | 'compare' | 'judges' | 'lab';
  hud?: boolean;
  variant?: 'round' | 'dead';
  scrollFill?: boolean;
  children: ReactNode;
}) {
  const dead = variant === 'dead';
  const beacon = useBeaconRound();
  const latest = useLatestRound().round;
  const head = headOf(latest, useHeadBlock());
  const now = !dead && latest && head != null ? { r: latest.round, phase: phaseOf(latest, head), left: latest.status === 'Open' && head < latest.commitEnd ? latest.commitEnd - head : null } : null;
  const bytes = dead ? ZERO : valueBytes(beacon.value);
  const face = dead ? 1 : facesOf(beacon.value).faces[0];
  const [lit, setLit] = useState(dead ? 0 : 32);
  const { scrollYProgress } = useScroll();
  useMotionValueEvent(scrollYProgress, 'change', (v) => {
    if (scrollFill && !dead) setLit(Math.max(1, Math.min(32, Math.ceil(v * 34))));
  });
  const still = useReducedMotion();
  const ref = useRef<HTMLElement>(null);
  const { scrollYProgress: local } = useScroll({ target: ref, offset: ['start end', 'end start'] });
  const y = useTransform(local, [0, 1], ['-4%', '4%']);
  return (
    <header className="ag-mast">
      <div className="ag-mast__text">{children}</div>
      <figure className="ag-mast__banner" ref={ref}>
        <picture>
          <source media="(max-width: 860px)" srcSet={`/art/${art}-sm.webp`} />
          <motion.img src={`/art/${art}.webp`} alt="" width={1920} height={1080} decoding="async" style={still ? undefined : { y, scale: 1.1 }} />
        </picture>
        {hud && <div className="ag-hud ag-hud--mast">
          <div className="ag-hud__ring">
            <AstragalArt
              bytes={bytes}
              filled={lit}
              face={face}
              spin={!dead}
              label={dead
                ? 'A knucklebone inside a ring of 32 ticks, every tick at its shortest: BLOCKHASH reads 0 on QoreChain.'
                : `Round ${beacon.round}'s 32-byte value as a ring of 32 ticks around a knucklebone.`}
            />
          </div>
          <div className="ag-mono ag-hud__cap">
            <span>{dead ? 'BLOCKHASH = 0' : `ROUND ${beacon.round} VALUE`}</span>
            <span className="ag-hud__tags">
              {!dead && <Tag kind={beacon.source} />}
              <Tag kind="ILLUSTRATION" title={dead ? 'Draws a measured fact' : 'The backdrop is a generated illustration'} />
            </span>
          </div>
          {now && (
            <p className="ag-mono ag-hud__now" data-testid="mast-now" aria-live="polite">
              {now.r === beacon.round && now.phase === 'finalized'
                ? `NOW: ROUND ${now.r} FINALIZED · NEXT NOT OPEN YET`
                : `NOW: ROUND ${now.r} · ${PHASE_LABEL[now.phase].toUpperCase()}${now.left != null ? ` · ${now.left.toLocaleString()} BLOCKS LEFT` : ''}`}
            </p>
          )}
        </div>}
        {!hud && <figcaption className="ag-mast__tag"><Tag kind="ILLUSTRATION" title="The picture is a generated illustration, not data" /></figcaption>}
      </figure>
    </header>
  );
}
