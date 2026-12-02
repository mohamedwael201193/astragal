import { keccak256, toBytes } from 'viem';
import { pqcKeyStatus, type KeyStatus } from './guest';
import { LIVE_CORE } from './labels';
import { readRoundView } from './roundLogs';
import { ROUND_STATUS_NAME, rpcCall, rpcCallRaw } from './rpc';

/**
 * Account check (no wallet): read one account's post-quantum key the way the
 * Astragal core reads it, then find every round that account put entropy into.
 * Everything is a live chain read; nothing here is recorded or cached.
 */

const BECH32 = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l';
const GEN = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3];
function polymod(values: number[]): number {
  let chk = 1;
  for (const v of values) {
    const top = chk >>> 25;
    chk = ((chk & 0x1ffffff) << 5) ^ v;
    for (let i = 0; i < 5; i++) if ((top >>> i) & 1) chk ^= GEN[i];
  }
  return chk >>> 0;
}

/** Accept a 0x address or a qor1 address (checksum verified); return the 0x form. */
export function parseAccount(input: string): `0x${string}` {
  const s = input.trim();
  if (/^0x[0-9a-fA-F]{40}$/.test(s)) return s.toLowerCase() as `0x${string}`;
  const lower = s.toLowerCase();
  if (!lower.startsWith('qor1')) throw new Error('Paste a 0x… or qor1… account address.');
  if (s !== lower && s !== s.toUpperCase()) throw new Error('A qor1 address must not mix upper and lower case.');
  const data = [...lower.slice(4)].map((c) => BECH32.indexOf(c));
  if (data.some((v) => v < 0) || data.length < 7) throw new Error('That qor1 address has a character bech32 does not use.');
  const hrp = [...'qor'].map((c) => c.charCodeAt(0));
  const expanded = [...hrp.map((c) => c >> 5), 0, ...hrp.map((c) => c & 31), ...data];
  if (polymod(expanded) !== 1) throw new Error('That qor1 address fails its checksum: a character is wrong or missing.');
  let acc = 0;
  let bits = 0;
  const out: number[] = [];
  for (const v of data.slice(0, -6)) {
    acc = ((acc << 5) | v) & 0xffff;
    bits += 5;
    while (bits >= 8) {
      bits -= 8;
      out.push((acc >> bits) & 0xff);
    }
  }
  if (out.length !== 20) throw new Error('A qor1 account address holds 20 bytes.');
  return `0x${out.map((b) => b.toString(16).padStart(2, '0')).join('')}`;
}

export function toQor1(evm: `0x${string}`): string {
  const bytes = toBytes(evm);
  const words: number[] = [];
  let acc = 0;
  let bits = 0;
  for (const b of bytes) {
    acc = (acc << 8) | b;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      words.push((acc >> bits) & 31);
    }
  }
  if (bits > 0) words.push((acc << (5 - bits)) & 31);
  const hrp = [...'qor'].map((c) => c.charCodeAt(0));
  const pm = polymod([...hrp.map((c) => c >> 5), 0, ...hrp.map((c) => c & 31), ...words, 0, 0, 0, 0, 0, 0]) ^ 1;
  const checksum = Array.from({ length: 6 }, (_, i) => (pm >>> (5 * (5 - i))) & 31);
  return `qor1${[...words, ...checksum].map((w) => BECH32[w]).join('')}`;
}

/** The core's own gate (PqBase._requireSig), in the same order and with the same error names. */
export type GateResult = { pass: boolean; error: string | null; reason: string };
export function coreGate(k: KeyStatus): GateResult {
  if (!k.registered) return { pass: false, error: 'NotRegistered', reason: 'No post-quantum key is registered for this account. QoreX registers one from its key screen.' };
  if (k.algoId !== 1) return { pass: false, error: 'UnsupportedAlgo', reason: `The registered key uses algorithm ${k.algoId}; the core accepts ML-DSA-87 (1) only.` };
  if (k.pkLen !== 2592) return { pass: false, error: 'BadKeyLength', reason: `The key is ${k.pkLen} bytes; an ML-DSA-87 public key is 2,592.` };
  if (!k.possessionProven) return { pass: false, error: 'PossessionNotProven', reason: 'The key was registered without a proof of possession. Rotate it in QoreX, then this account can join.' };
  return { pass: true, error: null, reason: 'The core would accept a commit signed by this key: registered, ML-DSA-87, 2,592 bytes, possession proven.' };
}

