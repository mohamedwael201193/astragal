// Attack lab runner — A19: the DOCK-1 A/B fault/control pair (Spec 2.17).
//
//   node contracts/lab/attacks.mjs A19 --instance lab|live --secrets-dir <dir>
//       [--lab-secret 0x...] [--check] [--astragal 0x..] [--registry 0x..]
//
// Runs the SAME pair the Foundry test proves (contracts/test/attack/
// AbPair.t.sol) against a LIVE deployment: fault round F (anchor X aborts,
// three keepers post shares, reconstruct includes X's term, 10% penalty)
// then control round C (the same anchor X reveals normally). Both rounds'
// values are checked against the independent recomputation (proto
// recompute.mjs: treatment == recompute != drop), and the pair verdict
// (X included in both, values differ) is written to frontend/src/data/lab.json
// for reverify R3/R13 (every row carries its txHash + status).
//
// SECRETS: <dir>/anchor.json, guest.json, keeper-1..5.json, each
// {secp, pqcSecret, kemSeed}. Only the seats whose file exists are driven;
// other keepers' acks are WAITED for, never faked. The anchor's secret is
// FRESH per round on LIVE. --lab-secret forces the SAME secret in both
// rounds (LAB-only byte check: reconstructed == revealed); LIVE +
// --lab-secret is refused (exit 1).
//
// WINDOWS: every driven account needs its own live EVM window with enough
// txs remaining (open one first with `node ops/window.mjs --sender <qor1>
// --blocks 17280 --txs 100 --max-value-qor 2`). The runner checks each
// window up front and refuses with the exact shortfall.
//   Per-pair tx counts: anchor 11 (openRound x2, commitAnchor x2,
//   revealAnchor x1, closeAcks x2, finalize x2, settleAnchor x2),
//   guest 4, each keeper 3 (ack x2, postShare x1) + reconstruct x1 for one.
//
// ADDRESSES: contracts/deployments/diana.json (if it exists), else
// --astragal/--registry, else ASTRAGAL_LIVE/LAB + REGISTRY_LIVE/LAB env.
// ABIs are the scaffold (backend/src/abi/*.mjs) until the freeze (gate 2.G).
// Proto is the canonical packages/proto/src (digests/shamir/recompute).
//
// NOTE (2026-11-29): keeper/lib/chain.mjs `toQor1` computes an INVALID
// bech32 checksum (hrp expansion omits the low parts), so this file uses
// the SDK's hexToBech32 for every qor1 conversion (KEM fetch, window
// check). The keeper/anchor daemons are affected by the same bug — flagged
// to the coordinator; do NOT copy toQor1 from there.
import { randomBytes } from 'node:crypto';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { decodeEventLog, encodeAbiParameters } from 'viem';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const require = createRequire(join(ROOT, 'contracts', 'package.json'));
const { hexToBech32, fetchEvmWindow } = require('@qorechain/sdk');

import {
  loadSecrets, accountFromSecrets, walletFromSecrets, publicClient,
  headBlock, gasPrice13, kemKeyOf, spaced, log, sleep,
} from '../../keeper/lib/chain.mjs';
import { sealShare, openShare, kemKeyHash } from '../../keeper/lib/seal.mjs';
import { ASTRAGAL_ABI, VIEWS_ABI } from '../../backend/src/abi/astragal.mjs';
import { REGISTRY_ABI } from '../../backend/src/abi/others.mjs';
import {
  secretCommit, shareCommit, sharesRoot, envelopesRoot, guestDigest,
  anchorDigest, ackDigest, term, pqMessage,
} from '../../packages/proto/src/digests.mjs';
import { P, evalAt, interpolateAtZero, checkInterpolation } from '../../packages/proto/src/shamir.mjs';
import { abArms, abPair } from '../../packages/proto/src/recompute.mjs';

