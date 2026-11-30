/**
 * Chain-log recompute for a round (steps 2–6 of /verify).
 *
 * rounds.json records rounds 1–30; rounds opened after it (the live chain
 * is past 30) have no recorded tx set, so /verify used to answer "no
 * recorded data" for them. This module reads the round's OWN logs —
 * eth_getLogs over [openBlock, latest] on the core, decoded with the
 * shipped ABI — plus the views round() tuple, and recomputes what the
 * logs actually allow, in the browser:
 *
 *   2. every GuestRevealed secret hashes to the GuestCommitted secretCommit;
 *   3. every anchor's shareCommits hash to the committed sharesRoot, its
 *      revealed/reconstructed secret hashes to its secretCommit, and (when
 *      keeper shares were posted) the T+ posted shares re-interpolate to it;
 *   4. the EnvelopeSealed bytes, placed by seat, hash to the committed
 *      envelopesRoot;
 *   5. the Acked anchorMask bits equal the AcksClosed certifiedMask;
 *   6. XOR of every revealed term equals the on-chain acc, and
 *      valueOf(acc) equals the on-chain value.
 *
 * Same hashing as contracts/src/libs/{Domains,Shamir}.sol and
 * backend/src/proto.mjs (the spec 2.4 byte formats). No server, no
 * fabricated fallback: a step the logs cannot settle says so.
 */
import {
  concatHex,
  decodeEventLog,
  decodeFunctionResult,
  encodeAbiParameters,
  encodeFunctionData,
  keccak256,
  stringToHex,
} from 'viem';
import astragalAbi from '../abi/Astragal.json';
import viewsAbi from '../abi/AstragalViews.json';
import { LIVE_CORE, LIVE_VIEWS, shortHash } from './labels';
import { rpcCall, rpcCallRaw } from './rpc';

export const CHAIN_ID = 9800;
/** Shamir field prime P = 2^256 - 189 (contracts/src/libs/Shamir.sol). */
const P = 2n ** 256n - 189n;
/** Committee size N (contracts/src/libs/Shamir.sol): one envelope per seat. */
const N = 5;
/** Reconstruction threshold T and ack quorum A (contracts/src/libs/Shamir.sol). */
const T = 3;
const A = 4;

const tag = (name: string) => keccak256(stringToHex(name));
const DOM_SECRET = tag('ASTRAGAL_SECRET_V1');
const DOM_TERM = tag('ASTRAGAL_TERM_V1');
const DOM_OUT = tag('ASTRAGAL_OUT_V1');

type Hex = `0x${string}`;
const asHex = (h: string) => h as Hex;

const packedKeccak = (hexes: string[]) => keccak256(concatHex(hexes.map(asHex)));

const secretCommitOf = (round: number, dealer: string, secret: bigint) =>
  keccak256(
    encodeAbiParameters(
      [{ type: 'bytes32' }, { type: 'uint256' }, { type: 'address' }, { type: 'uint64' }, { type: 'address' }, { type: 'uint256' }],
      [DOM_SECRET, BigInt(CHAIN_ID), asHex(LIVE_CORE), BigInt(round), asHex(dealer), secret],
    ),
  );

const termOf = (round: number, dealer: string, secret: bigint) =>
  keccak256(
    encodeAbiParameters(
      [{ type: 'bytes32' }, { type: 'uint64' }, { type: 'address' }, { type: 'uint256' }],
      [DOM_TERM, BigInt(round), asHex(dealer), secret],
    ),
  );

const valueOf = (round: number, acc: string, anchorsIncluded: number, guestsIncluded: number) =>
  keccak256(
    encodeAbiParameters(
      [{ type: 'bytes32' }, { type: 'uint256' }, { type: 'address' }, { type: 'uint64' }, { type: 'bytes32' }, { type: 'uint8' }, { type: 'uint16' }],
      [DOM_OUT, BigInt(CHAIN_ID), asHex(LIVE_CORE), BigInt(round), asHex(acc), anchorsIncluded, guestsIncluded],
    ),
  );

