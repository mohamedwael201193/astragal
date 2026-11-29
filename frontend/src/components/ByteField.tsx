import { useEffect, useRef, useState } from 'react';
import { useScroll } from 'framer-motion';

/**
 * ByteField — the hero artefact canvas. Packs real bytes (RECORDED: the
 * three RandProbe snap tx hashes; LIVE: a finalized round's 32-byte value
 * once one exists) as cells clipped inside a knucklebone silhouette
 * (Path2D). Hover inspects the exact byte hex; hero scroll scatters cells
 * along radial vectors. Settles to an offscreen cache when idle so CPU
 * stays near zero. Reduced motion: renders the settled field once.
 *
 * No fly-in, no perpetual loop (C-6 + drawImage race): the first version
 * flew cells in over ~1.4 s (each frame redrawing ~96 cells with
 * isPointInPath) and its reduced-motion path drew progress=1 — i.e. the
 * field SCATTERED, the opposite of settled. Cells now sit at their final
 * positions from first paint; the explaining interaction is hover-inspect
 * and scroll-scatter, not an entrance. Draws happen only on mount, resize,
 * scroll-progress change, and probe change. The settled cache is captured
 * only after a real draw (W/H > 0, progress 0, no probe) and is blitted
 * under an identity transform at 1:1 device pixels, never under the DPR
 * transform and never before content exists.
 */