const CHAIN_ID = 9800;
const T = 3;
const N = 5;
const A = 4; // certification threshold (ackedMask popcount)
const GAS = {
  // Aligned with backend/src/config.mjs GAS_* (2026-11-29): the runner
  // carried STALE limits — revealGuest 66,000 reverted OUT OF GAS live
  // in the first A/B fault round (round 6, tx 0x9346d33a…, gasUsed ==
  // limit), the same round-4 incident that forced GAS_REVEAL 66k -> 300k
  // in the backend + guest-bot. Diana floors gasUsed at 50% of the limit,
  // so unused gas is NOT refunded below the floor: a loose limit is
  // charged, not free. reconstruct was 500,000 and both live reconstructs
  // (round 9 tx 0x41309afe…, round 12 tx 0x7becfc4b…) were charged exactly
  // the floor, 250,000 gas (0.0365625 QOR each). True cost measured
  // 2026-11-29 (Builder 1 #7): eth_estimateGas at block 10958601, the
  // parent block of the round-12 reconstruct, returns 80,384 gas
  // (eth_call succeeds there). Halved to 250,000: floor charge 125,000,
  // saving 0.01828125 QOR per reconstruct, 3.1x headroom over the measured
  // cost. Live saving unproven until the next pair run shows a 125,000-gas
  // reconstruct receipt. (The relayer path now also uses 250,000 — Builder
  // 2 #2 raised GAS_RECONSTRUCT 88,000 -> 250,000 the same day; the 9.5%
  // headroom is closed. The relayer audit also raised the matching
  // backend limits — openRound 500,000, commitAnchor 1,000,000,
  // commitGuest 450,000, postShare 100,000 — and the runner follows here
  // because it pays for the same calls at the same measured costs
  // (openRound max 290,903, commitAnchor 608,499, commitGuest 271,812,
  // postShare 63,153; all <50% headroom before). Runner ack stays
  // 319,000: the runner sends acks FROM the keeper (skips _requireSig;
  // binding cost is the 207,420 calldata floor), while the relayer's
  // GAS_ACK is 450,000 because the relayer is not the keeper (+60,242
  // ML-DSA verify, binding cost 267,662). See THREAT_MODEL §4.3.)
  openRound: 500000n, closeAcks: 200000n, finalize: 300000n,
  settleAnchor: 300000n, reconstruct: 250000n,
  commitAnchor: 1000000n, ack: 319000n, postShare: 100000n,
  revealAnchor: 300000n, commitGuest: 450000n, revealGuest: 300000n,
};
const BOND_VIEW_ABI = [
  { type: 'function', name: 'ANCHOR_BOND', stateMutability: 'view', inputs: [], outputs: [{ type: 'uint256' }] },
];

const args = process.argv.slice(2);
const cmd = args[0];
const flag = (n) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : null; };
const has = (n) => args.includes(n);
const fail = (msg) => { log({ event: 'a19-fatal', error: msg }); process.exit(1); };

function randomScalar() {
  for (;;) {
    const v = BigInt(`0x${randomBytes(32).toString('hex')}`);
    if (v < P) return v;
  }
}
const hex256 = (v) => `0x${BigInt(v).toString(16).padStart(64, '0')}`;
const dealShares = (s, seed, t, n) => Array.from({ length: n }, (_, i) => evalAt(s, seed, t, i + 1));

async function signMldsa(secrets, digest) {
  const { mldsa87 } = await import('@qorechain/pqc');
  const seed = Buffer.from(String(secrets.pqcSecret).replace(/^0x/, ''), 'hex');
  const kp = mldsa87.keygen(seed);
  const sig = mldsa87.sign(kp.secretKey, new TextEncoder().encode(pqMessage(digest)));
  kp.secretKey.fill(0);
  return `0x${Buffer.from(sig).toString('hex')}`;
}

async function send(wallet, { address, abi, functionName, fnArgs, value, gas, label }) {
  const hash = await wallet.writeContract({
    address, abi, functionName, args: fnArgs,
    ...(value !== undefined ? { value } : {}),
    gas, gasPrice: await gasPrice13(), type: 'legacy',
  });
  const rc = await publicClient.waitForTransactionReceipt({ hash });
  const status = rc.status === 'success' ? 1 : 0;
  const row = { label, txHash: hash, status, block: Number(rc.blockNumber) };
  log({ event: 'a19-tx', ...row });
  if (status === 0) throw new Error(`${label} reverted: ${hash} (block ${rc.blockNumber})`);
  return { hash, receipt: rc, row };
}

function eventFromReceipt(rc, name) {
  for (const l of rc.logs) {
    try {
      const d = decodeEventLog({ abi: ASTRAGAL_ABI, data: l.data, topics: l.topics });
      if (d.eventName === name) return d.args;
    } catch { /* not an Astragal event */ }
  }
  return null;
}

async function waitUntilBlock(target, what) {
  for (;;) {
    const head = await headBlock();
    if (head >= target) return head;
    log({ event: 'a19-wait', what, head, target });
    await sleep(3000);
  }
}

