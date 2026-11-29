/**
 * The round a page features as "latest finalized". The live chain read can
 * list a finalized round that rounds.json does not hold yet (the snapshot is
 * refreshed at build time). A page that looked the live id up in rounds.json
 * with a non-null assertion crashed and rendered blank. Only a round with a
 * recorded entry can be featured; newer live rounds wait until recorded.
 */
export interface RoundRef {
  id: number;
  statusName: string;
}

export function latestRecordedFinalizedId(
  live: readonly RoundRef[],
  recorded: readonly { round: number; statusName: string }[],
): number | undefined {
  const recordedIds = new Set(recorded.map((r) => r.round));
  const fromLive = [...live].reverse().find((r) => r.statusName === 'Finalized' && recordedIds.has(r.id));
  return (
    fromLive?.id ??
    [...recorded].reverse().find((r) => r.statusName === 'Finalized')?.round
  );
}
