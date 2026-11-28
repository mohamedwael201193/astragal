import { useEffect, useState } from 'react';
import snapshotJson from '../data/snapshot.json';

export type TagKind = 'LIVE' | 'RECORDED' | 'ILLUSTRATION' | 'SNAPSHOT';

export function Tag({ kind, title }: { kind: TagKind; title?: string }) {
  return (
    <span className={`ag-tag ag-tag--${kind.toLowerCase()}`} title={title}>
      {kind === 'LIVE' && <i className="ag-dot" aria-hidden />}
      {kind === 'SNAPSHOT' ? 'Recorded snapshot' : kind[0] + kind.slice(1).toLowerCase()}
    </span>
  );
}

/** Snapshot fallback: render the committed RECORDED snapshot immediately,
 *  upgrade in place to LIVE when the API responds. Never 0 / NaN / spinner. */
export function useLiveWithSnapshot<T>(snapshot: T, fetcher: () => Promise<T | null>, intervalMs = 60_000) {
  const [state, setState] = useState<{ data: T; source: 'live' | 'snapshot' }>({
    data: snapshot,
    source: 'snapshot',
  });
  useEffect(() => {
    let alive = true;
    const poll = async () => {
      try {
        const next = await fetcher();
        if (alive && next) setState({ data: next, source: 'live' });
      } catch {
        /* retain snapshot, honestly labelled */
      }
    };
    poll();
    const id = setInterval(poll, intervalMs);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, [fetcher, intervalMs]);
  return state;
}

export type Snapshot = typeof snapshotJson;
export const snapshot: Snapshot = snapshotJson;

export const EXPLORER_TX = (hash: string) => `https://explore.qore.network/tx/${hash}`;
export const EXPLORER_ADDR = (addr: string) => `https://explore.qore.network/address/${addr}`;

/** Shorten a hash/address the same way everywhere: 0x1234…abcd. */
export function shortHash(h: string, head = 6, tail = 4): string {
  if (h.length <= head + tail + 2) return h;
  return `${h.slice(0, head)}…${h.slice(-tail)}`;
}
