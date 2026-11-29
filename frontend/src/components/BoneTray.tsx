import { useState } from 'react';
import { motion } from 'framer-motion';
import { Bone } from './Bone';
import type { Throw } from '../lib/throw';

/**
 * BoneTray — four bones tumbling while the round is open, landing on the
 * faces derived from the round value when it finalizes. Hovering a bone
 * reports which value byte set its face (see throw.ts: byte i -> face i).
 * Reduced motion: bones render settled, no tumble.
 */
export function BoneTray({
  currentThrow,
  phase,
  byteNote,
  caption,
}: {
  currentThrow: Throw;
  phase: 'open' | 'finalized' | 'empty';
  byteNote?: (index: number) => string;
  /** Overrides the default line under the tray (use to keep RECORDED vs LIVE honest). */
  caption?: string;
}) {
  const [hovered, setHovered] = useState<number | null>(null);
  const landed = phase === 'finalized';
  return (
    <div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 12, maxWidth: 560 }}>
        {currentThrow.faces.map((face, i) => (
          <Bone
            key={i}
            face={face}
            index={i}
            landed={landed}
            onHover={setHovered}
            onLeave={() => setHovered(null)}
          />
        ))}
      </div>
      <div aria-live="polite" style={{ minHeight: 28, marginTop: 8 }}>
        {hovered !== null && byteNote ? (
          <span className="ag-mono">{byteNote(hovered)}</span>
        ) : phase === 'open' ? (
          <span style={{ color: 'var(--ag-slate)' }}>Bones tumbling — the round is still open.</span>
        ) : phase === 'finalized' ? (
          <span>
            Throw: <strong>{currentThrow.faces.join(' · ')}</strong>
            {/* Item-10: the definition "all four faces differ" was stated
                here AND in the closing band's consecutive line. The band
                keeps the one definition; the tray names the throw. */}
            {currentThrow.venus ? ' — Venus.' : ' — not Venus.'}
          </span>
        ) : (
          <span style={{ color: 'var(--ag-slate)' }}>No round is in its commit window right now. Rounds open when the operator opens them from the CLI — about 5–6 minutes to finish.</span>
        )}
      </div>
      {phase === 'finalized' && (
        <motion.p initial={{ opacity: 0 }} animate={{ opacity: 1 }} style={{ color: 'var(--ag-slate)' }}>
          {caption ?? 'Each face comes from one byte of the finalized 32-byte value. Hover a bone to see its byte.'}
        </motion.p>
      )}
    </div>
  );
}
