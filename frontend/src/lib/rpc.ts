import { keccak256, toFunctionSelector } from 'viem';

/**
 * Minimal EVM JSON-RPC client for the browser (plan §2.10): the Diana EVM
 * endpoint is POST-only and sends CORS headers, so the browser can call it
 * directly. Used by /broken for the live peek() eth_call and the live
 * client-side disassembly scan. No JSON-RPC batching, no retries — a failed
 * call reports its error honestly instead of retrying into the shared
 * Cloudflare rate limit. Single reads (/broken peek, verifyDeployment)
 * stay one-at-a-time; readLiveChain issues its independent per-round calls
 * with bounded parallelism (at most 6 in flight, R6-1).
 */
export const RPC_URL = 'https://evm-testnet.qore.host';

export async function rpcCallRaw<T = unknown>(method: string, params: unknown[]): Promise<T> {
  const res = await fetch(RPC_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  });
  if (!res.ok) throw new Error(`RPC answered HTTP ${res.status}`);
  const data = (await res.json()) as { result?: unknown; error?: { message?: string } };
  if (data.error) throw new Error(`RPC error: ${data.error.message ?? 'unknown'}`);
  if (data.result === undefined || data.result === null) throw new Error('RPC answered without a result');
  return data.result as T;
}

export async function rpcCall(method: string, params: unknown[]): Promise<string> {
  const result = await rpcCallRaw(method, params);
  if (typeof result !== 'string') throw new Error('RPC answered without a result');
  return result;
}

/** peek() selector, computed with viem: toFunctionSelector('peek()'). */
export const PEEK_SELECTOR = '0x59e02dd7';

export interface PeekResult {
  blockhashes: string[];
  prevrandao: string;
  timestamp: bigint;
  coinbase: string;
  basefee: bigint;
  chainid: bigint;
}

/** Decode peek()'s 9-word return: bytes32 x5, uint256, address, uint256, uint256. */
export function decodePeek(hex: string): PeekResult {
  const clean = hex.startsWith('0x') ? hex.slice(2) : hex;
  if (clean.length < 576) throw new Error(`peek() returned ${clean.length / 2} bytes, expected 288`);
  const word = (i: number) => `0x${clean.slice(i * 64, i * 64 + 64)}`;
  return {
    blockhashes: [0, 1, 2, 3].map(word),
    prevrandao: word(4),
    timestamp: BigInt(word(5)),
    coinbase: `0x${clean.slice(6 * 64 + 24, 7 * 64)}`,
    basefee: BigInt(word(7)),
    chainid: BigInt(word(8)),
  };
}

export interface OpcodeCounts {
  blockhash: number;
  prevrandao: number;
  codeBytes: number;
}

/**
 * Count BLOCKHASH (0x40) and PREVRANDAO (0x44) opcodes in deployed code.
 * Strips the trailing CBOR metadata (last 2 bytes are its length), then
 * walks opcodes skipping PUSH1–PUSH32 data so a 0x40 byte inside pushed
 * data is never counted as an opcode.
 */
