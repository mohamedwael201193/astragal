import { useEffect, useState } from 'react';
import type { RoundSnapshot } from '../lib/guest';
import { useCadence } from '../lib/head';

const BLOCK_S = 1.5;

function mmss(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/**
 * The round's clock in blocks and seconds: the commit window, then the
 * reveal window, then when the next round opens. Blocks come from the chain
 * head; seconds are blocks x 1.5 s and tick down between head reads.
 */
export function RoundClock({ round, head }: { round: RoundSnapshot | null; head: number | null }) {
  const cadence = useCadence();
  const [, tick] = useState(0);
  const [at, setAt] = useState(() => ({ head, t: Date.now() }));
  useEffect(() => setAt({ head, t: Date.now() }), [head]);
  useEffect(() => {
    const id = setInterval(() => {
      if (!document.hidden) tick((n) => n + 1);
    }, 1000);
    return () => clearInterval(id);
  }, []);
  if (!round || at.head == null) return null;
  const elapsed = (Date.now() - at.t) / 1000;
  const h = at.head;
  const secs = (block: number) => (block - h) * BLOCK_S - elapsed;

  let label: string;
  let left: number;
  let span: number;
  let kind: 'commit' | 'reveal' | 'wait';
  if (round.status === 'Open' && h < round.commitEnd) {
    kind = 'commit';
    label = `Round ${round.round}: commit window open`;
    left = round.commitEnd - h;
    span = round.commitEnd - round.openBlock;
  } else if (round.status === 'Open' && h < round.ackEnd) {
    kind = 'reveal';
    label = `Round ${round.round}: reveal window, guests who committed reveal now`;
    left = round.ackEnd - h;
    span = round.ackEnd - round.commitEnd;
  } else {
    kind = 'wait';
    const idle = cadence?.autoDrive ? Math.round((cadence.driveIdleMin * 60) / BLOCK_S) : null;
    const cool = Math.round(((cadence?.openCooldownMin ?? 30) * 60) / BLOCK_S);
    const next = Math.max(round.openBlock + (idle ?? cool), round.status === 'Open' ? round.reconEnd || round.revealEnd : 0);
    label = idle != null
      ? `Round ${round.round} is ${round.status === 'Open' ? 'closing' : round.status.toLowerCase()}. The next round opens by itself at about block ${next.toLocaleString()}`
      : `Round ${round.round} is ${round.status.toLowerCase()}. Anyone can open the next round from block ${next.toLocaleString()}`;
    left = Math.max(0, next - h);
    span = Math.max(1, next - round.openBlock);
  }
  const sec = Math.max(0, kind === 'wait' ? secs(h + left) : secs(h + left));
  const pct = Math.max(0, Math.min(100, 100 - (left / span) * 100));
  return (
    <div className={`ag-clock ag-clock--${kind}`} data-testid="round-clock" role="timer" aria-live="off">
      <div className="ag-clock__row">
        <span>{label}</span>
        <strong className="ag-mono" data-testid="round-clock-left">
          {left > 0 ? `${mmss(sec)} · ${left.toLocaleString()} blocks` : 'any moment now'}
        </strong>
      </div>
      <div className="ag-meter" aria-hidden>
        <div className="ag-meter__bar" style={{ width: `${pct}%` }} />
      </div>
      {kind === 'wait' && <p className="ag-clock__hint">Keep this page open: it picks up the new round and lights the join button when the commit window opens.</p>}
    </div>
  );
}
