import { useQuery } from '@tanstack/react-query';
import { API_URL, recordedRounds } from './labels';
import { FACES, hexToBytes, throwOf } from './throw';

/**
 * The one round the identity draws from: the newest FINALIZED round that has
 * a value, with its four real windows in blocks. Live from /api/rounds, with
 * the committed rounds.json snapshot as the first paint (tagged RECORDED).
 * Window lengths in blocks are read from the API's own openBlock / commitEnd /
 * ackEnd / revealEnd / reconEnd fields, never typed in.
 */
export interface BeaconRound {
  round: number;
  value: string; // 0x + 64 hex
  openBlock: number | null;
  windows: { commit: number; ack: number; reveal: number; recon: number } | null;
  source: 'LIVE' | 'RECORDED';
}

interface ApiRound {
  round: number;
  status: string;
  value: string | null;
  openBlock: number;
  commitEnd: number;
  ackEnd: number;
  revealEnd: number;
  reconEnd: number;
}

function fromApi(r: ApiRound): BeaconRound {
  return {
    round: r.round,
    value: r.value as string,
    openBlock: r.openBlock,
    windows: {
      commit: r.commitEnd - r.openBlock,
      ack: r.ackEnd - r.commitEnd,
      reveal: r.revealEnd - r.ackEnd,
      recon: r.reconEnd - r.revealEnd,
    },
    source: 'LIVE',
  };
}

function recorded(): BeaconRound {
  const fin = [...recordedRounds.rounds]
    .reverse()
    .find((r) => r.statusName === 'Finalized' && r.value && /^0x[0-9a-f]{64}$/i.test(r.value) && !/^0x0+$/.test(r.value));
  return {
    round: fin?.round ?? 0,
    value: fin?.value ?? `0x${'00'.repeat(32)}`,
    openBlock: fin?.openBlock ?? null,
    windows: null,
    source: 'RECORDED',
  };
}

export function useBeaconRound(): BeaconRound {
  const q = useQuery<BeaconRound>({
    queryKey: ['beacon-round'],
    queryFn: async () => {
      const res = await fetch(`${API_URL}/api/rounds?limit=12`);
      if (!res.ok) throw new Error(`rounds ${res.status}`);
      const j = (await res.json()) as { rounds: ApiRound[] };
      const fin = j.rounds
        .filter((r) => r.status === 'Finalized' && r.value && /^0x[0-9a-f]{64}$/i.test(r.value))
        .sort((a, b) => b.round - a.round)[0];
      if (!fin) throw new Error('no finalized round');
      return fromApi(fin);
    },
    staleTime: 60_000,
    refetchInterval: 60_000,
    retry: false,
  });
  return q.data ?? recorded();
}

/** The 32 bytes of a round value, and the four faces its first bytes throw. */
export function valueBytes(value: string): Uint8Array {
  const b = hexToBytes(value);
  return b.length === 32 ? b : new Uint8Array(32);
}
export function facesOf(value: string) {
  return throwOf(valueBytes(value));
}
export { FACES };
