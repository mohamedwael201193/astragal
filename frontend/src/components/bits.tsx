import { animate, motion, useInView, useMotionValue, useReducedMotion, useSpring } from 'framer-motion';
import { useEffect, useRef, useState, type ReactNode } from 'react';

export function Count({
  to,
  className,
  format = (n: number) => Math.round(n).toLocaleString('en-US'),
}: {
  to: number;
  className?: string;
  format?: (n: number) => string;
}) {
  const ref = useRef<HTMLSpanElement>(null);
  const seen = useInView(ref, { once: true, amount: 0.6 });
  const still = useReducedMotion();
  const [val, setVal] = useState(still ? to : 0);
  useEffect(() => {
    if (!seen) return;
    if (still) {
      setVal(to);
      return;
    }
    const controls = animate(0, to, { duration: 1.6, ease: [0.16, 1, 0.3, 1], onUpdate: setVal });
    return () => controls.stop();
  }, [seen, to, still]);
  return (
    <span ref={ref} className={className}>
      {format(val)}
    </span>
  );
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

/** Spring magnetic pull on desktop mouse pointers only. */
export function Magnetic({ children, strength = 0.28 }: { children: ReactNode; strength?: number }) {
  const ref = useRef<HTMLSpanElement>(null);
  const still = useReducedMotion();
  const [pos, setPos] = useState({ x: 0, y: 0 });
  return (
    <motion.span
      ref={ref}
      style={{ display: 'inline-block' }}
      animate={pos}
      transition={{ type: 'spring', stiffness: 220, damping: 16, mass: 0.4 }}
      onPointerMove={(e) => {
        if (still || e.pointerType !== 'mouse' || !ref.current) return;
        const r = ref.current.getBoundingClientRect();
        setPos({ x: (e.clientX - r.left - r.width / 2) * strength, y: (e.clientY - r.top - r.height / 2) * strength });
      }}
      onPointerLeave={() => setPos({ x: 0, y: 0 })}
    >
      {children}
    </motion.span>
  );
}

/** Desktop follower ring (system cursor remains visible). */
export function Cursor() {
  const x = useMotionValue(-100);
  const y = useMotionValue(-100);
  const sx = useSpring(x, { stiffness: 500, damping: 40, mass: 0.5 });
  const sy = useSpring(y, { stiffness: 500, damping: 40, mass: 0.5 });
  const [big, setBig] = useState(false);
  const [on, setOn] = useState(false);
  const [dark, setDark] = useState(false);
  useEffect(() => {
    if (!matchMedia('(pointer: fine)').matches || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    setOn(true);
    const mv = (e: PointerEvent) => {
      x.set(e.clientX);
      y.set(e.clientY);
      const t = e.target as HTMLElement;
      setBig(!!t.closest('a,button,[data-cursor]'));
      setDark(!!t.closest('[data-dark],.ag-dark'));
    };
    addEventListener('pointermove', mv, { passive: true });
    return () => removeEventListener('pointermove', mv);
  }, [x, y]);
  if (!on) return null;
  return (
    <motion.div
      className={`ag-cursor ${dark ? 'is-dark' : ''}`}
      style={{ x: sx, y: sy }}
      animate={{ scale: big ? 1.9 : 1 }}
      transition={{ type: 'spring', stiffness: 300, damping: 22 }}
      aria-hidden
    />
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
