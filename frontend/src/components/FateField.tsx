import { useEffect, useRef, useState } from 'react';

/**
 * FateField — the hero artefact, full-bleed. The beacon's real bytes drawn
 * as a world (design bar, 2026-11-29, six references: data-as-landscape,
 * code-as-sacred-figure, ripple circles, one image IS the argument):
 *
 * - the sky: concentric beacon rings radiating from one throw (refs 2 + 6),
 *   thin ochre strokes fading with distance, one verdigris "verified" ring;
 * - the figure: the redrawn knucklebone (same path as Bone.tsx), monumental
 *   behind the type (ref 2's angel), faint outline, no pips — the faces
 *   live in the ledger + tray below;
 * - the landscape: the 96 real bytes from the three recorded RandProbe snap
 *   txs as a mountain range (ref 1's data-as-landscape). Each byte is one
 *   triangular peak; its height is the byte value. The peaks ARE the bytes.
 *
 * Hover a peak to read its byte (the ByteField hover-inspect, at
 * full-bleed scale — the anchor the reviewer passed in H-1, not a new one).
 * Draw-on-demand only: one draw on mount/resize/probe, no perpetual loop,
 * no scroll handler (C-6 — the old ByteField scroll-scatter cost all 63
 * long frames). Reduced motion needs nothing: nothing animates; hover is
 * a pointer interaction, not motion. Keyboard users get the same bytes in
 * the ThrowLedger below (focusable bones, same readout).
 */