export function ByteField({ bytes, label }: { bytes: Uint8Array; label: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const { scrollYProgress } = useScroll({ target: wrapRef, offset: ['start start', 'end start'] });
  const [probe, setProbe] = useState<{ i: number; hex: string } | null>(null);
  const probeRef = useRef<{ i: number; hex: string } | null>(null);

  useEffect(() => {
    const cv = ref.current;
    const wrap = wrapRef.current;
    if (!cv || !wrap) return;
    const ctx = cv.getContext('2d')!;
    const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const touch = matchMedia('(pointer: coarse)').matches;
    const dpr = Math.min(window.devicePixelRatio || 1, touch ? 1.5 : 2);
    let W = 0;
    let H = 0;
    let settled: HTMLCanvasElement | null = null;

    // Knucklebone silhouette path (same shape as Bone.tsx, scaled to canvas).
    const bonePath = new Path2D(
      'M50 6 C66 6 78 16 80 30 C82 44 74 50 74 50 C74 50 82 56 80 70 C78 84 66 94 50 94 C34 94 22 84 20 70 C18 56 26 50 26 50 C26 50 18 44 20 30 C22 16 34 6 50 6 Z',
    );

    // Geometry: the byte cells pack into a grid that FILLS the bone's
    // interior bbox (path x 18..82, y 6..94), centred on the canvas.
    // cols/rows derive from the byte count and the interior aspect, so
    // every byte lands inside the silhouette instead of a 3-row band
    // above it (the first version's bug: fixed 32x3 grid at 9px).
    const geom = () => {
      const s = Math.min(W / 110, H / 110);
      const ix = W / 2 - 50 * s;
      const iy = H / 2 - 50 * s;
      const iw = 64 * s;
      const ih = 88 * s;
      const cols = Math.max(1, Math.round(Math.sqrt(bytes.length * iw / ih)));
      const rows = Math.ceil(bytes.length / cols);
      const cell = Math.min(iw / cols, ih / rows);
      const gw = cols * cell;
      const gh = rows * cell;
      return { s, ix, iy, cols, rows, cell, ox: W / 2 - gw / 2, oy: H / 2 - gh / 2 };
    };

    const cellAt = (i: number) => {
      const g = geom();
      const col = i % g.cols;
      const row = Math.floor(i / g.cols);
      return { x: g.ox + col * g.cell + g.cell / 2, y: g.oy + row * g.cell + g.cell / 2 };
    };

    function draw(progress: number) {
      if (!W || !H) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, W, H);
      const g = geom();
      const s = g.s;
      // Bone outline, scaled to fit.
      ctx.save();
      ctx.translate(W / 2 - 50 * s, H / 2 - 50 * s);
      ctx.scale(s, s);
      ctx.strokeStyle = 'rgba(184,115,31,0.55)';
      ctx.lineWidth = 2 / s;
      ctx.stroke(bonePath);
      ctx.restore();
      const scatter = progress;
      for (let i = 0; i < bytes.length; i++) {
        const { x, y } = cellAt(i);
        // Only draw cells inside the bone silhouette. isPointInPath
        // tests the point against the CURRENT transform, so reset to
        // identity first — under the DPR transform the test shrank
        // 2x and rejected every cell.
        ctx.save();
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        const inside = ctx.isPointInPath(bonePath, (x - g.ix) / s, (y - g.iy) / s);
        ctx.restore();
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        if (!inside) continue;
        const v = bytes[i];
        const dx = x - W / 2;
        const dy = y - H / 2;
        // Final positions from first paint: no fly-in. Scroll scatters
        // the field outward along the radial vectors (scatter 0..1).
        const px = W / 2 + dx * (1 + scatter * 0.9);
        const py = H / 2 + dy * (1 + scatter * 0.9);
        const hot = probeRef.current?.i === i;
        const alpha = 0.25 + (v / 255) * 0.65;
        ctx.fillStyle = hot
          ? '#b8731f'
          : v > 200
            ? `rgba(47,125,109,${alpha})`
            : `rgba(184,115,31,${alpha})`;
        const sz = hot ? g.cell - 1 : g.cell - 2;
        ctx.fillRect(px - sz / 2, py - sz / 2, sz, sz);
      }
    }

    /** The only render path: serve the settled cache when idle, otherwise
     *  draw and cache the settled frame (only after a real draw). */
    const render = () => {
      const p = still ? 0 : scrollYProgress.get();
      if (settled && p === 0 && !probeRef.current && W > 0 && H > 0) {
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.clearRect(0, 0, cv.width, cv.height);
        ctx.drawImage(settled, 0, 0);
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        return;
      }
      draw(p);
      if (p === 0 && !probeRef.current && W > 0 && H > 0 && !settled) {
        settled = document.createElement('canvas');
        settled.width = cv.width;
        settled.height = cv.height;
        settled.getContext('2d')!.drawImage(cv, 0, 0);
      }
    };

    const resize = () => {
      const r = wrap.getBoundingClientRect();
      W = r.width;
      H = r.height;
      cv.width = W * dpr;
      cv.height = H * dpr;
      cv.style.width = `${W}px`;
      cv.style.height = `${H}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      settled = null;
      render();
    };

    const onMove = (e: PointerEvent) => {
      const r = cv.getBoundingClientRect();
      const mx = e.clientX - r.left;
      const my = e.clientY - r.top;
      let best = -1;
      let bestD = geom().cell * 0.75;
      for (let i = 0; i < bytes.length; i++) {
        const { x, y } = cellAt(i);
        const d = Math.hypot(mx - x, my - y);
        if (d < bestD) {
          bestD = d;
          best = i;
        }
      }
      const next = best >= 0 ? { i: best, hex: bytes[best].toString(16).padStart(2, '0') } : null;
      probeRef.current = next;
      setProbe(next);
      settled = null;
      render();
    };
    const onLeave = () => {
      probeRef.current = null;
      setProbe(null);
      settled = null;
      render();
    };

    const ro = new ResizeObserver(resize);
    ro.observe(wrap);
    resize();
    let unsub: (() => void) | undefined;
    if (!still) {
      unsub = scrollYProgress.on('change', render);
      cv.addEventListener('pointermove', onMove);
      cv.addEventListener('pointerleave', onLeave);
    }
    return () => {
      unsub?.();
      ro.disconnect();
      cv.removeEventListener('pointermove', onMove);
      cv.removeEventListener('pointerleave', onLeave);
    };
  }, [bytes, scrollYProgress]);

  return (
    <div ref={wrapRef} style={{ position: 'relative', width: '100%', aspectRatio: '1 / 1', maxWidth: 520 }}>
      <canvas ref={ref} aria-label={label} role="img" style={{ display: 'block' }} />
      <div aria-live="polite" style={{ position: 'absolute', left: 0, bottom: -28, minHeight: 20 }}>
        {probe ? (
          <span className="ag-mono">
            byte #{probe.i} · 0x{probe.hex}
          </span>
        ) : (
          <span className="ag-mono" style={{ color: 'var(--ag-slate)' }}>
            Hover a cell to inspect its byte.
          </span>
        )}
      </div>
    </div>
  );
}