const mod = (x: bigint) => ((x % P) + P) % P;

/** Integer Lagrange relation without a modular inverse — the same check
 *  Shamir.sol runs: sClaim * D == sum(y_i * coef_i) mod P. */
function checkInterpolation(xs: number[], ys: bigint[], sClaim: bigint): boolean {
  if (xs.length !== ys.length || xs.length === 0) return false;
  if (sClaim >= P) return false;
  const n = xs.length;
  let D = 1n;
  const dens: bigint[] = [];
  for (let i = 0; i < n; i++) {
    let den = 1n;
    for (let j = 0; j < n; j++) {
      if (j === i) continue;
      den *= BigInt(xs[j]) - BigInt(xs[i]);
    }
    dens.push(den);
    D *= den < 0n ? -den : den;
  }
  let sum = 0n;
  for (let i = 0; i < n; i++) {
    let num = 1n;
    for (let j = 0; j < n; j++) {
      if (j === i) continue;
      num *= BigInt(xs[j]);
    }
    const den = dens[i];
    const sign = den < 0n ? -1n : 1n;
    const coef = sign * num * (D / (den < 0n ? -den : den));
    sum += ys[i] * coef;
  }
  return mod(sClaim * D) === mod(sum);
}

export type LogVerdict = 'pass' | 'info' | 'fail' | 'error';
export interface LogStepResult {
  verdict: LogVerdict;
  text: string;
}

export interface RoundLogView {
  openBlock: number;
  epoch: number;
  status: number;
  anchorCount: number;
  guestCount: number;
  anchorsIncluded: number;
  guestsIncluded: number;
  acc: string;
  value: string;
}

export interface LogRecompute {
  round: number;
  view: RoundLogView;
  fromBlock: number;
  toBlock: number;
  /** decoded event counts for this round, by event name */
  counts: Record<string, number>;
  /** index 1..5 are steps 2..6; index 0 is left to the caller */
  steps: (LogStepResult | null)[];
}

interface DecodedLog {
  name: string;
  args: Record<string, unknown>;
  block: number;
}

const str = (v: unknown) => String(v);
const addrOf = (v: unknown) => String(v);
const bigOf = (v: unknown) => BigInt(v as bigint | string | number);
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/** Read one round's tuple from the views contract (13 fields, ABI order). */
export async function readRoundView(round: number): Promise<RoundLogView> {
  const data = encodeFunctionData({ abi: viewsAbi.abi, functionName: 'round', args: [BigInt(round)] });
  const raw = await rpcCall('eth_call', [{ to: LIVE_VIEWS, data }, 'latest']);
  const out = decodeFunctionResult({ abi: viewsAbi.abi, functionName: 'round', data: asHex(raw) }) as readonly unknown[];
  return {
    openBlock: Number(out[0] as bigint),
    epoch: Number(out[1] as bigint),
    status: Number(out[2]),
    anchorCount: Number(out[3]),
    guestCount: Number(out[4]),
    anchorsIncluded: Number(out[5]),
    guestsIncluded: Number(out[6]),
    acc: str(out[11]),
    value: str(out[12]),
  };
}

/** One round's block length: COMMIT + ACK + REVEAL + RECON, from the
 *  views contract (roundLength()). The round's own logs all land inside
 *  [openBlock, openBlock + roundLength] — the RPC caps eth_getLogs at
 *  10,000 blocks, so the query stops at the round's reconEnd and never
 *  runs to "latest". */
async function readRoundLength(): Promise<number> {
  const data = encodeFunctionData({ abi: viewsAbi.abi, functionName: 'roundLength' });
  const raw = await rpcCall('eth_call', [{ to: LIVE_VIEWS, data }, 'latest']);
  const out = decodeFunctionResult({ abi: viewsAbi.abi, functionName: 'roundLength', data: asHex(raw) });
  return Number(out as number);
}

