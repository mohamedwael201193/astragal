import { describe, expect, it } from 'vitest';
import { latestRecordedFinalizedId } from '../src/lib/featured';
import { recordedRounds as rounds } from '../src/lib/labels';

describe('featured round when rounds.json is older than the live chain', () => {
  const recorded = rounds.rounds;
  const maxRecorded = Math.max(...recorded.map((r) => r.round));
  it('never returns a round that has no recorded entry', () => {
    const live = [
      ...recorded.map((r) => ({ id: r.round, statusName: r.statusName })),
      { id: maxRecorded + 8, statusName: 'Finalized' },
      { id: maxRecorded + 9, statusName: 'Finalized' },
    ];
    const id = latestRecordedFinalizedId(live, recorded);
    expect(id).toBeDefined();
    expect(recorded.some((r) => r.round === id)).toBe(true);
  });
  it('uses the newest recorded finalized round when live has only newer ones', () => {
    const live = [{ id: maxRecorded + 3, statusName: 'Finalized' }];
    const id = latestRecordedFinalizedId(live, recorded);
    expect(recorded.find((r) => r.round === id)?.statusName).toBe('Finalized');
  });
  it('falls back to recorded when the live read is empty', () => {
    expect(latestRecordedFinalizedId([], recorded)).toBeDefined();
  });
});
