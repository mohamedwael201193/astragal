import { motion, useReducedMotion } from 'framer-motion';
import type { Face } from '../lib/throw';

/**
 * One knucklebone (astragalus) as inline SVG — redrawn 2026-11-29 (parent
 * harsh review #1): the first path was a figure-8 (two stacked circles
 * with a deep waist) whose pips read as the digit "8", and the face number
 * sat at y=97 — half-clipped at the bottom of the bone in the amber band.
 * The new path is ONE elongated body (66 wide, 84 tall) with a shallow
 * 4px waist, rounded ends and a central ridge: a knucklebone, not two
 * circles. The face value is carved as pips ONLY (1 = centre, 3 = diagonal,
 * 4 = corners, 6 = two columns of three). The face numeral used to sit
 * under the pips at 8px — effectively invisible at a glance in the
 * 44px ledger cells, and a duplicate encoding: the pips already are
 * the value, and every bone's aria-label announces its face. Removed
 * 2026-11-29 (item-9): delete the useless duplicate instead of
 * enlarging it into a second value display.
 *
 * Every bone on the site is interactive: hover/focus inspects the byte
 * and the bone tumbles in on mount. (The hero throw strip used to render
 * the same bones as a static display — the strip is gone with the Fate
 * Field hero, so the prop is gone too: no dead code.)
 */
export function Bone({
  face,
  index,
  onHover,
  onLeave,
  landed,
}: {
  face: Face;
  index: number;
  onHover?: (index: number) => void;
  onLeave?: () => void;
  landed: boolean;
}) {
  const still = useReducedMotion();
  const pips: Record<Face, Array<[number, number]>> = {
    1: [[50, 50]],
    3: [[36, 30], [50, 50], [64, 70]],
    4: [[38, 30], [62, 30], [38, 70], [62, 70]],
    6: [[38, 28], [62, 28], [38, 50], [62, 50], [38, 72], [62, 72]],
  };
  return (
    <motion.svg
      viewBox="0 0 100 100"
      className="ag-bone"
      role="img"
      aria-label={`Knucklebone ${index + 1}, face ${face}`}
      tabIndex={0}
      onPointerEnter={() => onHover?.(index)}
      onPointerLeave={() => onLeave?.()}
      onFocus={() => onHover?.(index)}
      onBlur={() => onLeave?.()}
      initial={!still ? { rotate: -140 + index * 55, y: -26, opacity: 0 } : false}
      animate={
        landed
          ? { rotate: [-8 + index * 5, 4 - index * 3, 0], y: 0, opacity: 1 }
          : { rotate: -140 + index * 55, y: -26, opacity: 0.85 }
      }
      transition={
        landed
          ? { type: 'spring', stiffness: 170, damping: 13, delay: index * 0.12 }
          : { duration: 0.4 }
      }
      style={{ width: '100%', height: 'auto', maxWidth: 132 }}
    >
      {/* bone body: one elongated astragalus — shallow waist, rounded ends */}
      <path
        d="M50 8 C66 8 80 16 82 32 C83 42 80 47 78 50 C80 53 83 58 82 68 C80 84 66 92 50 92 C34 92 20 84 18 68 C17 58 20 53 22 50 C20 47 17 42 18 32 C20 16 34 8 50 8 Z"
        fill="var(--ag-card)"
        stroke="var(--ag-ochre)"
        strokeWidth="2.5"
      />
      {/* carved ridge lines */}
      <path d="M34 34 Q50 28 66 34" fill="none" stroke="var(--ag-ochre)" strokeWidth="1.4" opacity="0.55" />
      <path d="M34 66 Q50 72 66 66" fill="none" stroke="var(--ag-ochre)" strokeWidth="1.4" opacity="0.55" />
      {pips[face].map(([cx, cy], i) => (
        <circle key={i} cx={cx} cy={cy} r={face === 1 ? 7 : 5} fill="var(--ag-ink)" />
      ))}
    </motion.svg>
  );
}
