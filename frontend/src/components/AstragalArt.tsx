import { useId, useState } from 'react';
import type { Face } from '../lib/throw';

/**
 * The astragal drawing: one knucklebone, hand-built as SVG paths, inside a
 * ring of 32 ticks. Each tick is one byte of the round value: its length is
 * the byte (0 to 255). `filled` ticks are lit (ochre); the rest are drawn
 * dim so the ring is always complete and legible. Hover or focus a tick to
 * read its byte. The bone's surface is a halftone (dot size follows a
 * light-to-shade gradient) with a pip face carved on it.
 *
 * Nothing starts hidden: the outline is drawn with a CSS animation that
 * ends visible, and prefers-reduced-motion turns it off, so a page that
 * never fires an animation still shows the whole drawing.
 */
const BONE =
  'M200 20 C262 18 318 52 326 108 C332 150 306 176 300 214 C296 244 322 262 326 306 C332 366 318 410 336 452 C346 490 318 536 262 540 C220 543 196 522 168 534 C128 548 70 530 66 478 C62 430 92 400 90 350 C88 306 62 286 66 232 C70 176 98 150 96 108 C94 54 140 22 200 20 Z';

const PIPS: Record<Face, Array<[number, number]>> = {
  1: [[200, 280]],
  3: [[160, 200], [200, 280], [240, 360]],
  4: [[155, 200], [245, 200], [155, 360], [245, 360]],
  6: [[155, 175], [245, 175], [155, 280], [245, 280], [155, 385], [245, 385]],
};

export function AstragalArt({
  bytes,
  filled,
  face,
  spin = false,
  testId,
  label,
  onProbe,
}: {
  bytes: Uint8Array;
  filled: number;
  face: Face;
  spin?: boolean;
  testId?: string;
  label: string;
  onProbe?: (i: number | null) => void;
}) {
  const uid = useId().replace(/:/g, '');
  const [hot, setHot] = useState<number | null>(null);
  const ticks = Array.from({ length: 32 }, (_, i) => {
    const a = (i / 32) * Math.PI * 2 - Math.PI / 2;
    const len = 10 + (bytes[i] / 255) * 44;
    const r0 = 258;
    return {
      i,
      x1: 320 + Math.cos(a) * r0,
      y1: 320 + Math.sin(a) * r0,
      x2: 320 + Math.cos(a) * (r0 + len),
      y2: 320 + Math.sin(a) * (r0 + len),
    };
  });
  return (
    <svg
      viewBox="0 0 640 640"
      className="ag-art"
      data-testid={testId}
      role="img"
      aria-label={label}
    >
      <defs>
        <pattern id={`dots-${uid}`} width="9" height="9" patternUnits="userSpaceOnUse" patternTransform="rotate(32)">
          <circle cx="4.5" cy="4.5" r="2.1" fill="#efe7d6" />
        </pattern>
        <linearGradient id={`shade-${uid}`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#fff" />
          <stop offset="0.55" stopColor="#555" />
          <stop offset="1" stopColor="#000" />
        </linearGradient>
        <mask id={`mask-${uid}`}>
          <rect x="0" y="0" width="400" height="560" fill={`url(#shade-${uid})`} />
        </mask>
        <clipPath id={`clip-${uid}`}>
          <path d={BONE} />
        </clipPath>
      </defs>

      {/* beacon rings: concentric, thin, fixed */}
      <circle cx="320" cy="320" r="236" fill="none" stroke="rgba(239,231,214,0.12)" />
      <circle cx="320" cy="320" r="248" fill="none" stroke="rgba(239,231,214,0.2)" strokeDasharray="2 6" />

      {/* the value ring: 32 bytes, one tick each */}
      <g className={spin ? 'ag-art__ring ag-art__ring--spin' : 'ag-art__ring'}>
        {ticks.map((t) => {
          const lit = t.i < filled;
          return (
            <line
              key={t.i}
              x1={t.x1}
              y1={t.y1}
              x2={t.x2}
              y2={t.y2}
              stroke={lit ? '#e0a04a' : 'rgba(239,231,214,0.28)'}
              strokeWidth={hot === t.i ? 6 : 3}
              strokeLinecap="round"
              style={{ transition: 'stroke 0.25s' }}
              tabIndex={0}
              role="img"
              aria-label={`byte ${t.i}: 0x${bytes[t.i].toString(16).padStart(2, '0')} (${bytes[t.i]})`}
              onPointerEnter={() => { setHot(t.i); onProbe?.(t.i); }}
              onPointerLeave={() => { setHot(null); onProbe?.(null); }}
              onFocus={() => { setHot(t.i); onProbe?.(t.i); }}
              onBlur={() => { setHot(null); onProbe?.(null); }}
            />
          );
        })}
      </g>

      {/* the bone */}
      <g transform="translate(160 96) scale(0.8)">
        <path d={BONE} fill="#221c15" />
        <g clipPath={`url(#clip-${uid})`}>
          <rect x="0" y="0" width="400" height="560" fill={`url(#dots-${uid})`} mask={`url(#mask-${uid})`} opacity="0.85" />
          {/* contour hatching */}
          {Array.from({ length: 14 }, (_, k) => (
            <path key={k} d={`M${40 + k * 26} 560 C${120 + k * 20} 380 ${60 + k * 30} 220 ${100 + k * 18} 0`} fill="none" stroke="rgba(224,160,74,0.18)" strokeWidth="1" />
          ))}
        </g>
        <path d={BONE} fill="none" stroke="#efe7d6" strokeWidth="3" pathLength={1} className="ag-art__outline" />
        {/* the carved face */}
        {PIPS[face].map(([x, y], k) => (
          <g key={k}>
            <circle cx={x} cy={y} r="19" fill="#0e0c09" />
            <circle cx={x} cy={y} r="19" fill="none" stroke="#e0a04a" strokeWidth="2" />
          </g>
        ))}
      </g>

    </svg>
  );
}
