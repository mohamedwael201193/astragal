import { motion, useReducedMotion } from 'framer-motion';
import type { Face } from '../lib/throw';

/**
 * One knucklebone (astragalus) as inline SVG. The bone is an elongated,
 * slightly waisted shape; the face value is carved as pips:
 * 1 = single centre pip, 3 = diagonal three, 4 = four corners, 6 = two
 * columns of three. No stock art, no emoji — the motif is drawn from the
 * plan §5.1 description.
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
    3: [[30, 28], [50, 50], [70, 72]],
    4: [[32, 30], [68, 30], [32, 70], [68, 70]],
    6: [[32, 26], [68, 26], [32, 50], [68, 50], [32, 74], [68, 74]],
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
      initial={still ? false : { rotate: -140 + index * 55, y: -26, opacity: 0 }}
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
      {/* bone body: waisted astragalus silhouette */}
      <path
        d="M50 6 C66 6 78 16 80 30 C82 44 74 50 74 50 C74 50 82 56 80 70 C78 84 66 94 50 94 C34 94 22 84 20 70 C18 56 26 50 26 50 C26 50 18 44 20 30 C22 16 34 6 50 6 Z"
        fill="var(--ag-card)"
        stroke="var(--ag-ochre)"
        strokeWidth="2.5"
      />
      {/* carved ridge lines */}
      <path d="M30 34 Q50 26 70 34" fill="none" stroke="var(--ag-ochre)" strokeWidth="1.4" opacity="0.55" />
      <path d="M30 66 Q50 74 70 66" fill="none" stroke="var(--ag-ochre)" strokeWidth="1.4" opacity="0.55" />
      {pips[face].map(([cx, cy], i) => (
        <circle key={i} cx={cx} cy={cy} r={face === 1 ? 7 : 5} fill="var(--ag-ink)" />
      ))}
      <text x="50" y="97" textAnchor="middle" fontSize="9" fill="var(--ag-slate)" fontFamily="JetBrains Mono, monospace">
        {face}
      </text>
    </motion.svg>
  );
}
