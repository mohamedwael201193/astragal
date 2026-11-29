import { useRef } from 'react';
import { useScrollProgress } from '../lib/scrollProgress';

/**
 * Shatter — the legacy-vs-beacon contrast, redrawn 2026-11-29 (parent
 * harsh review #1). The first version scattered the legacy
 * `BLOCKHASH = 0x0000…0000` string in 4-char fragments as the user
 * scrolled — mid-scroll the fragments overlapped each other and the card
 * heading ("BLOC / KHAS / H 0 / x000 / 0…00 / 00") and the text was
 * illegible at every intermediate scroll position by design. The string
 * now renders WHOLE at every scroll position (struck-through in oxide,
 * dimmed — it is broken, and you can read that it is broken).
 *
 * Round-2 re-test R7-4: the fracture line ALSO drew across the text —
 * the zigzag SVG sat absolutely positioned over the legacy line, so a
 * red zigzag struck through "BLOCKHASH 0x0000…0000". The crack now
 * draws in its own band BELOW the legacy value (same scroll-driven
 * stroke-draw, same path, same timing) — the fracture is still there,
 * it just never crosses a glyph. The deliberate single line-through
 * on the text itself stays: one thin oxide rule through dimmed text
 * reads as "broken", and the value stays legible.
 * Right (ochre, steady): the beacon value card holds.
 * The crack is scroll-driven (user-controlled, like the story's progress
 * bar) — it is a plain SVG path whose stroke-dashoffset is written
 * directly to the DOM by useScrollProgress (lib/scrollProgress.ts),
 * never through React state per frame. C-6: the first version used
 * framer-motion's useScroll + useTransform, which re-measured the card
 * (forced layout) on every scroll event — the crack is the same visual,
 * the per-frame layout cost is gone. Reduced motion: the crack renders
 * fully drawn, static.
 */
export function Shatter({ legacy, steady }: { legacy: string; steady: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const pathRef = useRef<SVGPathElement>(null);
  useScrollProgress(
    ref,
    (p) => {
      const path = pathRef.current;
      if (!path) return;
      // The crack draws in as the card scrolls through the viewport
      // (same [0.15, 0.75] -> [0, 1] map the framer version used).
      const still =
        typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;
      const crack = still ? 1 : Math.min(1, Math.max(0, (p - 0.15) / 0.6));
      path.style.strokeDashoffset = String(1 - crack);
    },
    'enter',
  );
  return (
    <div ref={ref} className="ag-grid ag-grid--2" style={{ alignItems: 'stretch' }}>
      <div className="ag-card ag-dark" data-dark>
        <p style={{ color: '#a59e8f', marginTop: 0 }}>The old way — inside a real transaction</p>
        <p style={{ margin: 0 }}>
          <span
            className="ag-mono"
            style={{
              fontSize: 15,
              lineHeight: 1.9,
              whiteSpace: 'pre',
              textDecoration: 'line-through',
              textDecorationColor: 'var(--ag-oxide)',
              textDecorationThickness: 2,
              opacity: 0.75,
            }}
            aria-label={legacy}
          >
            {legacy}
          </span>
        </p>
        {/* R7-4: the fracture line lives in its own band under the legacy
            value — it used to overlay the text (absolute inset 0), so the
            zigzag struck through the BLOCKHASH glyphs. Same scroll-driven
            draw, same path; it just never crosses text anymore. */}
        <div className="ag-shatter__crack" aria-hidden>
          <svg viewBox="0 0 400 40" preserveAspectRatio="none">
            <path
              ref={pathRef}
              d="M0 22 L40 10 L80 28 L130 8 L180 26 L230 12 L280 30 L330 10 L400 20"
              fill="none"
              stroke="var(--ag-oxide)"
              strokeWidth="2"
              pathLength={1}
              strokeDasharray="1 1"
              style={{ strokeDashoffset: 1 }}
            />
          </svg>
        </div>
        <p style={{ color: '#a59e8f' }}>BLOCKHASH returns zero. PREVRANDAO is a constant. Any draw built on them is decided before it is drawn.</p>
      </div>
      <div className="ag-card" style={{ borderColor: 'var(--ag-ochre)', borderWidth: 2 }}>
        <p style={{ color: 'var(--ag-slate)', marginTop: 0 }}>The beacon — one value, many parties</p>
        <p className="ag-mono" style={{ fontSize: 15, lineHeight: 1.9, margin: 0, overflowWrap: 'anywhere' }}>
          {steady}
        </p>
        <p>
          Five bonded keepers, three-of-five shares, one honest anchor. An aborting anchor is reconstructed and the
          output is unchanged.
        </p>
      </div>
    </div>
  );
}