async function resolveAddresses(instance) {
  let file = null;
  try { file = JSON.parse(await readFile(join(ROOT, 'contracts', 'deployments', 'diana.json'), 'utf8')); } catch { /* not deployed yet */ }
  const fromFile = file?.[instance] ?? {};
  const contracts = fromFile.contracts ?? {};
  const astragal = (flag('--astragal') ?? fromFile.astragal ?? contracts.Astragal?.address ?? process.env[`ASTRAGAL_${instance.toUpperCase()}`] ?? '').toLowerCase();
  const registry = (flag('--registry') ?? fromFile.registry ?? contracts.KeeperRegistry?.address ?? process.env[`REGISTRY_${instance.toUpperCase()}`] ?? '').toLowerCase();
  // Digest/view reads live on AstragalViews, NOT the core (frozen ABI
  // split, gate 2.G): digestGuest/digestAnchor/digestAck, timing,
  // anchorOf, sharePosted, randomness must all read from Views.
  const views = (flag('--views') ?? fromFile.views ?? contracts.AstragalViews?.address ?? process.env[`VIEWS_${instance.toUpperCase()}`] ?? '').toLowerCase();
  if (!astragal || !registry) {
    fail(`no deployment addresses: set --astragal/--registry, or contracts/deployments/diana.json, or ASTRAGAL_${instance.toUpperCase()}/REGISTRY_${instance.toUpperCase()} env (Phase 6 has not landed yet)`);
  }
  if (!views) {
    fail(`no Views address: set --views, or contracts/deployments/diana.json contracts.AstragalViews, or VIEWS_${instance.toUpperCase()} env`);
  }
  return { astragal, registry, views };
}

async function loadSecretsDir(dir) {
  const read = async (name) => {
    try { return await loadSecrets(join(dir, name)); } catch { return null; }
  };
  const anchor = await read('anchor.json');
  const guest = await read('guest.json');
  const keepers = {};
  for (let seat = 1; seat <= N; seat++) {
    const s = await read(`keeper-${seat}.json`);
    if (s) keepers[seat] = s;
  }
  if (!anchor) fail(`missing ${dir}/anchor.json`);
  if (!guest) fail(`missing ${dir}/guest.json`);
  if (Object.keys(keepers).length < T) {
    fail(`need >= ${T} keeper files in ${dir} (have ${Object.keys(keepers).length}); the fault round needs ${T} shares posted`);
  }
  return { anchor, guest, keepers };
}

/// @notice Check each driven account's EVM window; refuse with the shortfall.
async function checkWindows(needed) {
  for (const [who, { address, txs }] of Object.entries(needed)) {
    let w = null;
    try { w = await fetchEvmWindow({ rest: 'https://api-testnet.qore.host', address: hexToBech32(address, 'qor') }); } catch { /* no window */ }
    // SDK returns camelCase (remainingTxs); accept snake_case too.
    const remaining = Number(w?.remainingTxs ?? w?.remaining_txs ?? 0);
    const live = w?.live && remaining >= txs;
    if (!live) {
      fail(`${who} ${address} has no live window with >= ${txs} txs remaining ` +
        `(live=${Boolean(w?.live)}, remaining=${remaining}) — open one: ` +
        `node ops/window.mjs --sender ${hexToBech32(address, 'qor')} --blocks 17280 --txs 100 --max-value-qor 2`);
    }
    log({ event: 'a19-window-ok', who, remainingTxs: remaining });
  }
}

/// @notice Read the committee for `epoch`: occupied seats + their KEM pins.
async function committee(registry, epoch) {
  const seats = [];
  for (let seat = 1; seat <= N; seat++) {
    const [keeper, kemHash] = await spaced(() => publicClient.readContract({
      address: registry, abi: REGISTRY_ABI, functionName: 'keeperAt', args: [BigInt(epoch), seat],
    }));
    if (keeper && keeper !== '0x0000000000000000000000000000000000000000') seats.push({ seat, keeper, kemHash });
  }
  return seats;
}

