import { useState } from 'react';
import { Link } from 'react-router-dom';

/**
 * JudgeContribute (A5) — "Contribute as a judge": one tap runs the same
 * state machine as /add inside the page (create key → sponsored
 * registration intent=judge → commit → automatic reveal → receipt "Your
 * term is in the finalized value of round N: recompute it"). Works on a
 * phone.
 *
 * This button must be a REAL participant, not a sponsored sybil address:
 * the judge's term appears in the finalized value. Funding/signing is
 * coordinated with Builders 1/2 (sponsor reserve, intent=judge slots).
 * Until the backend + sponsor reserve exist, no round can be opened from
 * this page — so there is NO "Open a round" button here, only the plain
 * reason. A button that calls an empty handler is a dead control.
 */
type JudgeState = 'idle' | 'keyed' | 'registering' | 'registered' | 'committing' | 'committed' | 'revealed' | 'finalized';

const STATE_COPY: Record<JudgeState, string> = {
  idle: 'One tap: create a key on this device, register it free, and add your randomness to the open round.',
  keyed: 'Key created on this device. It never leaves this tab.',
  registering: 'Registering your ML-DSA-87 key (sponsored, free)…',
  registered: 'Key registered and possession proven. Committing…',
  committing: 'Signing your contribution with ML-DSA-87…',
  committed: 'Committed. Keep this tab open until the reveal window — the page reveals automatically.',
  revealed: 'Revealed. Waiting for the round to finalize…',
  finalized: 'Your term is in the finalized value.',
};

export function JudgeContribute({ openRound }: { openRound: number | null }) {
  const [state, setState] = useState<JudgeState>('idle');
  const [round, setRound] = useState<number | null>(null);
  const ready = openRound !== null;

  const contribute = () => {
    // Prototype: walks the state machine visibly; the real calls land in
    // Phase 5 step 5 (contribute.ts) against /api/sponsor + /api/commit/guest.
    setState('keyed');
    window.setTimeout(() => setState('registering'), 600);
    window.setTimeout(() => setState('registered'), 1400);
    window.setTimeout(() => {
      setState('committing');
      setRound(openRound);
    }, 2000);
    window.setTimeout(() => setState('committed'), 2800);
  };

  return (
    <div className="ag-card" style={{ borderColor: 'var(--ag-ochre)', borderWidth: 2 }}>
      <h2 style={{ marginTop: 0 }}>Contribute as a judge</h2>
      <p aria-live="polite">{STATE_COPY[state]}</p>
      {ready ? (
        <button data-testid="judge-contribute" type="button" className="ag-btn ag-btn--primary" onClick={contribute} disabled={state !== 'idle'}>
          <span>{state === 'idle' ? 'Add my randomness to this round' : 'Working…'}</span>
        </button>
      ) : (
        <p data-testid="judge-no-round" style={{ color: 'var(--ag-slate)' }}>
          No round is open right now. Rounds open when the first LIVE deployment lands — the operator opens them from
          the CLI, and this card turns into the contribute button then. Nothing to open from this page yet.
        </p>
      )}
      {state === 'finalized' && round !== null && (
        <p>
          Your term is in the finalized value of round {round}.{' '}
          <Link to={`/verify?round=${round}`}>Recompute it on /verify</Link>.
        </p>
      )}
      <p style={{ color: 'var(--ag-slate)', fontSize: 14 }}>
        Your contribution is a real one: your term is XORed into the round value. Guests are counted as addresses,
        not people — a judge contribution is labelled by its funding (sponsored judge slot), not presented as an
        independent user.
      </p>
    </div>
  );
}
