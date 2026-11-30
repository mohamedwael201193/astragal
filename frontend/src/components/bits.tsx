import { motion, useReducedMotion } from 'framer-motion';
import { useState } from 'react';

export function Count({
  to,
  className,
  format = (n: number) => Math.round(n).toLocaleString('en-US'),
}: {
  to: number;
  className?: string;
  format?: (n: number) => string;
}) {
  // A recorded stat, rendered at its final value from first paint. The old
  // count-up started at 0, so crawlers, full-page captures and fast scrollers
  // saw 0 — or a mid-count wrong number — for a static recorded fact. The
  // animation explained nothing, so it is gone (hard-bans audit, 2026-11-29).
  return <span className={className}>{format(to)}</span>;
}

/** Headline reveal — opacity-only word fade, NEVER a masked rise.
 *  Round-2 re-test (2026-11-29, live build dbd1949): the old word-by-word
 *  masked rise clipped headings mid-glyph — the hero h1 "Roll the
 *  beacon." was masked at first paint (it resolves after ~1s, but first
 *  paint is the judgement), and every h2 clipped mid-letter while
 *  scrolling into view ("One value. Five keepers…", footer "Add your
 *  randomness."). The mask (overflow:hidden + y:105%) IS the bug: any
 *  mid-animation frame shows half a glyph. An opacity fade cannot clip:
 *  at every frame each word is whole, only fainter. The stagger keeps
 *  the word-by-word rhythm; the hero h1 takes `immediate` and renders
 *  in its final state from the very first paint (no animation at all —
 *  the page's one heavy moment is never caught mid-reveal).
 *  Reduced-motion / coarse pointers already rendered static, unchanged. */
export function Rise({
  text,
  as = 'h2',
  className,
  delay = 0,
  immediate = false,
}: {
  text: string;
  as?: 'h1' | 'h2' | 'h3' | 'p';
  className?: string;
  delay?: number;
  /** Render in the final state from first paint — no entrance animation. */
  immediate?: boolean;
}) {
  const still = useReducedMotion();
  // Primary pointer is touch: no entrance animation, ever (evaluated
  // once — the device's pointer does not change mid-session).
  const [coarse] = useState(
    () => typeof matchMedia !== 'undefined' && matchMedia('(pointer: coarse)').matches,
  );
  const show = still || coarse || immediate;
  const TagEl = motion[as];
  if (show) {
    // Static render: the plain tag with its text. No aria-hidden word
    // spans, no motion — the heading is final at first paint.
    const StaticTag = as;
    return <StaticTag className={className}>{text}</StaticTag>;
  }
  return (
    <TagEl
      className={className}
      initial="hide"
      whileInView="show"
      viewport={{ once: true, amount: 0.4 }}
      aria-label={text}
    >
      <span aria-hidden>
        {text.split(' ').map((word, i) => (
          <motion.span
            key={`${i}-${word}`}
            style={{ display: 'inline-block' }}
            variants={{
              hide: { opacity: 0 },
              show: { opacity: 1, transition: { duration: 0.6, ease: [0.16, 1, 0.3, 1], delay: delay + i * 0.05 } },
            }}
          >
            {word}
            {i < text.split(' ').length - 1 ? ' ' : ''}
          </motion.span>
        ))}
      </span>
    </TagEl>
  );
}

const DRAW = { off: { strokeDashoffset: 1 }, on: { strokeDashoffset: 0 } };

/** Self-drawing SVG checkmark (pathLength=1 technique, pixel-perfect.space). */
export function SvgCheck({ on, fail = false }: { on: boolean; fail?: boolean }) {
  const still = useReducedMotion();
  const v = on || still;
  return (
    <svg viewBox="0 0 40 40" className={`ag-check ${fail ? 'ag-check--fail' : ''}`} aria-hidden>
      <circle cx="20" cy="20" r="17" className="ag-check__track" />
      <motion.circle
        cx="20"
        cy="20"
        r="17"
        className="ag-check__ring"
        pathLength={1}
        strokeDasharray="1 1"
        variants={DRAW}
        initial={still ? 'on' : 'off'}
        animate={v ? 'on' : 'off'}
        transition={{ duration: 0.7, ease: [0.65, 0, 0.35, 1] }}
        style={{ rotate: -90, transformOrigin: '50% 50%' }}
      />
      {fail ? (
        <motion.path
          d="M14 14l12 12M26 14L14 26"
          className="ag-check__tick"
          pathLength={1}
          strokeDasharray="1 1"
          variants={DRAW}
          initial={still ? 'on' : 'off'}
          animate={v ? 'on' : 'off'}
          transition={{ duration: 0.4, delay: v && !still ? 0.55 : 0 }}
        />
      ) : (
        <motion.path
          d="M12.5 20.5 18 26l10-11"
          className="ag-check__tick"
          pathLength={1}
          strokeDasharray="1 1"
          variants={DRAW}
          initial={still ? 'on' : 'off'}
          animate={v ? 'on' : 'off'}
          transition={{ duration: 0.4, delay: v && !still ? 0.55 : 0 }}
        />
      )}
    </svg>
  );
}
