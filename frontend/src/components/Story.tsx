import { useRef, useState } from 'react';
import { useScrollProgress } from '../lib/scrollProgress';

/** Pinned scroll story (~300vh, sticky viewport). Single-column ledger
 *  (identity audit, 2026-11-29): the first version split steps-left /
 *  preview-card-right — the same two-column rhythm as the old hero and as
 *  Pocket Drop's split layouts. Now the steps are ledger rows and the
 *  preview is an exhibit strip under the active row, full width. The pin
 *  and the scroll-driven step still explain the mechanism; the layout no
 *  longer mirrors the hero.
 *
 *  C-6: the first version drove the step + progress bar through
 *  framer-motion's useScroll + useTransform, which re-measured the
 *  300vh section (forced layout) on every scroll event. The step now
 *  comes from useScrollProgress (lib/scrollProgress.ts — geometry cached
 *  per layout change, progress from window.scrollY only); the bar's
 *  scaleX is written directly to the DOM, and the step rows fade by a
 *  CSS opacity transition — no framer-motion, no React render per frame.
 *  The step only moves when the computed index moves (same guard as
 *  before), so a scroll through the section costs at most 3 renders. */
export function Story({ steps, preview }: { steps: Array<[string, string]>; preview: (step: number) => React.ReactNode }) {
  const ref = useRef<HTMLElement>(null);
  const barRef = useRef<HTMLDivElement>(null);
  const [step, setStep] = useState(0);
  const stepRef = useRef(0);
  useScrollProgress(
    ref,
    (p) => {
      const next = Math.min(steps.length - 1, Math.floor(p * (steps.length + 0.0001)));
      if (next !== stepRef.current) {
        stepRef.current = next;
        setStep(next);
      }
      const bar = barRef.current;
      if (bar) bar.style.transform = `scaleX(${p})`;
    },
    'through',
  );
  return (
    <section ref={ref} className="ag-story" id="story" aria-label="Four moves, one value">
      <div className="ag-story__pin">
        <div className="ag-wrap">
          <h2 className="ag-h2">Four moves, one value</h2>
          <div style={{ marginTop: 24, height: 3, background: 'var(--ag-line)', borderRadius: 3, overflow: 'hidden' }}>
            <div ref={barRef} style={{ height: '100%', background: 'var(--ag-ochre)', transform: 'scaleX(0)', transformOrigin: 'left' }} />
          </div>
          <ol style={{ listStyle: 'none', padding: 0, margin: '8px 0 0', display: 'grid' }}>
            {steps.map(([h, p], i) => (
              <li
                key={h}
                className="ag-story__step"
                style={{ opacity: i === step ? 1 : 0.35 }}
                aria-current={i === step ? 'step' : undefined}
              >
                <div style={{ display: 'flex', gap: 16, alignItems: 'baseline' }}>
                  <span className="ag-mono" style={{ color: 'var(--ag-ochre-text)' }}>
                    {i + 1}
                  </span>
                  <div style={{ flex: 1 }}>
                    <h3 style={{ margin: 0 }}>{h}</h3>
                    {/* CLS (C-5): the paragraph + preview used to mount only
                        on the active step, so every step change resized the
                        LI and its siblings (desktop CLS 0.2839, mobile
                        0.6258/0.298). Both wrappers are ALWAYS mounted with
                        a min-height reserved for the TALLEST step body
                        (measured 2026-11-29 in the real fonts: para 50px /
                        card 216px desktop, 99px / 293px mobile) — the step
                        switch now changes only opacity, never layout. */}
                    <div className="ag-story__para">{i === step && <p style={{ margin: 0 }}>{p}</p>}</div>
                  </div>
                </div>
                <div className="ag-story__prev">{i === step && preview(step)}</div>
              </li>
            ))}
          </ol>
        </div>
      </div>
    </section>
  );
}
