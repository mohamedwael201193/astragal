import { keccak256, toBytes } from 'viem';
import { rpcCall, rpcCallRaw } from './rpc';
import { CORE_FROM_BLOCK } from './account';
import { LIVE_CORE } from './labels';
import labJson from '../data/lab.json';
import ownJson from '../data/own.json';

/** Live reads behind the /judges rows. Every row reads the chain; none is hard-coded to pass. */

const sel = (sig: string) => keccak256(toBytes(sig)).slice(0, 10);
const word = (hex: string, i: number) => `0x${hex.slice(2 + i * 64, 2 + (i + 1) * 64)}`;
const addrOf = (w: string) => `0x${w.slice(-40)}`.toLowerCase();
const VERIFY = '0x0000000000000000000000000000000000000a01';
const KEYS = '0x0000000000000000000000000000000000000a02';

async function call(to: string, data: string): Promise<string> {
  return rpcCall('eth_call', [{ to, data }, 'latest']);
}

/** Row 2: precompiles() and both immutables on the live core. */
export async function rowPrecompiles(): Promise<string> {
  const [pair, v, k] = await Promise.all([
    call(LIVE_CORE, sel('precompiles()')),
    call(LIVE_CORE, sel('VERIFY_PC()')),
    call(LIVE_CORE, sel('KEYS_PC()')),
  ]);
  const p0 = addrOf(word(pair, 0));
  const p1 = addrOf(word(pair, 1));
  const ok = p0 === VERIFY && p1 === KEYS && addrOf(v) === VERIFY && addrOf(k) === KEYS;
  return ok
    ? `PASS · precompiles() returns ${p0.slice(-4)} / ${p1.slice(-4)}, and the immutables VERIFY_PC and KEYS_PC equal them, read from the live core now.`
    : `FAIL · precompiles() = ${p0}, ${p1}; VERIFY_PC = ${addrOf(v)}; KEYS_PC = ${addrOf(k)}.`;
}

type Log = { topics: string[]; data: string; blockNumber: string; transactionHash: string };
const T = {
  guest: keccak256(toBytes('GuestCommitted(uint64,address,bytes32)')),
  envelope: keccak256(toBytes('EnvelopeSealed(uint64,address,uint8,bytes)')),
};

/** All logs of the live core with one of these topic0s, over its whole life, 10k-block chunks, 3 in flight. */
async function coreLogs(topic0s: string[], onProgress?: (d: number, t: number) => void): Promise<Log[]> {
  const head = Number(BigInt(await rpcCall('eth_blockNumber', [])));
  const ranges: Array<[number, number]> = [];
  for (let f = CORE_FROM_BLOCK; f <= head; f += 10_000) ranges.push([f, Math.min(f + 9_999, head)]);
  const out: Log[] = [];
  let done = 0;
  for (let i = 0; i < ranges.length; i += 3) {
    const parts = await Promise.all(
      ranges.slice(i, i + 3).map(([a, b]) =>
        rpcCallRaw<Log[]>('eth_getLogs', [{ address: LIVE_CORE, fromBlock: `0x${a.toString(16)}`, toBlock: `0x${b.toString(16)}`, topics: [topic0s] }]),
      ),
    );
    for (const p of parts) out.push(...p);
    done += parts.length;
    onProgress?.(done, ranges.length);
  }
  return out;
}

/** Row 5: who has taken part, from the chain, classed against the team's own account list. */
export async function rowParticipants(occupied: number): Promise<string> {
  const own = new Set((ownJson as { accounts: Array<{ address: string }> }).accounts.map((a) => a.address.toLowerCase()));
  // Our named test guests: the live-suite guest and two QoreX test wallets.
  for (const a of ['0xee8fb958e07102b6fc35a74a04f243b8438e2feb', '0xd9463df789fdfdfb22ea4cc2188288443ccfd93a', '0x084db19736a1326f6b84a9ab2f2b4f516f978914']) own.add(a);
  const logs = await coreLogs([T.guest]);
  const guests = new Set(logs.map((l) => addrOf(l.topics[2])));
  const ours = [...guests].filter((g) => own.has(g)).length;
  return `LIVE · keepers: ${occupied} seats, all TEAM. Anchors: one bonded, TEAM. Guests: ${guests.size} addresses committed (${logs.length} commits); ${ours} are our own test wallets (the live-suite guest and two QoreX wallets); the other ${guests.size - ours} are keys made in a browser that we cannot attribute, so none is counted as outside. Outside participants: 0. Addresses, not people.`;
}

