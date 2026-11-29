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
 *
 * No timer theater (C-9): the first version walked "Key registered and
 * possession proven" on setTimeouts with NO real calls — fake participation
 * is a hard fail. The state machine, the button, and the finalized link are
 * all deleted. This card shows only the honest state until the real calls
 * land in Phase 5 (contribute.ts against /api/sponsor + /api/commit/guest).
 * Until the backend + sponsor reserve exist, no round can be opened from
 * this page — so there is NO "Open a round" button here, only the plain
 * reason. A button that calls an empty handler is a dead control.
 *
 * J1-07: the no-round line is derived from rounds.json (latest finalized),
 * never hard-coded — it went stale twice in one day.
 */
import { recordedRounds } from '../lib/labels';

export function JudgeContribute({ openRound }: { openRound: number | null }) {
  const latestFin = [...recordedRounds.rounds].reverse().find((r) => r.statusName === 'Finalized')?.round ?? '—';
  return (
    <div className="ag-card" style={{ borderColor: 'var(--ag-ochre)', borderWidth: 2 }}>
      <h2 style={{ marginTop: 0 }}>Contribute as a judge</h2>
      {openRound === null ? (
        <p data-testid="judge-no-round" style={{ color: 'var(--ag-slate)' }}>
          No round is open right now. Rounds open when the operator opens them from the CLI — the latest finalized
          round is {latestFin}, and the next round opens the same way. Nothing to open from this page yet.
        </p>
      ) : (
        <p data-testid="judge-no-round" style={{ color: 'var(--ag-slate)' }}>
          Round {openRound} is open, but the judge contribution flow is not wired yet — the real calls land in Phase
          5. No walk-through is shown here: a contribution that does not happen is not performed.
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
