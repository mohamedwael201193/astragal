import { useQuery } from '@tanstack/react-query';
import { LIVE_REGISTRY, LIVE_VIEWS } from './labels';
import { readLiveChain, type LiveChainState } from './rpc';

/**
 * useLiveChain — the site's live chain state (J1-07). One react-query
 * entry, keyed ['live-chain'], so every component that needs it shares a
 * single fetch: lastRound, every round's status/value/strength, the
 * occupied seat count, and each occupied seat's keeper. Refreshed in the
 * background every 60 s; a failure keeps the previous (or RECORDED)
 * data — components render the recorded snapshot immediately and flip
 * their tag to LIVE when this resolves. Never a spinner, never a blank
 * wait on navigation (instant-navigation rule).
 */
export function useLiveChain() {
  const q = useQuery<LiveChainState>({
    queryKey: ['live-chain'],
    queryFn: () => readLiveChain(LIVE_VIEWS, LIVE_REGISTRY),
    staleTime: 60_000,
    refetchInterval: 60_000,
    // retry: false on purpose. A failed read logs a "Failed to load
    // resource" line per attempt in the browser console — retrying would
    // double that noise on every load in an environment where the RPC is
    // unreachable (this VM's browser tunnel fails the RPC while node
    // reaches it fine). The 60 s background refetch recovers from a
    // transient failure; the recorded fallback renders meanwhile.
    retry: false,
  });
  return { data: q.data ?? null, isLive: !!q.data, error: q.error ?? null };
}
