import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import seats from '../src/data/seats.json';
import { statusLabel } from '../src/components/SeatTable';

// The Judges page states the seat count in prose. This ties that prose to
// seats.json so the sentence cannot drift from the recorded seat table.
describe('seat prose matches seats.json', () => {
  const team = seats.seats.filter((s) => s.keeper && s.class === 'TEAM').length;
  const occupied = seats.seats.filter((s) => s.keeper).length;
  const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), 'utf8');
  const judges = read('../src/pages/Judges.tsx');
  const table = read('../src/components/SeatTable.tsx');
  const roll = read('../src/pages/Roll.tsx');
  const lab = read('../src/pages/Lab.tsx');
  const ab = read('../src/components/AbPanel.tsx');
  const compare = read('../src/pages/Compare.tsx');
  const qorex = read('../src/components/QorexPath.tsx');
  const guestFlow = read('../src/components/GuestFlow.tsx');

  it('counts agree inside seats.json', () => {
    expect(seats.counts.teamSeats).toBe(team);
    expect(seats.counts.occupiedSeats).toBe(occupied);
  });
  it('Judges.tsx names the same number of operator-run seats', () => {
    const words = ['zero', 'one', 'two', 'three', 'four', 'five'];
    expect(judges).toContain(`Every keeper seat (${occupied} of 5 occupied)`);
    expect(judges).toContain(`${team} of 5 keeper seats are operator-run`);
    expect(judges).toContain(`All ${words[team]} launch seats`);
  });
  it('the public UI never prints TEAM-HEAVY or team-run', () => {
    for (const [name, src] of [['Judges', judges], ['Roll', roll], ['Lab', lab], ['AbPanel', ab], ['Compare', compare]]) {
      expect(src, `${name} must not say TEAM-HEAVY`).not.toMatch(/TEAM-HEAVY/);
      expect(src, `${name} must not say team-run`).not.toMatch(/team-run/i);
    }
    for (const [name, src] of [['Judges', judges], ['Roll', roll], ['Lab', lab], ['AbPanel', ab], ['Compare', compare], ['QorexPath', qorex], ['GuestFlow', guestFlow]]) {
      expect(src, `${name} must not say demo shows`).not.toMatch(/demo shows|fast demos/i);
      expect(src, `${name} must not say A new round`).not.toMatch(/A new round/);
      expect(src, `${name} typo`).not.toMatch(/incoporat/i);
    }
    expect(roll).not.toMatch(/all TEAM'|TEAM entrants/);
    expect(lab).not.toMatch(/TEAM keepers|TEAM driver/);
    expect(table).toContain('statusLabel(status)');
    expect(statusLabel('TEAM-HEAVY')).toBe('Operator-run on testnet · open to bond');
    expect(statusLabel('PARTIAL')).toBe('Mixed operators · open to bond');
    expect(statusLabel('INDEPENDENT')).toBe('Independent operators');
  });
});
