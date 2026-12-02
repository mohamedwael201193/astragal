import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import seats from '../src/data/seats.json';

// The Judges page states the seat count in prose. This ties that prose to
// seats.json so the sentence cannot drift from the recorded seat table.
describe('seat prose matches seats.json', () => {
  const team = seats.seats.filter((s) => s.keeper && s.class === 'TEAM').length;
  const occupied = seats.seats.filter((s) => s.keeper).length;
  const judges = readFileSync(new URL('../src/pages/Judges.tsx', import.meta.url), 'utf8');

  it('counts agree inside seats.json', () => {
    expect(seats.counts.teamSeats).toBe(team);
    expect(seats.counts.occupiedSeats).toBe(occupied);
  });
  it('Judges.tsx names the same number of TEAM seats', () => {
    const words = ['zero', 'one', 'two', 'three', 'four', 'five'];
    expect(judges).toContain(`Every keeper seat (${occupied} of 5 occupied)`);
    expect(judges).toContain(`Launch: ${team} TEAM seats`);
    expect(judges).toContain(`All ${words[team]} launch seats`);
  });
});
