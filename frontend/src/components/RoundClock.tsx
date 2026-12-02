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
      ? `Round ${round.round} is ${round.status === 'Open' ? 'closing' : round.status.toLowerCase()}. Each round opens by itself at about block ${next.toLocaleString()}`
      : `Round ${round.round} is ${round.status.toLowerCase()}. Anyone can open the next round from block ${next.toLocaleString()}`;
    left = Math.max(0, next - h);
    span = Math.max(1, next - round.openBlock);
  }
  const sec = Math.max(0, Math.ceil(secs(h + left)));
  const pct = Math.max(0, Math.min(100, 100 - (left / span) * 100));
  const plural = (n: number) => `${n} second${n === 1 ? '' : 's'}`;
  const cool = cadence?.autoDrive ? cadence.driveIdleMin : null;
  const big =
    kind === 'commit'
      ? left > 0
        ? `${plural(sec)} left to commit`
        : 'The commit window is closing'
      : kind === 'reveal'
        ? `Commit window closed. Reveal window: ${plural(sec)} left`
        : left > 0
          ? `Next round in about ${mmss(sec)}`
          : 'The next round opens any moment now';
  const tier = kind === 'commit' ? (sec <= 10 ? 'last' : sec <= 30 ? 'late' : 'ok') : 'ok';
  const advice =
    kind === 'commit'
      ? tier === 'last'
        ? `Almost closed. If you miss it, ${cool != null ? `each following round opens by itself in about ${cool} minutes` : 'anyone can open the next round'}; this page will light the button again.`
        : tier === 'late'
          ? 'Sign now: a commit takes about ten seconds from tap to chain.'
          : 'Contribute now: sign one commit and this round carries your term.'
      : null;
  return (
    <div className={`ag-clock ag-clock--${kind} ag-clock--${tier}`} data-testid="round-clock" role="timer" aria-live="off">
      <p className="ag-clock__big" data-testid="round-clock-big">{big}</p>
      <div className="ag-clock__row">
        <span>{label}</span>
        <strong className="ag-mono" data-testid="round-clock-left">
          {left > 0 ? `${mmss(sec)} · ${left.toLocaleString()} blocks` : 'any moment now'}
        </strong>
      </div>
      <div className="ag-meter" aria-hidden>
        <div className="ag-meter__bar" style={{ width: `${pct}%` }} />
      </div>
      {advice && <p className="ag-clock__hint" data-testid="round-clock-advice">{advice}</p>}
      {kind === 'wait' && <p className="ag-clock__hint">Keep this page open: it picks up the new round and lights the join button when the commit window opens.</p>}
    </div>
  );
}
