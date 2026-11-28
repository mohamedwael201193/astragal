import { motion, useMotionValueEvent, useScroll, useTransform } from 'framer-motion';
import { useRef, useState } from 'react';

/** Pinned scroll story (~300vh, sticky viewport). Left: numbered steps +
 *  scaleY progress bar. Right: live preview keyed by step (passed as
 *  children). Collapses to a single active step on < 720px via CSS. */
export function Story({ steps, preview }: { steps: Array<[string, string]>; preview: (step: number) => React.ReactNode }) {
  const ref = useRef<HTMLElement>(null);
  const { scrollYProgress } = useScroll({ target: ref, offset: ['start start', 'end end'] });
  const [step, setStep] = useState(0);
  useMotionValueEvent(scrollYProgress, 'change', (p) =>
    setStep(Math.min(steps.length - 1, Math.floor(p * (steps.length + 0.0001)))),
  );
  const bar = useTransform(scrollYProgress, [0, 1], [0, 1]);
  return (
    <section ref={ref} className="ag-story" id="story" aria-label="How a round works">
      <div className="ag-story__pin">
        <div className="ag-wrap" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 48, width: '100%' }}>
          <div>
            <h2 className="ag-h2">How a round works</h2>
            <div style={{ display: 'flex', gap: 16, marginTop: 24 }}>
              <div style={{ position: 'relative', width: 3, background: 'var(--ag-line)', borderRadius: 3, alignSelf: 'stretch' }}>
                <motion.div className="ag-story__bar" style={{ scaleY: bar, position: 'absolute', inset: 0 }} />
              </div>
              <div style={{ flex: 1 }}>
                {steps.map(([h, p], i) => (
                  <motion.div
                    key={h}
                    className="ag-story__step"
                    animate={{ opacity: i === step ? 1 : 0.28 }}
                    aria-current={i === step ? 'step' : undefined}
                  >
                    <span className="ag-mono" style={{ color: 'var(--ag-ochre)' }}>
                      {i + 1}
                    </span>
                    <h3 style={{ margin: '4px 0' }}>{h}</h3>
                    <motion.p
                      initial={false}
                      animate={{ height: i === step ? 'auto' : 0, opacity: i === step ? 1 : 0, margin: 0, overflow: 'hidden' }}
                      transition={{ duration: 0.45, ease: [0.16, 1, 0.3, 1] }}
                    >
                      {p}
                    </motion.p>
                  </motion.div>
                ))}
              </div>
            </div>
          </div>
          <div>{preview(step)}</div>
        </div>
      </div>
    </section>
  );
}