export function FateField({
  bytes,
  txs,
}: {
  bytes: Uint8Array;
  txs: { tx: string; block: number }[];
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const [probe, setProbe] = useState<{ i: number; hex: string; tx: number; block: number } | null>(null);
  const probeRef = useRef<{ i: number; hex: string; tx: number; block: number } | null>(null);
  const coarse = typeof matchMedia !== 'undefined' && matchMedia('(pointer: coarse)').matches;

  useEffect(() => {
    const cv = ref.current;
    const wrap = wrapRef.current;
    if (!cv || !wrap) return;
    const ctx = cv.getContext('2d')!;
    const touch = matchMedia('(pointer: coarse)').matches;
    // C-6: a phone never needs a retina canvas for a faint sky — DPR 1
    // quarters the pixels the one draw paints (was 1.5 on touch).
    const dpr = Math.min(window.devicePixelRatio || 1, touch ? 1 : 2);
    let W = 0;
    let H = 0;

    // Knucklebone silhouette (same path as Bone.tsx / the old ByteField:
    // one elongated body with a shallow waist, redrawn 2026-11-29 — the
    // first path was a figure-8).
    const bonePath = new Path2D(
      'M50 8 C66 8 80 16 82 32 C83 42 80 47 78 50 C80 53 83 58 82 68 C80 84 66 92 50 92 C34 92 20 84 18 68 C17 58 20 53 22 50 C20 47 17 42 18 32 C20 16 34 8 50 8 Z',
    );

    function draw() {
      if (!W || !H) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, W, H);
      const cx = W / 2;
      const cy = H * 0.38;

      // Beacon rings: one throw radiating fate outward. Faint on purpose —
      // the rings are the sky, not the subject; the type sits over them.
      // C-6: fewer, wider-spaced rings on a narrow screen — the sky
      // reads the same with ~10 rings instead of ~14.
      const maxR = Math.hypot(W, H) * 0.75;
      const ringStep = W < 600 ? 64 : 46;
      let ring = 0;
      for (let r = 56; r <= maxR; r += ringStep, ring++) {
        const alpha = Math.max(0.04, 0.3 * (1 - r / maxR));
        ctx.strokeStyle = ring === 2 ? 'rgba(92,194,171,0.45)' : `rgba(224,160,74,${alpha})`;
        ctx.lineWidth = ring === 2 ? 2 : 1;
        ctx.beginPath();
        ctx.arc(cx, cy, r, 0, Math.PI * 2);
        ctx.stroke();
      }

      // Monumental bone behind the type: half the hero tall, centred on
      // the rings. Outline only + a faint card fill — bright enough to
      // read as a knucklebone, faint enough never to fight the headline.
      const Hb = H * 0.52;
      const s = Hb / 84;
      ctx.save();
      ctx.translate(cx - 50 * s, cy - 50 * s);
      ctx.scale(s, s);
      ctx.fillStyle = 'rgba(34,28,21,0.5)';
      ctx.fill(bonePath);
      ctx.strokeStyle = 'rgba(224,160,74,0.65)';
      ctx.lineWidth = 2 / s;
      ctx.stroke(bonePath);
      ctx.restore();

      // Byte mountains: 96 triangular peaks, one per byte, base at the
      // hero's bottom edge. Height is the byte value; colour follows the
      // ByteField rule (ochre, verdigris above 200). The hovered peak
      // draws solid bright.
      const bw = W / bytes.length;
      for (let i = 0; i < bytes.length; i++) {
        const v = bytes[i];
        const h = 20 + (v / 255) * (H * 0.26);
        const x0 = i * bw;
        const x1 = (i + 1) * bw;
        const xm = (x0 + x1) / 2;
        const hot = probeRef.current?.i === i;
        const alpha = hot ? 1 : 0.25 + (v / 255) * 0.65;
        ctx.fillStyle = hot
          ? v > 200
            ? '#5cc2ab'
            : '#e0a04a'
          : v > 200
            ? `rgba(92,194,171,${alpha})`
            : `rgba(224,160,74,${alpha})`;
        ctx.beginPath();
        // Each peak overlaps its neighbours by half a band at the base,
        // so the range reads as one continuous ridge — separate triangles
        // with V-gaps at the base read as needles, not mountains.
        ctx.moveTo(x0 - bw / 2, H);
        ctx.lineTo(xm, H - h);
        ctx.lineTo(x1 + bw / 2, H);
        ctx.closePath();
        ctx.fill();
      }
    }

    const resize = () => {
      const r = wrap.getBoundingClientRect();
      W = r.width;
      H = r.height;
      if (!W || !H) return;
      cv.width = W * dpr;
      cv.height = H * dpr;
      cv.style.width = `${W}px`;
      cv.style.height = `${H}px`;
      draw();
    };

    const onMove = (e: PointerEvent) => {
      const r = cv.getBoundingClientRect();
      const mx = e.clientX - r.left;
      const bw = W / bytes.length;
      const i = Math.max(0, Math.min(bytes.length - 1, Math.floor(mx / bw)));
      const txIdx = Math.floor(i / 32);
      const next = {
        i,
        hex: bytes[i].toString(16).padStart(2, '0'),
        tx: txIdx + 1,
        block: txs[txIdx]?.block ?? 0,
      };
      probeRef.current = next;
      setProbe(next);
      draw();
    };
    const onLeave = () => {
      probeRef.current = null;
      setProbe(null);
      draw();
    };

    const ro = new ResizeObserver(resize);
    ro.observe(wrap);
    resize();
    // C-6: touch has no hover — the pointermove redraw (a full canvas
    // repaint per move) buys nothing on a phone. The same bytes live in
    // the ThrowLedger below, focusable, with the same readout. Desktop
    // keeps hover-inspect.
    if (!touch) {
      cv.addEventListener('pointermove', onMove);
      cv.addEventListener('pointerleave', onLeave);
    }
    return () => {
      ro.disconnect();
      cv.removeEventListener('pointermove', onMove);
      cv.removeEventListener('pointerleave', onLeave);
    };
  }, [bytes, txs]);

  return (
    <div ref={wrapRef} className="ag-fatefield" aria-hidden={false}>
      <canvas
        ref={ref}
        role="img"
        aria-label="96 bytes from three recorded RandProbe snapshot transactions, drawn as a mountain landscape under a knucklebone in beacon rings."
      />
      {/* Readout (H-3: the mosaic provenance lives here, in the hero's
          ledger line — not in a caption under the visual). aria-live so
          the hover inspection is announced; the chip sits over the
          mountains like terminal microcopy at the frame's edge. */}
      <p className="ag-fatefield__readout ag-mono" aria-live="polite">
        {probe ? (
          <>
            byte #{probe.i} · 0x{probe.hex} · tx {probe.tx} · block {probe.block.toLocaleString()}
          </>
        ) : coarse ? (
          <>96 bytes from three mined transactions.</>
        ) : (
          <>96 bytes from three mined transactions — hover a peak to read its byte.</>
        )}
      </p>
    </div>
  );
}
