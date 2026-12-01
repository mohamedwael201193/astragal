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
  /** The core this round was recorded on. Live pages show only rounds of LIVE_CORE. */
  core?: string;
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
const allRecordedRounds = roundsJson as unknown as RecordedRounds;
/** Recorded rounds of the LIVE core only. Round numbers repeat across deployments, so every
 *  recorded round carries its core and the previous deployment's rounds are filtered out here. */
export const recordedRounds: RecordedRounds = {
  ...allRecordedRounds,
  rounds: allRecordedRounds.rounds.filter((r) => (r.core ?? '').toLowerCase() === (deploymentsJson.contracts.astragal.address as string).toLowerCase()),
};
export type RecordedSeats = typeof seatsJson;
export const recordedSeatsData: RecordedSeats = seatsJson;

/** LIVE / LAB contract addresses (Phase 6, source commit 15f6327). */
export const LIVE_CORE = deploymentsJson.contracts.astragal.address;
export const LIVE_VIEWS = deploymentsJson.contracts.views.address;
export const LIVE_REGISTRY = deploymentsJson.contracts.registry.address;
// The sponsor the API actually drips through: the Phase 6 sponsor has
// OPERATOR() = deployer, so the relayer can never drip it.
export const LIVE_SPONSOR = deploymentsJson.contracts.sponsorInUse.address;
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

/** Proof links (Builder 1 #1, 2026-11-29) — every hash/address on the site
 *  links to the backend proof endpoint, NOT to explore.qore.network.
 *
 *  Root cause (evidence/proof-links/PROOF_LINKS.md): the explorer's /tx/
 *  page looks up COSMOS tx hashes only (`cosmos/tx/v1beta1/txs/<hash>` on
 *  the network selected in the browser), defaults to Mainnet, and has NO
 *  testnet URL form — the network lives only in localStorage. An EVM hash
 *  can therefore NEVER resolve there (the old bare-hex link was dead on
 *  arrival), and even a correct Diana Cosmos hash shows "Transaction not
 *  found" to a fresh visitor. The re-test's "different tx 9EC09492…" in
 *  block 10943817 IS our snap tx 0x22bceb… — same tx, Cosmos hash.
 *  The proof endpoint reads the live Diana receipt, derives the Cosmos
 *  hash from the chain, and returns both plus the explorer URL with the
 *  Testnet-switch note — so the link a visitor clicks resolves always.
 *  EXPLORER_TX_COSMOS / EXPLORER_ADDR are the correct explorer forms
 *  (Cosmos hash, UPPERCASE — the explorer's own search normalizes to
 *  upper); they resolve only after switching the explorer to Testnet. */
/** Every proof link opens /tx/:hash, which reads the chain live (EVM receipt via the
 *  backend proof endpoint, native txs via Diana REST) and links the explorer. */
export const PROOF_TX = (hash: string) => `/tx/${hash.startsWith('0x') ? hash.toLowerCase() : hash}`;
export const PROOF_ADDR = (addr: string) => `${API_URL}/api/proof/address/${addr}`;
export const EXPLORER_TX_COSMOS = (cosmosHash: string) => `https://explore.qore.network/tx/${cosmosHash.replace(/^0x/, '').toUpperCase()}`;
export const EXPLORER_ADDR = (addr: string) => `https://explore.qore.network/address/${addr}`;

/** Shorten a hash/address the same way everywhere: 0x1234…abcd. */
export function shortHash(h: string, head = 6, tail = 4): string {
  if (h.length <= head + tail + 2) return h;
  return `${h.slice(0, head)}…${h.slice(-tail)}`;
}