export function countOpcodes(codeHex: string): OpcodeCounts {
  let clean = codeHex.startsWith('0x') ? codeHex.slice(2) : codeHex;
  if (clean.length >= 4) {
    const metaLen = parseInt(clean.slice(-4), 16);
    if (metaLen > 0 && metaLen * 2 + 4 <= clean.length) clean = clean.slice(0, -(metaLen * 2 + 4));
  }
  const bytes = new Uint8Array(clean.length / 2);
  for (let i = 0; i < bytes.length; i++) bytes[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  let blockhash = 0;
  let prevrandao = 0;
  for (let i = 0; i < bytes.length; i++) {
    const op = bytes[i];
    if (op === 0x40) blockhash++;
    else if (op === 0x44) prevrandao++;
    if (op >= 0x60 && op <= 0x7f) i += op - 0x60 + 1;
  }
  return { blockhash, prevrandao, codeBytes: bytes.length };
}

/* ------------------------------------------------------------------ */
/* Live chain reads — AstragalViews + KeeperRegistry (Phase 6, J1-07) */
/* ------------------------------------------------------------------ */

/**
 * The site reads its own deployments from the chain at runtime (J1-07:
 * the live site denied its own deployments because the snapshot was
 * hours stale). Selectors are computed with viem from the frozen ABI
 * (gate 2.G, commit 15f6327) — verified by probe 2026-11-29 against the
 * LIVE views: lastRound()=2, status(2)=2 Finalized, status(1)=3 Failed,
 * randomness(2)=0xeacb…8985 ready=true, occupiedCount(0)=4, keeperOf
 * returns the four house keepers byte-identical to ops/seats-claimed.json.
 */
const SEL_LAST_ROUND = toFunctionSelector('lastRound()');
const SEL_STATUS = toFunctionSelector('status(uint64)');
const SEL_RANDOMNESS = toFunctionSelector('randomness(uint64)');
const SEL_STRENGTH = toFunctionSelector('strength(uint64)');
const SEL_OCCUPIED = toFunctionSelector('occupiedCount(uint64)');
const SEL_KEEPER_OF = toFunctionSelector('keeperOf(uint64,uint8)');

/** One eth_call against a contract; returns the raw result hex. */
async function ethCall(to: string, data: string): Promise<string> {
  return rpcCall('eth_call', [{ to, data }, 'latest']);
}

const u256 = (n: number | bigint) => BigInt(n).toString(16).padStart(64, '0');
const word = (hex: string, i: number) => `0x${hex.slice(2 + i * 64, 2 + i * 64 + 64)}`;
const wordToAddress = (hex: string, i: number) => `0x${hex.slice(2 + i * 64 + 24, 2 + i * 64 + 64)}`;

export async function readLastRound(views: string): Promise<number> {
  return Number(BigInt(await ethCall(views, SEL_LAST_ROUND)));
}

export async function readRoundStatus(views: string, id: number): Promise<number> {
  const raw = await ethCall(views, SEL_STATUS + u256(id));
  return Number(BigInt(word(raw, 0)));
}

/** randomness(id) returns (bytes32 value, bool ready). */
export async function readRoundRandomness(views: string, id: number): Promise<{ value: string; ready: boolean }> {
  const raw = await ethCall(views, SEL_RANDOMNESS + u256(id));
  return { value: word(raw, 0), ready: BigInt(word(raw, 1)) === 1n };
}

/** strength(id) returns (uint8 strong, uint16 guests). */
export async function readRoundStrength(views: string, id: number): Promise<{ strong: number; guests: number }> {
  const raw = await ethCall(views, SEL_STRENGTH + u256(id));
  return { strong: Number(BigInt(word(raw, 0))), guests: Number(BigInt(word(raw, 1))) };
}

export async function readOccupiedCount(registry: string, epoch = 0): Promise<number> {
  const raw = await ethCall(registry, SEL_OCCUPIED + u256(epoch));
  return Number(BigInt(word(raw, 0)));
}

export async function readKeeperOf(registry: string, epoch: number, seat: number): Promise<string> {
  const raw = await ethCall(registry, SEL_KEEPER_OF + u256(epoch) + u256(seat));
  return wordToAddress(raw, 0);
}

export interface LiveRound {
  id: number;
  status: number;
  statusName: string;
  value: string;
  ready: boolean;
  strong: number;
  guests: number;
}

export interface LiveChainState {
  lastRound: number;
  rounds: LiveRound[];
  occupied: number;
  keepers: string[];
}

/** Status names confirmed by evidence/rounds/*.json (statusName fields)
 *  and the Status enum in contracts/src/interfaces/IAstragal.sol
 *  (None 0, Open 1, Finalized 2, Failed 3). */
export const ROUND_STATUS_NAME: Record<number, string> = { 0: 'None', 1: 'Open', 2: 'Finalized', 3: 'Failed' };

/**
 * Read the whole live chain state the site displays: every round's
 * status/value/strength, the occupied seat count, and the keeper of each
 * occupied seat. R6-1: bounded parallelism, not a 55-wide burst — rounds
 * read in groups of 2 (3 independent calls per round, so at most 6 RPC
 * calls in flight, the browser's own per-host connection limit) and the
 * keeper reads in one Promise.all (at most `occupied` calls, currently
 * 4). What is read and the fallback are unchanged: the three per-round
 * calls are independent (order does not matter, results are assembled by
 * round id in ascending order), and any failure still throws so the
 * caller keeps the RECORDED snapshot, honestly labelled. No retries.
 * On the VM's slow WebKit path (~1 s per call) this cuts the read from
 * ~55 s sequential to ~10 s; on a normal network it lands in ~1 s.
 */
/** Finalized (2) and Failed (3) rounds never change again, so after the
 *  first read they are served from memory: a refresh reads lastRound, the
 *  rounds still open, any new round, and the seats. */
const doneRounds = new Map<string, LiveRound>();
const DONE_KEY = 'astragal.doneRounds.v1';
try {
  const saved = JSON.parse(globalThis.localStorage?.getItem(DONE_KEY) ?? '[]') as [string, LiveRound][];
  for (const [k, v] of saved) if (v && (v.status === 2 || v.status === 3)) doneRounds.set(k, v);
} catch {
  /* no storage: read from the chain */
}
/** Tests only: forget the finished-round cache. */
export function resetLiveChainCache() {
  doneRounds.clear();
}
function saveDone() {
  try {
    globalThis.localStorage?.setItem(DONE_KEY, JSON.stringify([...doneRounds]));
  } catch {
    /* storage full or blocked: memory cache still works */
  }
}

export async function readLiveChain(views: string, registry: string): Promise<LiveChainState> {
  const lastRound = await readLastRound(views);
  const rounds: LiveRound[] = [];
  const todo: number[] = [];
  for (let id = 1; id <= lastRound; id++) {
    const hit = doneRounds.get(`${views}:${id}`);
    if (hit) rounds.push(hit);
    else todo.push(id);
  }
  // Two rounds per group: 2 x 3 independent calls = 6 in flight max.
  for (let i = 0; i < todo.length; i += 2) {
    const ids = todo.slice(i, i + 2);
    const group = await Promise.all(
      ids.map(async (id) => {
        const [status, { value, ready }, { strong, guests }] = await Promise.all([
          readRoundStatus(views, id),
          readRoundRandomness(views, id),
          readRoundStrength(views, id),
        ]);
        return {
          id,
          status,
          statusName: ROUND_STATUS_NAME[status] ?? `status ${status}`,
          value,
          ready,
          strong,
          guests,
        };
      }),
    );
    for (const r of group) if (r.status === 2 || r.status === 3) doneRounds.set(`${views}:${r.id}`, r);
    rounds.push(...group);
  }
  rounds.sort((a, b) => a.id - b.id);
  if (todo.length) saveDone();
  const occupied = await readOccupiedCount(registry, 0);
  const keepers = await Promise.all(
    Array.from({ length: occupied }, (_, i) => readKeeperOf(registry, 0, i + 1)),
  );
  return { lastRound, rounds, occupied, keepers };
}

/**
 * Judges row 1: every LIVE contract must have code, and the keccak of
 * the code on chain must equal the keccak recorded at deploy time.
 * diana.json records deployedBytecodeKeccak for every live contract —
 * keccak256 of the on-chain code at deploy (deploy.mjs verifyCode) —
 * surfaced in deployments.json as runtimeKeccak by gen-live-data.mjs,
 * so this compares for real and reports how many contracts were
 * compared. artifactDeployedKeccak is a different hash by design
 * (immutables + linked-library addresses are baked into deployed code)
 * and is never compared against on-chain code. A contract with no
 * recorded runtimeKeccak is counted in `compared` as 0 for it — the
 * caller must not claim a match it did not perform.
 */
export async function verifyDeployment(
  contracts: Record<string, { address: string; runtimeKeccak?: string | null }>,
): Promise<{ total: number; withCode: number; compared: number; mismatches: string[]; noCode: string[] }> {
  const names = Object.keys(contracts);
  const mismatches: string[] = [];
  const noCode: string[] = [];
  let withCode = 0;
  let compared = 0;
  for (const name of names) {
    const c = contracts[name];
    const code = await rpcCall('eth_getCode', [c.address, 'latest']);
    if (!code || code === '0x') {
      noCode.push(name);
      continue;
    }
    withCode++;
    if (c.runtimeKeccak) {
      compared++;
      if (keccak256(code as `0x${string}`).toLowerCase() !== c.runtimeKeccak.toLowerCase()) {
        mismatches.push(name);
      }
    }
  }
  return { total: names.length, withCode, compared, mismatches, noCode };
}
