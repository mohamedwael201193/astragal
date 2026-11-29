import { useRef, useState } from 'react';
import { useScrollProgress } from '../lib/scrollProgress';

/** Pinned scroll story — COMPACT panel, not a tall ledger list
 *  (round-2 re-test, 2026-11-29). The first version listed all four
 *  steps as rows, each reserving its paragraph + preview heights even
 *  when inactive (the C-5 CLS guard) — the pin content ran ~1500px in
 *  a 1080px viewport, so the h2 and progress bar clipped off the top,
 *  the active step's card could sit below the fold, and steps 2–4 sat
 *  alone in ~300px of dead black void (the inactive steps' reserved
 *  space). The pin now shows ONE composed panel: the h2, the progress
 *  bar, a compact navigator row (all four step names, always visible),
 *  and the active step's body + exhibit. The height reservation survives
 *  — but for the SINGLE active panel only, sized to the tallest step
 *  body (measured 2026-11-29 in the real fonts: para 50px / card 216px
 *  desktop, 99px / 293px mobile) — so a step switch changes opacity
 *  and content, never layout. Total pin content is ~560px: it fits one
 *  viewport whole, at every scroll position, with no void and nothing
 *  clipped. The track tightens 300vh -> 240vh with it.
 *
 *  Step headings are real buttons now: clicking one scrolls the track
 *  to that step's band (its midpoint), so the heading visibly does
 *  something — the old rows looked clickable (numbered ledger headings)
 *  and did nothing. The scroll is user-initiated smooth scrolling; the
 *  step still advances from the same useScrollProgress mapping.
 *
 *  C-6: the step + progress bar are driven by useScrollProgress
 *  (lib/scrollProgress.ts — geometry cached per layout change, progress
 *  from window.scrollY only); the bar's scaleX is written directly to
 *  the DOM, and the panel fades by a CSS opacity transition — no
 *  framer-motion, no React render per frame. The step only moves when
 *  the computed index moves, so a scroll through the section costs at
 *  most 3 renders. */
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
  /** Jump to a step's band: the scroll position where the progress
   *  mapping puts that step active (its midpoint). Geometry is measured
   *  at click time, never cached — the section moves if fonts settle. */
  const goToStep = (i: number) => {
    const el = ref.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const top = r.top + window.scrollY;
    const y = top + ((i + 0.5) / steps.length) * (r.height - window.innerHeight);
    window.scrollTo({ top: y, behavior: 'smooth' });
  };
  return (
    <section ref={ref} className="ag-story" id="story" aria-label="Four moves, one value">
      <div className="ag-story__pin">
        <div className="ag-wrap">
          <h2 className="ag-h2">Four moves, one value</h2>
          <div style={{ marginTop: 24, height: 3, background: 'var(--ag-line)', borderRadius: 3, overflow: 'hidden' }}>
            <div ref={barRef} style={{ height: '100%', background: 'var(--ag-ochre)', transform: 'scaleX(0)', transformOrigin: 'left' }} />
          </div>
          <ol className="ag-story__nav" aria-label="Steps — select one to jump to it">
            {steps.map(([h], i) => (
              <li key={h}>
                <button
                  type="button"
                  data-testid={`story-step-${i + 1}`}
                  className="ag-story__navbtn"
                  aria-current={i === step ? 'step' : undefined}
                  onClick={() => goToStep(i)}
                >
                  <span className="ag-mono" aria-hidden>{i + 1}</span>
                  <span>{h}</span>
                </button>
              </li>
            ))}
          </ol>
          <div className="ag-story__panel" aria-live="polite">
            <h3 style={{ margin: 0 }}>{steps[step][0]}</h3>
            <div className="ag-story__para">
              <p style={{ margin: 0 }}>{steps[step][1]}</p>
            </div>
            <div className="ag-story__prev">{preview(step)}</div>
          </div>
        </div>
      </div>
    </section>
  );
}