async function main() {
  if (cmd !== 'A19') fail('usage: node contracts/lab/attacks.mjs A19 --instance lab|live --secrets-dir <dir> [--lab-secret 0x...] [--check]');
  const instance = flag('--instance') ?? 'lab';
  if (!['lab', 'live'].includes(instance)) fail('--instance must be lab|live');
  const labSecret = flag('--lab-secret');
  if (labSecret && instance === 'live') fail('LIVE + --lab-secret is refused: secret reuse is LAB-only (Spec 2.17)');
  const secretsDir = flag('--secrets-dir') ?? fail('set --secrets-dir <dir>');
  const { astragal, registry, views } = await resolveAddresses(instance);
  const ASTRAGAL = { address: astragal, abi: ASTRAGAL_ABI };
  const VIEWS = { address: views, abi: VIEWS_ABI };
  const REGISTRY = { address: registry, abi: REGISTRY_ABI };
  const { anchor, guest, keepers } = await loadSecretsDir(secretsDir);
  const anchorAcct = accountFromSecrets(anchor);
  const guestAcct = accountFromSecrets(guest);
  const anchorWallet = walletFromSecrets(anchor);
  const guestWallet = walletFromSecrets(guest);
  const keeperAccts = Object.fromEntries(Object.entries(keepers).map(([s, sec]) => [s, accountFromSecrets(sec)]));
  const keeperWallets = Object.fromEntries(Object.entries(keepers).map(([s, sec]) => [s, walletFromSecrets(sec)]));

  const rows = [];
  const record = (r) => rows.push(r);

  // ---- pre-flight: committee + bond + windows ----
  const head0 = await headBlock();
  let epoch = Number(await spaced(() => publicClient.readContract({ ...REGISTRY, functionName: 'epochOf', args: [BigInt(head0)] })));
  let occupied = await committee(registry, epoch);
  if (occupied.length < A) fail(`committee has ${occupied.length} occupied seats, need >= ${A} to open a round (claim seats first)`);
  // Epoch room: openRound reverts EpochEnding() when cur + 230 (one round)
  // passes epochEnd. A pair needs ~2x230 + margin, so if this epoch lacks
  // room, WAIT for the next epoch and re-read epoch + committee instead of
  // burning reverted openRound txs. (2026-11-29: two reverted openRounds at
  // 10955424 + 10955512, epochEnd(2) = 10955615; epochs are 2400 blocks.)
  const ROUND_LEN = 230;
  const pairNeed = 2 * ROUND_LEN + 60;
  let epochEnd = Number(await spaced(() => publicClient.readContract({ ...REGISTRY, functionName: 'epochEnd', args: [BigInt(epoch)] })));
  if ((await headBlock()) + pairNeed > epochEnd) {
    log({ event: 'a19-wait-epoch', epoch, epochEnd, need: pairNeed });
    await waitUntilBlock(epochEnd + 1, 'next-epoch');
    const head1 = await headBlock();
    epoch = Number(await spaced(() => publicClient.readContract({ ...REGISTRY, functionName: 'epochOf', args: [BigInt(head1)] })));
    occupied = await committee(registry, epoch);
    if (occupied.length < A) fail(`committee has ${occupied.length} occupied seats in epoch ${epoch}, need >= ${A} to open a round`);
    epochEnd = Number(await spaced(() => publicClient.readContract({ ...REGISTRY, functionName: 'epochEnd', args: [BigInt(epoch)] })));
    log({ event: 'a19-epoch', epoch, epochEnd, occupied: occupied.length });
  }
  const bond = await spaced(() => publicClient.readContract({ address: astragal, abi: BOND_VIEW_ABI, functionName: 'ANCHOR_BOND' }));
  log({ event: 'a19-preflight', instance, astragal, registry, epoch, occupied: occupied.length, bondWei: bond.toString() });

  // Window needs per account for the whole pair (2 rounds). The --check
  // readiness run below does NOT need windows, so this runs after it.
  const needed = {
    anchor: { address: anchorAcct.address, txs: 12 },
    guest: { address: guestAcct.address, txs: 4 },
  };
  for (const [s, acct] of Object.entries(keeperAccts)) needed[`keeper-${s}`] = { address: acct.address, txs: 3 };

  if (has('--check')) {
    // Read-only readiness: digests match the on-chain views for a sample.
    const sampleDeadline = head0 + 60;
    const sampleCommit = secretCommit(CHAIN_ID, astragal, 1, guestAcct.address, 1111n);
    const localGuest = guestDigest(CHAIN_ID, astragal, 1, guestAcct.address, sampleCommit, sampleDeadline);
    const onchainGuest = await spaced(() => publicClient.readContract({
      ...VIEWS, functionName: 'digestGuest',
      args: [1n, guestAcct.address, sampleCommit, BigInt(sampleDeadline)],
    }));
    const digestMatch = localGuest.toLowerCase() === onchainGuest.toLowerCase();
    // KEM pin check for every occupied seat.
    let kemOk = true;
    for (const { seat, keeper, kemHash } of occupied) {
      const kem = await kemKeyOf(hexToBech32(keeper, 'qor'));
      if (!kem || kemKeyHash(kem).toLowerCase() !== kemHash.toLowerCase()) { kemOk = false; log({ event: 'a19-check-kem-fail', seat, keeper }); }
    }
    console.log(JSON.stringify({
      check: 'A19', instance, ready: digestMatch && kemOk,
      digestGuestMatch: digestMatch, kemPinsOk: kemOk,
      occupied: occupied.length, drivenKeepers: Object.keys(keepers).length,
      anchor: anchorAcct.address, guest: guestAcct.address,
    }, null, 2));
    process.exit(digestMatch && kemOk ? 0 : 1);
  }

  await checkWindows(needed);

  // ---- per-round driver ----
  const runRound = async (arm, xSecret, seed) => {
    const { receipt: openRc, row: openRow } = await send(anchorWallet, {
      address: astragal, abi: ASTRAGAL_ABI, functionName: 'openRound', fnArgs: [],
      gas: GAS.openRound, label: `${arm}:openRound`,
    });
    record(openRow);
    const opened = eventFromReceipt(openRc, 'RoundOpened');
    const r = Number(opened.round);
    const [openBlock, commitEnd, ackEnd, revealEnd, reconEnd] = (await spaced(() => publicClient.readContract({
      ...VIEWS, functionName: 'timing', args: [BigInt(r)],
    }))).map(Number);
    log({ event: 'a19-round-opened', arm, round: r, openBlock, commitEnd, ackEnd, revealEnd, reconEnd });

    // Anchor dealing (fresh secret per round on LIVE; --lab-secret reuses).
    const s = xSecret;
    const shares = dealShares(s, seed, T, N);
    const shareCommits = shares.map((y, i) => shareCommit(CHAIN_ID, astragal, r, anchorAcct.address, i + 1, y));
    const sharesRootV = sharesRoot(shareCommits);
    const envelopes = Array(N).fill('0x');
    for (const { seat, keeper, kemHash } of occupied) {
      const kem = await kemKeyOf(hexToBech32(keeper, 'qor'));
      if (!kem) fail(`${arm}: no KEM key on chain for seat ${seat} (${keeper})`);
      if (kemKeyHash(kem).toLowerCase() !== kemHash.toLowerCase()) fail(`${arm}: KEM pin mismatch for seat ${seat}`);
      const plaintext = encodeAbiParameters(
        [{ type: 'uint8' }, { type: 'uint64' }, { type: 'address' }, { type: 'uint8' }, { type: 'uint256' }],
        [1, BigInt(r), anchorAcct.address, seat, shares[seat - 1]],
      );
      envelopes[seat - 1] = await sealShare({ plaintext, mlkemPublicKey: kem });
    }
    const envelopesRootV = envelopesRoot(envelopes);
    const sc = secretCommit(CHAIN_ID, astragal, r, anchorAcct.address, s);
    const head = await headBlock();
    const deadline = head + 60;
    const digest = anchorDigest(CHAIN_ID, astragal, r, anchorAcct.address, sc, sharesRootV, envelopesRootV, anchorAcct.address, bond, deadline);
    const onchain = await spaced(() => publicClient.readContract({
      ...VIEWS, functionName: 'digestAnchor',
      args: [BigInt(r), anchorAcct.address, sc, sharesRootV, envelopesRootV, anchorAcct.address, BigInt(deadline)],
    }));
    if (digest.toLowerCase() !== onchain.toLowerCase()) fail(`${arm}: anchor digest mismatch — refusing to commit`);
    const sig = await signMldsa(anchor, digest);
    const { row: commitRow } = await send(anchorWallet, {
      address: astragal, abi: ASTRAGAL_ABI, functionName: 'commitAnchor',
      fnArgs: [BigInt(r), anchorAcct.address, sc, shareCommits, envelopesRootV, anchorAcct.address, BigInt(deadline), sig, envelopes],
      value: bond, gas: GAS.commitAnchor, label: `${arm}:commitAnchor`,
    });
    record(commitRow);

    // Guest commit.
    const gSecret = randomScalar();
    const gCommit = secretCommit(CHAIN_ID, astragal, r, guestAcct.address, gSecret);
    const gDeadline = (await headBlock()) + 60;
    const gDigest = guestDigest(CHAIN_ID, astragal, r, guestAcct.address, gCommit, gDeadline);
    const gOnchain = await spaced(() => publicClient.readContract({
      ...VIEWS, functionName: 'digestGuest',
      args: [BigInt(r), guestAcct.address, gCommit, BigInt(gDeadline)],
    }));
    if (gDigest.toLowerCase() !== gOnchain.toLowerCase()) fail(`${arm}: guest digest mismatch — refusing to commit`);
    const gSig = await signMldsa(guest, gDigest);
    const { row: gCommitRow } = await send(guestWallet, {
      address: astragal, abi: ASTRAGAL_ABI, functionName: 'commitGuest',
      fnArgs: [BigInt(r), guestAcct.address, gCommit, BigInt(gDeadline), gSig],
      gas: GAS.commitGuest, label: `${arm}:commitGuest`,
    });
    record(gCommitRow);

    // Guest reveal in [commitEnd, ackEnd).
    await waitUntilBlock(commitEnd, `${arm}:guest-reveal-window`);
    const { row: gRevealRow } = await send(guestWallet, {
      address: astragal, abi: ASTRAGAL_ABI, functionName: 'revealGuest',
      fnArgs: [BigInt(r), guestAcct.address, gSecret],
      gas: GAS.revealGuest, label: `${arm}:revealGuest`,
    });
    record(gRevealRow);

    // Keeper acks (only driven seats; others are waited for, never faked).
    // Payloads are prepared sequentially (reads + local crypto), then all
    // ack txs are sent in parallel — the LAB ack window is only 8 blocks.
    const myShares = {}; // seat -> y, for the recon phase
    const ackJobs = [];
    for (const [seatStr, sec] of Object.entries(keepers)) {
      const seat = Number(seatStr);
      const kAcct = keeperAccts[seatStr];
      const kWallet = keeperWallets[seatStr];
      const envLogs = await spaced(() => publicClient.getLogs({
        address: astragal, fromBlock: BigInt(openBlock), toBlock: 'latest',
      }));
      const env = envLogs.map((x) => { try { return decodeEventLog({ abi: ASTRAGAL_ABI, data: x.data, topics: x.topics }); } catch { return null; } })
        .find((d) => d?.eventName === 'EnvelopeSealed' && Number(d.args.r) === r && d.args.anchor.toLowerCase() === anchorAcct.address.toLowerCase() && Number(d.args.seat) === seat);
      if (!env) { log({ event: 'a19-no-envelope', arm, round: r, seat }); continue; }
      let y;
      try {
        const pt = await openShare({ envelope: env.args.envelope, kemSeed: sec.kemSeed });
        const bytes = Buffer.from(pt.slice(2), 'hex');
        if (bytes.length !== 160 || bytes[31] !== 1) continue;
        if (Number(bytes.readBigUInt64BE(56)) !== r) continue;
        if (`0x${bytes.subarray(76, 96).toString('hex')}`.toLowerCase() !== anchorAcct.address.toLowerCase()) continue;
        if (bytes[127] !== seat) continue;
        y = BigInt(`0x${bytes.subarray(128).toString('hex')}`);
      } catch { continue; }
      const expect = shareCommit(CHAIN_ID, astragal, r, anchorAcct.address, seat, y);
      if (expect.toLowerCase() !== shareCommits[seat - 1].toLowerCase()) { log({ event: 'a19-share-commit-mismatch', arm, round: r, seat }); continue; }
      myShares[seat] = y;
      const mask = 1; // X is the only anchor (index 0)
      const aDeadline = (await headBlock()) + 30;
      const aDigest = ackDigest(CHAIN_ID, astragal, r, seat, kAcct.address, mask, aDeadline);
      const aOnchain = await spaced(() => publicClient.readContract({
        ...VIEWS, functionName: 'digestAck',
        args: [BigInt(r), seat, kAcct.address, mask, BigInt(aDeadline)],
      }));
      if (aDigest.toLowerCase() !== aOnchain.toLowerCase()) { log({ event: 'a19-ack-digest-mismatch-refuse', arm, round: r, seat }); continue; }
      const aSig = await signMldsa(sec, aDigest);
      ackJobs.push({
        wallet: kWallet, seat,
        fnArgs: [BigInt(r), seat, mask, BigInt(aDeadline), aSig],
      });
    }
    const ackResults = await Promise.all(ackJobs.map((j) => send(j.wallet, {
      address: astragal, abi: ASTRAGAL_ABI, functionName: 'ack',
      fnArgs: j.fnArgs, gas: GAS.ack, label: `${arm}:ack:seat${j.seat}`,
    })));
    for (const { row } of ackResults) record(row);

    // Close acks at ackEnd; X must be Certified (state 2).
    await waitUntilBlock(ackEnd, `${arm}:closeAcks`);
    const { row: closeRow } = await send(anchorWallet, {
      address: astragal, abi: ASTRAGAL_ABI, functionName: 'closeAcks',
      fnArgs: [BigInt(r)], gas: GAS.closeAcks, label: `${arm}:closeAcks`,
    });
    record(closeRow);
    // anchorOf returns 8 SEPARATE values (frozen AstragalViews ABI), so
    // viem hands back an array — `.state` is undefined. State is output
    // [7]. And Certified is 2, not 3: AnchorState enum
    // (IAstragal.sol:20-28) is None 0, Committed 1, Certified 2,
    // Uncertified 3, Revealed 4, Reconstructed 5, Fraud 6, Excluded 7.
    // The old check (state !== 3) killed fault round 8 live even though
    // closeAcks had certified the anchor (ackedMask 15, state 2).
    const anchorState = await spaced(() => publicClient.readContract({
      ...VIEWS, functionName: 'anchorOf', args: [BigInt(r), anchorAcct.address],
    }));
    const anchorStateNum = Number(anchorState[7] ?? anchorState.state);
    if (anchorStateNum !== 2) {
      fail(`${arm}: anchor X not Certified after closeAcks (state=${anchorStateNum}) — waited-for acks never arrived; refusing to proceed`);
    }

    let xSecretFromEvent;
    if (arm === 'fault') {
      // X never reveals. Driven keepers post shares in [revealEnd, reconEnd).
      await waitUntilBlock(revealEnd, `${arm}:postShare-window`);
      const shareResults = await Promise.all(Object.entries(myShares).map(([seatStr, y]) => send(keeperWallets[seatStr], {
        address: astragal, abi: ASTRAGAL_ABI, functionName: 'postShare',
        fnArgs: [BigInt(r), anchorAcct.address, Number(seatStr), y, shareCommits],
        gas: GAS.postShare, label: `${arm}:postShare:seat${seatStr}`,
      })));
      for (const { row } of shareResults) record(row);
      // Wait for >= T shares on chain (driven + any outside keepers).
      let posted = [];
      for (;;) {
        posted = [];
        for (let seat = 1; seat <= N; seat++) {
          const [ok, y] = await spaced(() => publicClient.readContract({
            ...VIEWS, functionName: 'sharePosted', args: [BigInt(r), anchorAcct.address, seat],
          }));
          if (ok) posted.push({ seat, y });
        }
        if (posted.length >= T) break;
        if ((await headBlock()) >= reconEnd) fail(`${arm}: only ${posted.length} shares posted by reconEnd (need ${T})`);
        await sleep(3000);
      }
      const xs = posted.slice(0, T).map((p) => p.seat);
      const ys = posted.slice(0, T).map((p) => p.y);
      const sClaim = interpolateAtZero(xs, ys);
      if (!checkInterpolation(xs, ys, sClaim)) fail(`${arm}: posted shares fail the interpolation check`);
      const { receipt: reconRc, row: reconRow } = await send(anchorWallet, {
        address: astragal, abi: ASTRAGAL_ABI, functionName: 'reconstruct',
        fnArgs: [BigInt(r), anchorAcct.address, xs, sClaim, shareCommits],
        gas: GAS.reconstruct, label: `${arm}:reconstruct`,
      });
      record(reconRow);
      const reconEv = eventFromReceipt(reconRc, 'AnchorReconstructed');
      if (!reconEv) fail(`${arm}: no AnchorReconstructed event in the reconstruct receipt`);
      xSecretFromEvent = BigInt(reconEv.secret);
    } else {
      // Control: X reveals in [ackEnd, revealEnd).
      const { receipt: revRc, row: revRow } = await send(anchorWallet, {
        address: astragal, abi: ASTRAGAL_ABI, functionName: 'revealAnchor',
        fnArgs: [BigInt(r), anchorAcct.address, s, seed, shareCommits],
        gas: GAS.revealAnchor, label: `${arm}:revealAnchor`,
      });
      record(revRow);
      const revEv = eventFromReceipt(revRc, 'AnchorRevealed');
      if (!revEv) fail(`${arm}: no AnchorRevealed event in the reveal receipt`);
      xSecretFromEvent = BigInt(revEv.secret);
    }

    // Finalize once the reveal window closes, then settle at reconEnd.
    await waitUntilBlock(revealEnd, `${arm}:finalize`);
    const { receipt: finRc, row: finRow } = await send(anchorWallet, {
      address: astragal, abi: ASTRAGAL_ABI, functionName: 'finalize',
      fnArgs: [BigInt(r)], gas: GAS.finalize, label: `${arm}:finalize`,
    });
    record(finRow);
    const finEv = eventFromReceipt(finRc, 'RoundFinalized');
    if (!finEv) fail(`${arm}: no RoundFinalized event in the finalize receipt`);
    const [value] = await spaced(() => publicClient.readContract({
      ...VIEWS, functionName: 'randomness', args: [BigInt(r)],
    }));
    if (value.toLowerCase() !== finEv.value.toLowerCase()) fail(`${arm}: randomness() != RoundFinalized value`);
    await waitUntilBlock(reconEnd, `${arm}:settleAnchor`);
    const { row: settleRow } = await send(anchorWallet, {
      address: astragal, abi: ASTRAGAL_ABI, functionName: 'settleAnchor',
      fnArgs: [BigInt(r), anchorAcct.address], gas: GAS.settleAnchor, label: `${arm}:settleAnchor`,
    });
    record(settleRow);

    // Settlement is PULL-based: settleApply only credits _claimable, it
    // does not transfer. The live pair (rounds 9/11) left 0.38 QOR of
    // refunds unclaimed until a manual withdraw() pulled them (tx
    // 0x1b7eb33b...); the runner now withdraws right after settling so
    // the bond actually returns to the anchor account.
    const { row: withdrawRow } = await send(anchorWallet, {
      address: astragal, abi: ASTRAGAL_ABI, functionName: 'withdraw',
      fnArgs: [], gas: 100000n, label: `${arm}:withdraw`,
    });
    record(withdrawRow);

    // Independent recomputation (three-arm check, labelled as such).
    const terms = [term(r, anchorAcct.address, xSecretFromEvent), term(r, guestAcct.address, gSecret)];
    const arms = abArms({
      chainid: CHAIN_ID, core: astragal, r, terms,
      xTerm: terms[0], xKind: 'anchor', value: finEv.value,
      anchorsIncluded: Number(finEv.anchorsIncluded), guestsIncluded: Number(finEv.guestsIncluded),
    });
    log({ event: 'a19-arm-done', arm, round: r, value: finEv.value, ...arms });
    return { round: r, value: finEv.value, xSecret: xSecretFromEvent.toString(), arms, via: arm === 'fault' ? 'reconstructed' : 'revealed' };
  };

  // ---- the pair ----
  const seedF = `0x${randomBytes(32).toString('hex')}`;
  const seedC = `0x${randomBytes(32).toString('hex')}`;
  const secretF = labSecret ? BigInt(labSecret) : randomScalar();
  const secretC = labSecret ? BigInt(labSecret) : randomScalar();
  const fault = await runRound('fault', secretF, seedF);
  const control = await runRound('control', secretC, seedC);
  const pair = abPair({ fault, control, labSecretReuse: Boolean(labSecret) });

  const out = {
    instance, faultRound: fault.round, controlRound: control.round,
    fault, control, pair,
    generatedAt: new Date().toISOString(),
    rows,
  };
  await mkdir(join(ROOT, 'frontend', 'src', 'data'), { recursive: true });
  await writeFile(join(ROOT, 'frontend', 'src', 'data', 'lab.json'), JSON.stringify(out, null, 2));
  log({ event: 'a19-done', instance, faultRound: fault.round, controlRound: control.round, pairOk: pair.ok });
  console.log(JSON.stringify({ faultRound: fault.round, controlRound: control.round, pair }, null, 2));
  process.exit(pair.ok ? 0 : 1);
}
main().catch((e) => { log({ event: 'a19-fatal', error: String(e?.message ?? e).slice(0, 400) }); process.exit(1); });
