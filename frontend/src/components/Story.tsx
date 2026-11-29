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
 *  step still advances from the same useScrollProgress mapping. On the
 *  unpinned layout (phones / short viewports — the section is shorter
 *  than the viewport and fits on one screen) there is no scroll room
 *  for that, so the tap switches the panel directly in place instead,
 *  and scrolling never overrides the tapped step (the crossing progress
 *  would otherwise jump the step from 1 to 4 the moment the section
 *  top passed).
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
  // Unpinned layout (same breakpoints as the CSS rule that unpins the
  // story): the section is a normal static block, shorter than the
  // viewport, so scroll-driving the step is meaningless — by the time
  // the crossing progress reached step 4's band, the panel would have
  // scrolled off-screen. On unpinned layouts the step is TAP-driven:
  // the navigator buttons switch the panel in place, and scrolling
  // never overrides the tapped step. Evaluated once, like the
  // coarse-pointer check in bits.tsx.
  const [unpinned] = useState(
    () =>
      typeof matchMedia !== 'undefined' &&
      matchMedia('(max-width: 860px), (max-height: 750px)').matches,
  );
  useScrollProgress(
    ref,
    (p) => {
      // The progress bar always follows the scroll (direct DOM write);
      // the step only follows it while pinned.
      const bar = barRef.current;
      if (bar) bar.style.transform = `scaleX(${p})`;
      if (unpinned) return;
      const next = Math.min(steps.length - 1, Math.floor(p * (steps.length + 0.0001)));
      if (next !== stepRef.current) {
        stepRef.current = next;
        setStep(next);
      }
    },
    'through',
  );
  /** Jump to a step. Pinned: scroll the track to that step's band (its
   *  midpoint) — the scroll drives the step, so the heading visibly
   *  does something. Unpinned: the section fits in one viewport and
   *  has no scroll room, so the tap switches the panel directly, in
   *  place — scrolling there would move the panel away from the user.
   *  Geometry is measured at click time, never cached — the section
   *  moves if fonts settle. */
  const goToStep = (i: number) => {
    if (unpinned) {
      stepRef.current = i;
      setStep(i);
      return;
    }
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