async function getLogs(fromBlock: number, toBlock: number): Promise<DecodedLog[]> {
  const logs = await rpcCallRaw<{ data: Hex; topics: Hex[]; blockNumber: Hex }[]>('eth_getLogs', [
    { address: LIVE_CORE, fromBlock: `0x${fromBlock.toString(16)}`, toBlock: `0x${toBlock.toString(16)}` },
  ]);
  const out: DecodedLog[] = [];
  for (const log of logs) {
    try {
      const d = decodeEventLog({ abi: astragalAbi.abi, data: log.data, topics: log.topics as [Hex, ...Hex[]] });
      out.push({
        name: String(d.eventName),
        args: (d.args ?? {}) as unknown as Record<string, unknown>,
        block: Number(BigInt(log.blockNumber)),
      });
    } catch {
      // A log from another contract sharing the address filter, or an event
      // the shipped ABI does not carry: not ours to decode, skipped.
    }
  }
  return out;
}

/**
 * Recompute steps 2–6 for `round` from its own chain logs. Throws only when
 * the chain cannot be read at all (the caller records that honestly); a
 * round with no logs of a given kind returns an `info` verdict for it.
 */
export async function recomputeRoundFromLogs(round: number): Promise<LogRecompute> {
  const view = await readRoundView(round);
  if (view.openBlock === 0) {
    throw new Error(`round ${round} has no openBlock on chain (the round does not exist)`);
  }
  const latest = Number(BigInt(await rpcCall('eth_blockNumber', [])));
  const reconEnd = view.openBlock + (await readRoundLength());
  const toBlock = Math.min(latest, reconEnd);
  const all = toBlock > view.openBlock ? await getLogs(view.openBlock, toBlock) : [];
  const ev = all.filter((e) => {
    const r = e.args.r ?? e.args.round;
    return r !== undefined && Number(bigOf(r)) === round;
  });
  const counts: Record<string, number> = {};
  for (const e of ev) counts[e.name] = (counts[e.name] ?? 0) + 1;
  const of = (name: string) => ev.filter((e) => e.name === name);

  const range = `blocks ${view.openBlock.toLocaleString()}–${toBlock.toLocaleString()}`;
  const steps: (LogStepResult | null)[] = [null, null, null, null, null, null];

  /* ---- step 2: guest commits -------------------------------------- */
  const gCommits = of('GuestCommitted');
  const gReveals = of('GuestRevealed');
  if (gCommits.length === 0 && gReveals.length === 0) {
    steps[1] = {
      verdict: 'info',
      text: `No GuestCommitted or GuestRevealed log in ${range} — round ${round} has no guest commits to match (on chain guestsIncluded=${view.guestsIncluded}).`,
    };
  } else if (gReveals.length === 0) {
    steps[1] = {
      verdict: 'info',
      text:
        `${gCommits.length} GuestCommitted log${gCommits.length === 1 ? '' : 's'} in ${range}, 0 GuestRevealed — ` +
        `the secret${gCommits.length === 1 ? ' was' : 's were'} never revealed, so ${view.guestsIncluded} guest` +
        `${view.guestsIncluded === 1 ? ' is' : 's are'} included (a guest counts only once revealed inside the ack window).`,
    };
  } else {
    const bad: string[] = [];
    for (const r of gReveals) {
      const guest = addrOf(r.args.guest);
      const commit = gCommits.find((c) => same(addrOf(c.args.guest), guest));
      const recomputed = secretCommitOf(round, guest, bigOf(r.args.secret));
      if (!commit || !same(recomputed, str(commit.args.secretCommit))) bad.push(guest);
    }
    steps[1] = bad.length === 0
      ? {
          verdict: 'pass',
          text:
            `${gReveals.length} GuestRevealed log${gReveals.length === 1 ? '' : 's'} in ${range} (${gCommits.length} commit${gCommits.length === 1 ? '' : 's'}): ` +
            `secretCommit recomputed from every revealed secret equals the committed value` +
            `${gReveals.length === 1 ? ` (${shortHash(addrOf(gReveals[0].args.guest))})` : ''}; on chain guestsIncluded=${view.guestsIncluded}.`,
        }
      : {
          verdict: 'fail',
          text: `secretCommit mismatch for guest${bad.length === 1 ? '' : 's'} ${bad.map((a) => shortHash(a)).join(', ')} — the revealed secret does not hash to the committed value.`,
        };
  }

  /* ---- step 3: anchor shares -------------------------------------- */
  const aCommits = of('AnchorCommitted');
  const aReveals = of('AnchorRevealed');
  const aRecons = of('AnchorReconstructed');
  const sharePosts = of('SharePosted');
  if (aCommits.length === 0) {
    steps[2] = {
      verdict: 'info',
      text: `No AnchorCommitted log in ${range} — round ${round} has no anchor shares to recompute (on chain anchorsIncluded=${view.anchorsIncluded}).`,
    };
  } else {
    const parts: string[] = [];
    let fail = false;
    for (const c of aCommits) {
      const anchor = addrOf(c.args.anchor);
      const commits = (c.args.shareCommits as string[]).map(str);
      const root = packedKeccak(commits);
      const rootOk = same(root, str(c.args.sharesRoot));
      const secretRow =
        aReveals.find((x) => same(addrOf(x.args.anchor), anchor)) ??
        aRecons.find((x) => same(addrOf(x.args.anchor), anchor));
      const posts = sharePosts.filter((x) => same(addrOf(x.args.anchor), anchor));
      const bits = [`${commits.length} shareCommit${commits.length === 1 ? '' : 's'} hash to the committed sharesRoot${rootOk ? '' : ' — MISMATCH'}`];
      if (!rootOk) fail = true;
      if (!secretRow) {
        bits.push('no reveal or reconstruction log, so no secret to check');
      } else {
        const secret = bigOf(secretRow.args.secret);
        const ok = same(secretCommitOf(round, anchor, secret), str(c.args.secretCommit));
        if (!ok) fail = true;
        bits.push(`the ${secretRow.name === 'AnchorRevealed' ? 'revealed' : 'reconstructed'} secret hashes to the committed secretCommit${ok ? '' : ' — MISMATCH'}`);
        if (posts.length >= T) {
          const interp = checkInterpolation(posts.map((p) => Number(p.args.seat)), posts.map((p) => bigOf(p.args.y)), secret);
          if (!interp) fail = true;
          bits.push(`${posts.length} posted keeper shares re-interpolate to it${interp ? '' : ' — MISMATCH'}`);
        } else if (posts.length > 0) {
          bits.push(`${posts.length} posted keeper share${posts.length === 1 ? '' : 's'} (below T=${T}, not enough to re-interpolate)`);
        } else {
          bits.push('no SharePosted log — the anchor revealed its own secret, so there are no keeper shares to re-interpolate');
        }
      }
      parts.push(`anchor ${shortHash(anchor)}: ${bits.join('; ')}`);
    }
    steps[2] = { verdict: fail ? 'fail' : 'pass', text: `${parts.join('. ')}. On chain anchorsIncluded=${view.anchorsIncluded}.` };
  }

  /* ---- step 4: envelope root -------------------------------------- */
  const envelopes = of('EnvelopeSealed');
  if (aCommits.length === 0) {
    steps[3] = { verdict: 'info', text: `No anchor committed in round ${round}, so there is no envelope root to check.` };
  } else if (envelopes.length === 0) {
    steps[3] = {
      verdict: 'info',
      text: `No EnvelopeSealed log in ${range} — no envelope bytes were sealed for round ${round}, so the committed envelopesRoot has nothing to hash against.`,
    };
  } else {
    const parts: string[] = [];
    let fail = false;
    for (const c of aCommits) {
      const anchor = addrOf(c.args.anchor);
      const mine = envelopes.filter((e) => same(addrOf(e.args.anchor), anchor));
      const slots = new Array<string>(N).fill('0x');
      for (const e of mine) slots[Number(e.args.seat) - 1] = str(e.args.envelope);
      const root = packedKeccak(slots.map((s) => (s === '0x' ? keccak256('0x') : keccak256(asHex(s)))));
      const ok = same(root, str(c.args.envelopesRoot));
      if (!ok) fail = true;
      parts.push(`${mine.length}/${N} envelope${mine.length === 1 ? '' : 's'} sealed for ${shortHash(anchor)} hash${ok ? '' : ' do NOT hash'} to the committed envelopesRoot`);
    }
    steps[3] = { verdict: fail ? 'fail' : 'pass', text: `${parts.join('; ')} (one keccak per seat, packed — contracts/src/Astragal.sol _checkEnvelopes).` };
  }

  /* ---- step 5: acks ----------------------------------------------- */
  // certifiedMask is not the OR of the acking anchors' masks: _closeAcks
  // (Astragal.sol:719) certifies an anchor only when its own ackedMask has
  // at least A distinct acking seats, and sets that anchor's index bit.
  // So the per-anchor seat counts are rebuilt from the Acked logs first.
  const acked = of('Acked');
  const closed = of('AcksClosed');
  const popcount = (x: number) => [0, 1, 2, 3, 4, 5, 6, 7].filter((i) => (x >> i) & 1).length;
  const anchorByIndex = new Map<number, string>();
  for (const c of aCommits) anchorByIndex.set(Number(c.args.index), addrOf(c.args.anchor).toLowerCase());
  if (acked.length === 0) {
    steps[4] = {
      verdict: 'info',
      text: `No Acked log in ${range} — round ${round} has no ack set to count.`,
    };
  } else {
    const seatsByAnchor = new Map<string, number>();
    for (const a of acked) {
      const anchorMask = Number(a.args.anchorMask);
      const seatBit = 1 << Number(a.args.seat);
      for (let i = 0; i < 8; i++) {
        if (((anchorMask >> i) & 1) === 0) continue;
        const anchor = anchorByIndex.get(i);
        if (!anchor) continue;
        seatsByAnchor.set(anchor, (seatsByAnchor.get(anchor) ?? 0) | seatBit);
      }
    }
    const certifiedNow = new Set<string>();
    const detail: string[] = [];
    for (const [anchor, mask] of seatsByAnchor) {
      const seats = popcount(mask);
      if (seats >= A) certifiedNow.add(anchor);
      detail.push(`${shortHash(anchor)} ${seats}/${A} acking seats`);
    }
    const cert = closed[0] ? Number(closed[0].args.certifiedMask) : null;
    const certifiedChain = new Set<string>();
    if (cert !== null) {
      for (let i = 0; i < 8; i++) {
        if (((cert >> i) & 1) === 0) continue;
        const anchor = anchorByIndex.get(i);
        if (anchor) certifiedChain.add(anchor);
      }
    }
    const sameSet =
      cert !== null &&
      certifiedNow.size === certifiedChain.size &&
      [...certifiedNow].every((anchor) => certifiedChain.has(anchor));
    steps[4] = {
      verdict: cert === null ? 'info' : sameSet ? 'pass' : 'fail',
      text:
        `${acked.length} Acked log${acked.length === 1 ? '' : 's'} in ${range} (seats ` +
        `${[...new Set(acked.map((a) => Number(a.args.seat)))].join(', ')}) — per anchor: ${detail.join(', ') || 'none'}. ` +
        (cert === null
          ? 'No AcksClosed log, so there is no certified set to compare with yet.'
          : `By the A=${A} rule ${certifiedNow.size} anchor${certifiedNow.size === 1 ? ' is' : 's are'} certified; ` +
            `AcksClosed certifiedMask ${cert === 0 ? 'has no bit set' : `sets ${certifiedChain.size} anchor bit${certifiedChain.size === 1 ? '' : 's'}`}` +
            `${sameSet ? ' — equal' : ' — does NOT equal the recomputed set'}`) +
        `.`,
    };
  }

  /* ---- step 6: XOR value ------------------------------------------ */
  const terms: string[] = [];
  const seen = new Set<string>();
  for (const r of gReveals) {
    const d = addrOf(r.args.guest);
    if (seen.has(d.toLowerCase())) continue;
    seen.add(d.toLowerCase());
    terms.push(termOf(round, d, bigOf(r.args.secret)));
  }
  for (const r of [...aReveals, ...aRecons]) {
    const d = addrOf(r.args.anchor);
    if (seen.has(d.toLowerCase())) continue;
    seen.add(d.toLowerCase());
    terms.push(termOf(round, d, bigOf(r.args.secret)));
  }
  let accNum = 0n;
  for (const t of terms) accNum ^= BigInt(t);
  const acc = `0x${accNum.toString(16).padStart(64, '0')}`;
  const value = valueOf(round, acc, view.anchorsIncluded, view.guestsIncluded);
  const accOk = same(acc, view.acc);
  const valueOk = same(value, view.value);
  const finalized = of('RoundFinalized')[0];
  const logValue = finalized ? str(finalized.args.value) : null;
  const logOk = logValue === null ? null : same(logValue, value);
  const STATUS_NAME: Record<number, string> = { 0: 'None', 1: 'Open', 2: 'Finalized', 3: 'Failed' };
  const statusName = STATUS_NAME[view.status] ?? `status ${view.status}`;
  const termsText =
    `XOR of ${terms.length} revealed term${terms.length === 1 ? '' : 's'} (${gReveals.length} guest, ` +
    `${new Set([...aReveals, ...aRecons].map((r) => addrOf(r.args.anchor).toLowerCase())).size} anchor) = ${shortHash(acc)} — ` +
    `${accOk ? 'equals' : 'does NOT equal'} the on-chain acc ${shortHash(view.acc)}`;
  if (view.status !== 2) {
    // The core writes `value` only at finalize (RoundFinalized), so a round
    // that is still Open or ended Failed has no value to compare — neither
    // PASS nor FAIL is honest there.
    steps[5] = {
      verdict: 'info',
      text:
        `Round ${round} is ${statusName}, not finalized — no value is set until the round finalizes, so the on-chain ` +
        `value ${shortHash(view.value)} is not compared. acc so far: ${termsText}.`,
    };
  } else {
    steps[5] = {
      verdict: accOk && valueOk && logOk !== false ? 'pass' : 'fail',
      text:
      `XOR of ${terms.length} revealed term${terms.length === 1 ? '' : 's'} (${gReveals.length} guest, ${new Set([...aReveals, ...aRecons].map((r) => addrOf(r.args.anchor).toLowerCase())).size} anchor) ` +
      `= ${shortHash(acc)} — ${accOk ? 'equals' : 'does NOT equal'} the on-chain acc ${shortHash(view.acc)}; ` +
        `valueOf(acc, anchorsIncluded=${view.anchorsIncluded}, guestsIncluded=${view.guestsIncluded}) = ${shortHash(value)} — ` +
        `${valueOk ? 'equals' : 'does NOT equal'} the on-chain value ${shortHash(view.value)}` +
        (logValue === null
          ? '; no RoundFinalized log in this range.'
          : `; the RoundFinalized log carries ${shortHash(logValue)}${logOk ? ' — equal' : ' — NOT equal'}.`),
    };
  }

  return { round, view, fromBlock: view.openBlock, toBlock, counts, steps };
}
