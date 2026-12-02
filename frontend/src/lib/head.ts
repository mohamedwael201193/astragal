import { useEffect, useRef } from 'react';
import { useQuery } from '@tanstack/react-query';
import { rpcCall } from './rpc';
import { readLatestRound, type RoundSnapshot } from './guest';
import { API_URL } from './labels';

/**
 * Shared, block-based live reads. One eth_blockNumber every 6 s (about four
 * Diana blocks) and one /api/rounds?limit=1 every 10 s, shared by every
 * component through react-query, and paused while the tab is hidden
 * (react-query's refetchInterval does not run in the background). Pages
 * count "blocks left" from the live head, not from the API's cached
 * asOfBlock, so the counter keeps moving.
 */
export function useHeadBlock(): number | null {
  const q = useQuery<number>({
    queryKey: ['head-block'],
    queryFn: async () => Number(BigInt(await rpcCall('eth_blockNumber', []))),
    refetchInterval: 6_000,
    staleTime: 5_000,
    retry: false,
  });
  return q.data ?? null;
}

export function useLatestRound(): { round: RoundSnapshot | null; error: string | null; refresh: () => void } {
  const q = useQuery<RoundSnapshot | null>({
    queryKey: ['latest-round'],
    queryFn: readLatestRound,
    refetchInterval: 10_000,
    staleTime: 8_000,
    retry: false,
  });
  return {
    round: q.data ?? null,
    error: q.error ? (q.error instanceof Error ? q.error.message : String(q.error)) : null,
    refresh: () => void q.refetch(),
  };
}

/** The best known head: the live block number, never behind the API snapshot. */
export function headOf(round: RoundSnapshot | null, head: number | null): number | null {
  if (head == null) return round ? round.asOfBlock : null;
  return round ? Math.max(head, round.asOfBlock) : head;
}

export type Phase = 'commit' | 'ack' | 'reveal' | 'reconstruct' | 'closing' | 'finalized' | 'failed' | 'none';

/** The round's real phase from its status and block windows at `head`. */
export function phaseOf(round: RoundSnapshot, head: number): Phase {
  if (round.status === 'Finalized') return 'finalized';
  if (round.status === 'Failed') return 'failed';
  if (round.status !== 'Open') return 'none';
  if (head < round.commitEnd) return 'commit';
  if (head < round.ackEnd) return 'ack';
  if (head < round.revealEnd) return 'reveal';
  if (round.reconEnd && head < round.reconEnd) return 'reconstruct';
  return 'closing';
}

export const PHASE_LABEL: Record<Phase, string> = {
  commit: 'commit window open',
  ack: 'keepers acking',
  reveal: 'reveal window open',
  reconstruct: 'reconstruct window',
  closing: 'waiting to finalize',
  finalized: 'finalized',
  failed: 'failed',
  none: 'not open',
};

/** setInterval that skips ticks while the tab is hidden and runs once on return. */
export function useVisibleInterval(fn: () => void, ms: number) {
  const ref = useRef(fn);
  ref.current = fn;
  useEffect(() => {
    const run = () => {
      if (!document.hidden) ref.current();
    };
    run();
    const id = setInterval(run, ms);
    document.addEventListener('visibilitychange', run);
    return () => {
      clearInterval(id);
      document.removeEventListener('visibilitychange', run);
    };
  }, [ms]);
}

export interface Cadence { autoDrive: boolean; driveIdleMin: number; openCooldownMin: number; blockSeconds: number }

/** The API's published round cadence (null until /api/health answers or if it does not publish it). */
export function useCadence(): Cadence | null {
  const q = useQuery<Cadence | null>({
    queryKey: ['cadence'],
    queryFn: async () => {
      const res = await fetch(`${API_URL}/api/health`);
      if (!res.ok) return null;
      const j = (await res.json()) as { cadence?: Cadence };
      return j.cadence ?? null;
    },
    staleTime: 5 * 60_000,
    refetchInterval: 5 * 60_000,
    retry: false,
  });
  return q.data ?? null;
}