export const CORE_FROM_BLOCK = 10_993_608; // deploy block of the live core
const CHUNK = 10_000; // the RPC caps eth_getLogs at 10,000 blocks

const sig = (s: string) => keccak256(toBytes(s));
const TOPICS: Record<string, string> = {
  [sig('GuestCommitted(uint64,address,bytes32)')]: 'Guest commit',
  [sig('GuestRevealed(uint64,address,uint256)')]: 'Guest reveal',
  [sig('AnchorCommitted(uint64,address,uint8,bytes32,bytes32,bytes32,address,bytes32[])')]: 'Anchor commit',
  [sig('AnchorRevealed(uint64,address,uint256)')]: 'Anchor reveal',
  [sig('AnchorReconstructed(uint64,address,uint256)')]: 'Anchor reconstructed by keepers',
};

export interface Contribution {
  round: number;
  events: Array<{ kind: string; tx: string; block: number }>;
}

export interface RoundInfo {
  status: string;
  value: string | null;
  guestsIncluded: number;
  anchorsIncluded: number;
}

export async function headBlock(): Promise<number> {
  return Number(BigInt(await rpcCall('eth_blockNumber', [])));
}

/** Scan the core's whole life for this account's commits and reveals, chunk by chunk. */
export async function scanContributions(
  account: `0x${string}`,
  head: number,
  onProgress: (done: number, total: number) => void,
): Promise<Contribution[]> {
  const topic2 = `0x${account.slice(2).padStart(64, '0')}`;
  const ranges: Array<[number, number]> = [];
  for (let from = CORE_FROM_BLOCK; from <= head; from += CHUNK) ranges.push([from, Math.min(from + CHUNK - 1, head)]);
  const byRound = new Map<number, Contribution>();
  let done = 0;
  onProgress(0, ranges.length);
  const run = async ([from, to]: [number, number]) => {
    const logs = await rpcCallRaw<Array<{ topics: string[]; transactionHash: string; blockNumber: string }>>('eth_getLogs', [
      { address: LIVE_CORE, fromBlock: `0x${from.toString(16)}`, toBlock: `0x${to.toString(16)}`, topics: [Object.keys(TOPICS), null, topic2] },
    ]);
    for (const l of logs) {
      const round = Number(BigInt(l.topics[1]));
      const c = byRound.get(round) ?? { round, events: [] };
      c.events.push({ kind: TOPICS[l.topics[0]] ?? 'event', tx: l.transactionHash, block: Number(BigInt(l.blockNumber)) });
      byRound.set(round, c);
    }
    done += 1;
    onProgress(done, ranges.length);
  };
  // At most 3 requests in flight: kind to the shared RPC, still quick.
  for (let i = 0; i < ranges.length; i += 3) await Promise.all(ranges.slice(i, i + 3).map(run));
  return [...byRound.values()].sort((a, b) => b.round - a.round).map((c) => ({ ...c, events: c.events.sort((a, b) => a.block - b.block) }));
}

/** Read each round straight from the views contract — no server in the path. */
export async function roundInfo(rounds: number[], onProgress?: (done: number, total: number) => void): Promise<Map<number, RoundInfo>> {
  const m = new Map<number, RoundInfo>();
  let done = 0;
  onProgress?.(0, rounds.length);
  for (let i = 0; i < rounds.length; i += 4) {
    await Promise.all(
      rounds.slice(i, i + 4).map(async (r) => {
        const v = await readRoundView(r);
        m.set(r, {
          status: ROUND_STATUS_NAME[v.status] ?? `status ${v.status}`,
          value: v.status === 2 ? v.value : null,
          guestsIncluded: v.guestsIncluded,
          anchorsIncluded: v.anchorsIncluded,
        });
        done += 1;
        onProgress?.(done, rounds.length);
      }),
    );
  }
  return m;
}

export { pqcKeyStatus };
export type { KeyStatus };