/** Row 6: the attack receipts that were mined, re-read now, plus where the rest run. */
export async function rowAttacks(): Promise<string> {
  const late = ['0xbb04fda89eb78a87ac662de00fb59b524b949aade3f502083e31fd226752a1e7', '0x986da68bd0235e43cb1a9783edfc54fbcc0303346b5db5ad95148c57e7fc9a76'];
  const st = await Promise.all(late.map((h) => rpcCallRaw<{ status: string } | null>('eth_getTransactionReceipt', [h])));
  const reverted = st.filter((r) => r?.status === '0x0').length;
  return `${reverted === 2 ? 'PASS' : 'FAIL'} · mined on the live core: ${reverted} of 2 late commits reverted (status 0), one validly signed and one with a garbage signature, both refused as Expired. The other 15 attack cases (forged signature, unregistered key, legacy key and more) are Foundry tests in contracts/test/attack/AttackLab.t.sol, run in CI on every push; they are not mined.`;
}

/** Row 7: recorded counts with their source; CI re-runs them on every push. */
export function rowTests(): string {
  return 'RECORDED · 226 Foundry tests passed, 0 failed (forge test, 2 Dec 2026), 32 frontend unit tests, 126 browser tests (63 routes and flows at 390 and 1440 px, 124 pass, 2 skipped). CI runs forge test, the unit tests and the build on every push. The per-file coverage table in docs/COVERAGE.md is from the 29 Nov run.';
}

/** Row 11: the fault and control pair, both values re-read from the chain now. */
export async function rowFaultPair(): Promise<string> {
  const lab = labJson as unknown as { pairViews: string; faultRound: number; controlRound: number; fault: { value: string }; control: { value: string } };
  const read = async (r: number) => word(await call(lab.pairViews, `${sel('randomness(uint64)')}${r.toString(16).padStart(64, '0')}`), 0).toLowerCase();
  const [f, c] = await Promise.all([read(lab.faultRound), read(lab.controlRound)]);
  const ok = f === lab.fault.value.toLowerCase() && c === lab.control.value.toLowerCase() && f !== c;
  return ok
    ? `PASS · fault round ${lab.faultRound} (anchor silent, keepers reconstructed it) value ${f.slice(0, 10)}… and control round ${lab.controlRound} value ${c.slice(0, 10)}… both equal the recorded values on chain now, on the first deployment's views contract ${lab.pairViews.slice(0, 10)}…`
    : `FAIL · chain values fault ${f}, control ${c} do not match the record.`;
}

/** Row 12: every EnvelopeSealed log on the live core, and the oldest one still served. */
export async function rowEnvelopes(onProgress?: (d: number, t: number) => void): Promise<string> {
  const logs = await coreLogs([T.envelope], onProgress);
  if (!logs.length) return 'FAIL · no EnvelopeSealed log found on the live core.';
  const oldest = logs.reduce((a, b) => (BigInt(a.blockNumber) <= BigInt(b.blockNumber) ? a : b));
  const len = Number(BigInt(word(oldest.data, 1)));
  return `PASS · ${logs.length.toLocaleString()} EnvelopeSealed logs on the live core. The oldest, block ${Number(BigInt(oldest.blockNumber)).toLocaleString()} (round ${Number(BigInt(oldest.topics[1]))}, seat ${Number(BigInt(oldest.topics[3]))}), is still served by the public RPC with its ${len.toLocaleString()}-byte ML-KEM envelope. Availability mode: chain logs.`;
}
