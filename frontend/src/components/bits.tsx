import { motion, useReducedMotion } from 'framer-motion';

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

/** Word-by-word masked headline rise; full phrase stays in aria-label. */
export function Rise({
  text,
  as = 'h2',
  className,
  delay = 0,
}: {
  text: string;
  as?: 'h1' | 'h2' | 'h3' | 'p';
  className?: string;
  delay?: number;
}) {
  const still = useReducedMotion();
  const TagEl = motion[as];
  return (
    <TagEl
      className={className}
      initial={still ? 'show' : 'hide'}
      whileInView="show"
      viewport={{ once: true, amount: 0.4 }}
      aria-label={text}
    >
      <span aria-hidden>
        {text.split(' ').map((word, i) => (
          <span key={`${i}-${word}`} className="ag-rise-mask">
            <motion.span
              style={{ display: 'inline-block' }}
              variants={{
                hide: { y: '105%' },
                show: { y: '0%', transition: { duration: 0.8, ease: [0.16, 1, 0.3, 1], delay: delay + i * 0.045 } },
              }}
            >
              {word}
              {i < text.split(' ').length - 1 ? ' ' : ''}
            </motion.span>
          </span>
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
