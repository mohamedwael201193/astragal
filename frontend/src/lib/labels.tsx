import { useEffect, useState } from 'react';
import snapshotJson from '../data/snapshot.json';
import deploymentsJson from '../data/deployments.json';
import roundsJson from '../data/rounds.json';
import seatsJson from '../data/seats.json';
import type { Seat } from '../components/SeatTable';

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

/**
 * Live deployments + rounds + seats (J1-07, Phase 6). These files are
 * GENERATED from the repo's own live-chain records by
 * scripts/gen-live-data.mjs (contracts/deployments/diana.json,
 * evidence/rounds/*.json, ops/seats-claimed.json + ops/accounts.json) and
 * committed — the site renders them on first paint and upgrades to a live
 * eth_call read at runtime (src/lib/live.ts). The snapshot fallback must
 * never be hours stale again.
 */
export type Deployments = typeof deploymentsJson;
export const deployments: Deployments = deploymentsJson;
/** One recorded round. Unknown tx hashes / blocks are null — never a
 *  guessed hash. Rounds 3–11 were added 2026-11-29 from live /api/rounds
 *  (statuses + open blocks verified, not copied from a report); rounds 9
 *  and 11 carry their full step txs from frontend/src/data/lab.json.
 *  `status` is omitted where the entry predates the field (round 2). */
export interface RecordedRound {
  round: number;
  status?: number;
  statusName: string;
  value: string | null;
  valueOk: boolean | null;
  ready: boolean;
  guestsIncluded: number;
  anchorsIncluded: number;
  isStrong: boolean;
  openBlock: number;
  finalizeBlock: number | null;
  txs: {
    open?: string | null;
    finalize?: string | null;
    commitAnchor?: string | null;
    commitGuest?: string | null;
    revealGuest?: string | null;
    revealAnchor?: string | null;
    reconstruct?: string | null;
    settleAnchor?: string | null;
    withdraw?: string | null;
  };
  cause: string | null;
  note: string | null;
}
export interface RecordedRounds {
  generatedAt: string;
  source: string;
  rounds: RecordedRound[];
}
export const recordedRounds: RecordedRounds = roundsJson as unknown as RecordedRounds;
export type RecordedSeats = typeof seatsJson;
export const recordedSeatsData: RecordedSeats = seatsJson;

/** LIVE / LAB contract addresses (Phase 6, source commit a505e33). */
export const LIVE_CORE = deploymentsJson.contracts.astragal.address;
export const LIVE_VIEWS = deploymentsJson.contracts.views.address;
export const LIVE_REGISTRY = deploymentsJson.contracts.registry.address;
export const LIVE_SPONSOR = deploymentsJson.contracts.sponsor.address;
export const LAB_CORE = deploymentsJson.lab.contracts.astragal.address;
export const LAB_VIEWS = deploymentsJson.lab.contracts.views.address;
export const LAB_REGISTRY = deploymentsJson.lab.contracts.registry.address;

/**
 * Backend origin (C-23, Phase 6): the paid Render backend, live since
 * 2026-11-29 (Builder 2). The frontend calls it for /api/health
 * (Judges row 9) — rounds and seats come from eth_call reads instead, so
 * the site keeps working if Render is down. The origin is also in
 * vercel.json CSP connect-src (P-5).
 */
export const API_URL = 'https://astragal-api.onrender.com';

/** The recorded seats as SeatTable rows. seats.json is the LIVE /api/seats
 *  output (Builder 2, ops/seats.mjs → https://astragal-api.onrender.com):
 *  bond is a wei string, fundedBy/fundingGroup are nullable, kemPinOk is
 *  live-verified (true), and seat 5 is an EMPTY row (keeper null) that
 *  the table skips — occupied seats only. */
export function recordedSeats(): Seat[] {
  const rows: (Seat | null)[] = seatsJson.seats.map((s) => {
    if (s.keeper === null || s.class === 'EMPTY') return null;
    const isTeam = s.class === 'TEAM' || s.class === 'TEAM-FUNDED';
    return {
      index: s.seat,
      keeper: s.keeper,
      klass: s.class as Seat['klass'],
      bondQor: Number(BigInt(s.bond)) / 1e18,
      firstFunder: s.fundedBy,
      fundingGroup: s.fundingGroup ?? (isTeam ? 'team' : '—'),
      kemKeyHash: s.kemKeyHash ?? '',
      kemPinOk: s.kemPinOk,
    };
  });
  return rows.filter((r): r is Seat => r !== null);
}

/** The explorer hex-decodes the path segment and 'x' is not a hex digit,
 *  so a 0x-prefixed /tx/ URL errors before any lookup (parent harsh
 *  review #1, Builder 1 verified: the hash itself is real — block
 *  10943817, status 1, to the RandProbe — only the link was wrong).
 *  Strip the 0x; the bare-hex form returns the explorer Transaction page.
 *  This one change fixes every caller (AbPanel, ThrowLedger, Broken,
 *  Roll marquee). EXPLORER_ADDR is untouched (not flagged). */
export const EXPLORER_TX = (hash: string) => `https://explore.qore.network/tx/${hash.replace(/^0x/, '')}`;
export const EXPLORER_ADDR = (addr: string) => `https://explore.qore.network/address/${addr}`;

/** Shorten a hash/address the same way everywhere: 0x1234…abcd. */
export function shortHash(h: string, head = 6, tail = 4): string {
  if (h.length <= head + tail + 2) return h;
  return `${h.slice(0, head)}…${h.slice(-tail)}`;
}
