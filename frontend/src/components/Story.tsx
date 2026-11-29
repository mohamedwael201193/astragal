import { motion, useMotionValueEvent, useScroll, useTransform } from 'framer-motion';
import { useRef, useState } from 'react';

/** Pinned scroll story (~300vh, sticky viewport). Single-column ledger
 *  (identity audit, 2026-11-29): the first version split steps-left /
 *  preview-card-right — the same two-column rhythm as the old hero and as
 *  Pocket Drop's split layouts. Now the steps are ledger rows and the
 *  preview is an exhibit strip under the active row, full width. The pin
 *  and the scroll-driven step still explain the mechanism; the layout no
 *  longer mirrors the hero. */
export function Story({ steps, preview }: { steps: Array<[string, string]>; preview: (step: number) => React.ReactNode }) {
  const ref = useRef<HTMLElement>(null);
  const { scrollYProgress } = useScroll({ target: ref, offset: ['start start', 'end end'] });
  const [step, setStep] = useState(0);
  useMotionValueEvent(scrollYProgress, 'change', (p) =>
    setStep(Math.min(steps.length - 1, Math.floor(p * (steps.length + 0.0001)))),
  );
  const bar = useTransform(scrollYProgress, [0, 1], [0, 1]);
  return (
    <section ref={ref} className="ag-story" id="story" aria-label="Four moves, one value">
      <div className="ag-story__pin">
        <div className="ag-wrap">
          <h2 className="ag-h2">Four moves, one value</h2>
          <div style={{ marginTop: 24, height: 3, background: 'var(--ag-line)', borderRadius: 3, overflow: 'hidden' }}>
            <motion.div style={{ height: '100%', background: 'var(--ag-ochre)', scaleX: bar, transformOrigin: 'left' }} />
          </div>
          <ol style={{ listStyle: 'none', padding: 0, margin: '8px 0 0', display: 'grid' }}>
            {steps.map(([h, p], i) => (
              <motion.li
                key={h}
                className="ag-story__step"
                animate={{ opacity: i === step ? 1 : 0.35 }}
                aria-current={i === step ? 'step' : undefined}
              >
                <div style={{ display: 'flex', gap: 16, alignItems: 'baseline' }}>
                  <span className="ag-mono" style={{ color: 'var(--ag-ochre-text)' }}>
                    {i + 1}
                  </span>
                  <div style={{ flex: 1 }}>
                    <h3 style={{ margin: 0 }}>{h}</h3>
                    {/* C-6: the step paragraph used to animate height:'auto'
                        (0.45s of LAYOUT per step change, on a 4x-throttled
                        phone, inside a 300vh pin). The step switch is now
                        instant — the row's opacity fade (compositor-only)
                        is the transition. */}
                    {i === step && <p style={{ margin: 0 }}>{p}</p>}
                  </div>
                </div>
                {i === step && <div style={{ marginTop: 16 }}>{preview(step)}</div>}
              </motion.li>
            ))}
          </ol>
        </div>
      </div>
    </section>
  );
}
