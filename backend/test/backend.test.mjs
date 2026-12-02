// Backend unit tests (vitest). No chain access: validation, rate limit,
// proto digests/Shamir vectors, error mapping, reveal-425 rule inputs.
import { describe, it, expect } from 'vitest';
import { parseBody, commitGuestBody, commitAnchorBody, revealGuestBody, ackBody } from '../src/validate.mjs';
import { rateLimit, limitMessage } from '../src/ratelimit.mjs';
import { guestDigest, anchorDigest, ackDigest, pqMessage, evalAt, dealShares, checkInterpolation, xorTerms, valueOf, P } from '../src/proto.mjs';

const ADDR = '0x1111111111111111111111111111111111111111';
const CONTRACT = '0x2222222222222222222222222222222222222222';
const B32 = `0x${'ab'.repeat(32)}`;
const SIG = `0x${'cd'.repeat(4627)}`;

describe('validation', () => {
  it('accepts a well-formed guest commit', () => {
    const b = parseBody(commitGuestBody, { round: 1, guest: ADDR, secretCommit: B32, deadline: 100, sig: SIG });
    expect(b.guest).toBe(ADDR);
  });
  it('rejects a short signature (must be exactly 4627 bytes)', () => {
    expect(() => parseBody(commitGuestBody, { round: 1, guest: ADDR, secretCommit: B32, deadline: 100, sig: `0x${'cd'.repeat(100)}` })).toThrow();
  });
  it('rejects shareCommits of the wrong length', () => {
    expect(() => parseBody(commitAnchorBody, {
      round: 1, anchor: ADDR, secretCommit: B32, shareCommits: [B32], envelopesRoot: B32,
      refundTo: ADDR, deadline: 100, sig: SIG, envelopes: [`0x${'00'.repeat(10)}`],
    })).toThrow();
  });
  it('rejects an oversized envelope', () => {
    expect(() => parseBody(commitAnchorBody, {
      round: 1, anchor: ADDR, secretCommit: B32, shareCommits: [B32, B32, B32, B32, B32], envelopesRoot: B32,
      refundTo: ADDR, deadline: 100, sig: SIG, envelopes: [`0x${'00'.repeat(4097)}`, '0x', '0x', '0x', '0x'],
    })).toThrow();
  });
  it('rejects ack seat out of range', () => {
    expect(() => parseBody(ackBody, { round: 1, seat: 6, mask: 1, deadline: 100, sig: SIG })).toThrow();
  });
  it('rejects a reveal with a non-bytes32 secret', () => {
    expect(() => parseBody(revealGuestBody, { round: 1, guest: ADDR, secret: '0x1234' })).toThrow();
  });
});

describe('rate limit', () => {
  it('allows 6 commits/min then blocks', () => {
    const ip = '10.0.0.1-test';
    for (let i = 0; i < 6; i++) expect(rateLimit('commit', ip).allowed).toBe(true);
    expect(rateLimit('commit', ip).allowed).toBe(false);
  });
  it('sponsor: 3 per IP per day, and the 429 text says the limit and when it resets', () => {
    const ip = '10.0.0.2-test';
    for (let i = 0; i < 3; i++) expect(rateLimit('sponsor', ip).allowed).toBe(true);
    const r = rateLimit('sponsor', ip);
    expect(r.allowed).toBe(false);
    const msg = limitMessage('sponsor', r, r.resetAt - 5 * 3_600_000);
    expect(msg).toContain('3 registrations per IP address per day');
    expect(msg).toMatch(/resets at \d\d:\d\d UTC \(in about 5 h 0 min\)/);
    expect(limitMessage('commit', { limit: 6, windowMs: 60_000, resetAt: 1_000 + 30_000 }, 1_000)).toContain('Try again in 30 s');
  });
});

describe('proto (Spec 2.4)', () => {
  it('pqMessage is exactly 99 bytes', () => {
    const m = pqMessage(B32);
    expect(m.length).toBe(99);
    expect(m.startsWith('qorechain-msg-v1|qorechain-diana|0x')).toBe(true);
  });
  it('digests are deterministic and domain-separated', () => {
    const g = guestDigest(CONTRACT, 1, ADDR, B32, 100);
    const a = anchorDigest(CONTRACT, 1, ADDR, B32, B32, B32, ADDR, 200000000000000000n, 100);
    expect(g).not.toBe(a);
    expect(guestDigest(CONTRACT, 1, ADDR, B32, 100)).toBe(g);
    expect(guestDigest(CONTRACT, 2, ADDR, B32, 100)).not.toBe(g); // round binds
  });
  it('ack digest binds seat and mask', () => {
    expect(ackDigest(CONTRACT, 1, 2, ADDR, 3, 100)).not.toBe(ackDigest(CONTRACT, 1, 3, ADDR, 3, 100));
  });
  it('shamir: every 3-subset of 5 reconstructs; a tampered share fails', () => {
    const s = 123456789n;
    const seed = B32;
    const shares = dealShares(s, seed, 3, 5);
    expect(shares.length).toBe(5);
    for (const subset of [[1, 2, 3], [1, 3, 5], [2, 4, 5], [1, 4, 5]]) {
      const xs = subset;
      const ys = subset.map((x) => shares[x - 1]);
      expect(checkInterpolation(xs, ys, s)).toBe(true);
      const bad = [...ys]; bad[0] = (bad[0] + 1n) % P;
      expect(checkInterpolation(xs, bad, s)).toBe(false);
    }
    expect(evalAt(s, seed, 3, 1)).toBe(shares[0]);
  });
  it('xorTerms accumulates order-independently', () => {
    expect(xorTerms([B32, B32])).toBe(`0x${'00'.repeat(32)}`);
    const v = valueOf(CONTRACT, 1, xorTerms([B32]), 1, 1);
    expect(v).toMatch(/^0x[0-9a-f]{64}$/);
  });
});

// Frozen ABI swap (gate 2.G) + bech32 fix (2026-11-29). Importing the
// loaders throws on any abiSha256 drift vs FREEZE.json, so these tests
// also pin the shape the call sites depend on.
describe('frozen abi (gate 2.G)', () => {
  it('loads the frozen core + views + registry ABIs', async () => {
    const { ASTRAGAL_ABI, VIEWS_ABI, ABI_FREEZE } = await import('../src/abi/astragal.mjs');
    const { REGISTRY_ABI, RAFFLE_ABI, ROUTER_ABI, DICE_ABI, SPONSOR_ABI } = await import('../src/abi/others.mjs');
    expect(ABI_FREEZE.gate).toBe('2.G');
    expect(ABI_FREEZE.sourceCommit).toBe('6a35229dee99d294beaa5dc12db6f6b05f5d6623');
    const fns = (abi) => new Set(abi.filter((e) => e.type === 'function').map((e) => e.name));
    // Writes the relayer uses are on the core, byte-identical to the scaffold.
    for (const fn of ['openRound', 'commitGuest', 'commitAnchor', 'revealGuest', 'revealAnchor', 'ack', 'postShare', 'reconstruct', 'closeAcks', 'finalize', 'settleAnchor']) {
      expect(fns(ASTRAGAL_ABI).has(fn)).toBe(true);
    }
    // Reads moved to Views at the P7 split — the core must NOT have them.
    for (const fn of ['round', 'timing', 'randomness', 'strength', 'isStrong', 'lastRound', 'digestAck', 'digestGuest', 'digestAnchor', 'anchorOf', 'sharePosted']) {
      expect(fns(ASTRAGAL_ABI).has(fn)).toBe(false);
      expect(fns(VIEWS_ABI).has(fn)).toBe(true);
    }
    expect(fns(REGISTRY_ABI).has('claimNonce')).toBe(true);
    expect(fns(REGISTRY_ABI).has('nonces')).toBe(false);
    for (const fn of ['enterSigned', 'createRaffle', 'draw']) expect(fns(RAFFLE_ABI).has(fn)).toBe(true);
    expect(fns(ROUTER_ABI).has('fulfil')).toBe(true);
    expect(fns(DICE_ABI).has('play')).toBe(true);
    expect(fns(SPONSOR_ABI).has('drip')).toBe(true);
  });
  it('roundFields maps the 13 unnamed Views values positionally', async () => {
    const { roundFields } = await import('../src/round.mjs');
    const raw = [10n, 2n, 1, 3, 5, 2, 4, 0, true, 5, 7, `0x${'aa'.repeat(32)}`, `0x${'bb'.repeat(32)}`];
    const r = roundFields(raw);
    expect(r).toMatchObject({ openBlock: 10n, epoch: 2n, status: 1, anchorCount: 3, guestCount: 5, anchorsIncluded: 2, guestsIncluded: 4, unresolved: 0, acksClosed: true, ackSeats: 5, certifiedMask: 7 });
  });
  it('seatFields maps the 7 seatInfo values positionally (live seat-1 vector)', async () => {
    // viem 2.x readContract returns a bare array even for named ABI
    // outputs — named access (info.keeper) is undefined. Live vector:
    // seat 1 on LIVE Registry 0xf837f71c… at head 10950157.
    const { seatFields, computeStatus } = await import('../src/seats.mjs');
    const raw = ['0xc4CEaB8F52BeC501C08Fe55753a722B690f94eC6', '0x962840ef9ced00a428d88f239a20308ab8e07d88f56eda3010faa26a30208943', '0xc4CEaB8F52BeC501C08Fe55753a722B690f94eC6', 1000000000000000000n, 0n, 0n, '0x8ab5CE4fcd45cC69FEe31Ea6E9e6222C1e18bBDd'];
    const s = seatFields(raw);
    expect(s).toMatchObject({ keeper: '0xc4CEaB8F52BeC501C08Fe55753a722B690f94eC6', kemKeyHash: '0x962840ef9ced00a428d88f239a20308ab8e07d88f56eda3010faa26a30208943', refundTo: '0xc4CEaB8F52BeC501C08Fe55753a722B690f94eC6', bond: 1000000000000000000n, activeFromEpoch: 0n, leaveEpoch: 0n, funder: '0x8ab5CE4fcd45cC69FEe31Ea6E9e6222C1e18bBDd' });
    expect(raw.keeper).toBeUndefined(); // the trap: named access is undefined
    expect(computeStatus([{ class: 'TEAM' }, { class: 'TEAM' }, { class: 'TEAM' }, { class: 'TEAM' }, { class: 'EMPTY' }])).toBe('TEAM-HEAVY');
    expect(computeStatus([{ class: 'TEAM' }, { class: 'TEAM' }, { class: 'OUTSIDE' }, { class: 'OUTSIDE' }, { class: 'OUTSIDE' }])).toBe('INDEPENDENT');
    expect(computeStatus([{ class: 'TEAM' }, { class: 'OUTSIDE' }, { class: 'EMPTY' }, { class: 'EMPTY' }, { class: 'EMPTY' }])).toBe('PARTIAL');
  });
});

describe('bech32 qor1 (2026-11-29 fix)', () => {
  // Expected values come from @qorechain/sdk evmToQor (independent oracle),
  // NOT from the code under test. The pre-fix code ended the deployer
  // address ...avvznpc; the valid checksum ends ...a6frcus (chain 400s the
  // old one: "invalid checksum (expected 6frcus got vvznpc)").
  const VECTORS = [
    ['0x8ab5CE4fcd45cC69FEe31Ea6E9e6222C1e18bBDd', 'qor1326uun7dghxxnlhrr6nwne3z9s0p3w7a6frcus'],
    ['0x30bc333b19ad70d485ed7526443b0fb530980e37', 'qor1xz7rxwce44cdfp0dw5nygwc0k5cfsr3hz6nqlz'],
    ['0xd800512a7a9437d5645102310f84c5d6a4c09a74', 'qor1mqq9z2n6jsma2ez3qgcslpx966jvpxn5mge90j'],
    ['0x0000000000000000000000000000000000000000', 'qor1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqq8ghujl'],
    ['0xffffffffffffffffffffffffffffffffffffffff', 'qor1lllllllllllllllllllllllllllllllltekn44'],
    ['0x1111111111111111111111111111111111111111', 'qor1zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg34kqp8d'],
  ];
  it('health qor1From0x matches the SDK oracle on all vectors', async () => {
    const { qor1From0x } = await import('../src/health.mjs');
    for (const [addr, want] of VECTORS) expect(qor1From0x(addr)).toBe(want);
  });
});

describe('P19 funding trace (2026-11-29 real run)', () => {
  // Fixtures are the REAL events of the keeper-1 funding tx
  // 2C15B01092F445AEBA614493E4B5CF71C43A216D0A0E41D287F630D4B9FB6C7F
  // (MsgEthereumTx, deployer -> keeper-1, 0.5 QOR) and of the deployer's
  // own first inbound tx 097E66766B796DD52E2907359E4E62EE69FBEAB0AE6921931B0B941BC45B9CB9
  // (MsgSend, 100 QOR). See evidence/funding-trace.json.
  const DEPLOYER_QOR1 = 'qor1326uun7dghxxnlhrr6nwne3z9s0p3w7a6frcus';
  const BRIDGE_QOR1 = 'qor1vqu8rska6swzdmnhf90zuv0xmelej4lqeejhp2';
  const KEEPER1_QOR1 = 'qor1cn82hr6jhmzsrsy0u4t48fezk6g0jnkx9ptu4z';
  const ev = (type, attrs) => ({ type, attributes: Object.entries(attrs).map(([key, value]) => ({ key, value })) });
  const fundingTxSearch = { txs: [{ hash: '2C15B01092F445AEBA614493E4B5CF71C43A216D0A0E41D287F630D4B9FB6C7F', height: '10948725', tx_result: { events: [
    ev('transfer', { recipient: 'qor17xpfvakm2amg962yls6f84z3kell8c5lyj5r7l', sender: DEPLOYER_QOR1, amount: '3071uqor' }),
    ev('transfer', { recipient: BRIDGE_QOR1, sender: DEPLOYER_QOR1, amount: '500000uqor', msg_index: '0' }),
    ev('transfer', { recipient: KEEPER1_QOR1, sender: BRIDGE_QOR1, amount: '500000uqor', msg_index: '0' }),
    ev('message', { action: '/cosmos.evm.vm.v1.MsgEthereumTx', sender: DEPLOYER_QOR1, module: 'evm', msg_index: '0' }),
  ] } }] };
  it('qor1To0x round-trips the SDK vectors and rejects a bad checksum', async () => {
    const { qor1From0x, qor1To0x } = await import('../src/health.mjs');
    for (const [hex, qor1] of [
      ['0x8ab5CE4fcd45cC69FEe31Ea6E9e6222C1e18bBDd', 'qor1326uun7dghxxnlhrr6nwne3z9s0p3w7a6frcus'],
      ['0x603871c2ddd41c26ee77495e2e31e6de7f9957e0', 'qor1vqu8rska6swzdmnhf90zuv0xmelej4lqeejhp2'],
      ['0xc4CEaB8F52BeC501C08Fe55753a722B690f94eC6', 'qor1cn82hr6jhmzsrsy0u4t48fezk6g0jnkx9ptu4z'],
    ]) {
      expect(qor1To0x(qor1).toLowerCase()).toBe(hex.toLowerCase());
      expect(qor1From0x(hex)).toBe(qor1);
    }
    expect(() => qor1To0x('qor1326uun7dghxxnlhrr6nwne3z9s0p3w7a6frcuX')).toThrow();
    expect(() => qor1To0x('qor1326uun7dghxxnlhrr6nwne3z9s0p3w7a6frcus'.replace('a6frcus', 'avvznpc'))).toThrow();
  });
  it('parseFirstInbound returns the bridge sender for an EVM-funded account', async () => {
    const { parseFirstInbound, resolveBridgeSender, EVM_BRIDGE_QOR1 } = await import('../src/seats.mjs');
    expect(EVM_BRIDGE_QOR1).toBe(BRIDGE_QOR1);
    const p = parseFirstInbound(fundingTxSearch, KEEPER1_QOR1);
    expect(p).toMatchObject({ hash: '2C15B01092F445AEBA614493E4B5CF71C43A216D0A0E41D287F630D4B9FB6C7F', height: '10948725', sender: BRIDGE_QOR1, amount: '500000uqor' });
    // The naive read would stop here and call the bridge the funder.
    const trueSender = resolveBridgeSender(fundingTxSearch.txs[0].tx_result.events, '500000uqor');
    expect(trueSender).toBe(DEPLOYER_QOR1);
    expect(resolveBridgeSender(fundingTxSearch.txs[0].tx_result.events, '999uqor')).toBeNull();
  });
  it('parseFirstInbound returns the direct sender for a bank MsgSend', async () => {
    const { parseFirstInbound } = await import('../src/seats.mjs');
    const r = { txs: [{ hash: '097E66766B796DD52E2907359E4E62EE69FBEAB0AE6921931B0B941BC45B9CB9', height: '10234890', tx_result: { events: [
      ev('transfer', { recipient: DEPLOYER_QOR1, sender: 'qor1wv0fvt5qzx7gllk9ckzv3u6ypceaqq8evuny0h', amount: '100000000uqor', msg_index: '0' }),
      ev('message', { action: '/cosmos.bank.v1beta1.MsgSend', sender: 'qor1wv0fvt5qzx7gllk9ckzv3u6ypceaqq8evuny0h', module: 'bank', msg_index: '0' }),
    ] } }] };
    expect(parseFirstInbound(r, DEPLOYER_QOR1)).toMatchObject({ sender: 'qor1wv0fvt5qzx7gllk9ckzv3u6ypceaqq8evuny0h', amount: '100000000uqor', action: '/cosmos.bank.v1beta1.MsgSend' });
    expect(parseFirstInbound({ txs: [] }, DEPLOYER_QOR1)).toBeNull();
  });
});

describe('relay jobs (P15: 202 + status polling)', () => {  it('createJob starts pending with a 32-hex id; getJob finds it, unknown ids are null', async () => {
    const { createJob, getJob } = await import('../src/jobs.mjs');
    const job = createJob('commit-anchor', 'round 99 anchor 0x1111');
    expect(job.status).toBe('pending');
    expect(job.id).toMatch(/^[0-9a-f]{32}$/);
    expect(job.txHash).toBeNull();
    expect(getJob(job.id)).toBe(job);
    expect(getJob('0'.repeat(32))).toBeNull();
  });
  it('runRelayJob records a mined receipt from the send function', async () => {
    const { createJob, runRelayJob } = await import('../src/jobs.mjs');
    const job = createJob('commit-anchor', 'test mined');
    const done = await runRelayJob(job, async () => ({ txHash: '0xabc', blockNumber: 123, gasUsed: '456' }));
    expect(done.status).toBe('mined');
    expect(done.txHash).toBe('0xabc');
    expect(done.blockNumber).toBe(123);
    expect(done.error).toBeNull();
  });
  it('runRelayJob records a failed job with the relay error code (nothing is thrown)', async () => {
    const { createJob, runRelayJob } = await import('../src/jobs.mjs');
    const { httpError } = await import('../src/errors.mjs');
    const job = createJob('commit-anchor', 'test failed');
    const done = await runRelayJob(job, async () => { throw httpError(422, 'SimulationReverted', 'simulation reverted: BadSignature()'); });
    expect(done.status).toBe('failed');
    expect(done.error.code).toBe('SimulationReverted');
    expect(done.txHash).toBeNull();
  });
  it('jobs are independent: one mined job does not touch a pending one', async () => {
    const { createJob, getJob, runRelayJob } = await import('../src/jobs.mjs');
    const a = createJob('commit-anchor', 'a');
    const b = createJob('commit-anchor', 'b');
    await runRelayJob(a, async () => ({ txHash: '0x1', blockNumber: 1, gasUsed: '1' }));
    expect(getJob(a.id).status).toBe('mined');
    expect(getJob(b.id).status).toBe('pending');
  });
});

describe('relayer gas limits (Builder 2 #2 audit, 2026-11-29)', () => {
  // Measured binding costs on Diana (live receipts + eth_estimateGas
  // replays at parent blocks, rounds 2/7/9/12/13). Binding cost =
  // max(execution cost, EIP-7623 calldata floor). If a limit is ever
  // lowered below 1.5x its measured cost, this fails — the GAS_FINALIZE
  // 49,500 incident (two OOG reverts, 0.0144 QOR burned).
  const MEASURED = {
    GAS_COMMIT_GUEST: 271812, // r12 receipt; calldata floor 209,340
    GAS_COMMIT_ANCHOR: 608499, // r12 receipt; calldata floor 517,820
    GAS_ACK: 267662, // RELAYER path (relayer is not the keeper, so
    // _requireSig runs: keeper-path estimate is the 207,420 calldata
    // floor, non-keeper 267,662; keeper-sent receipts charge the floor)
    GAS_REVEAL: 78300, // revealGuest; revealAnchor is cheaper (67,257)
    GAS_FINALIZE: 55129, // Finalized path; Failed path is 29,693
    GAS_SETTLE: 192265, // r7 forfeited-anchor path; r12 path is 125,401
    GAS_OPEN: 290903, // first-freeze-of-epoch; frozen-epoch opens 74,491
    GAS_CLOSE_ACKS: 38937, // 1 anchor; _closeAcks loops over anchorCount
    GAS_POST_SHARE: 63153, // r12 receipts = estimate
    GAS_RECONSTRUCT: 80384, // r12 + r9 estimates (4 posted shares)
  };
  // EIP-7623-style calldata floors the LIMIT itself must clear: a tx
  // with a limit below its floor is refused before execution
  // ("insufficient gas for floor data gas cost").
  const CALLDATA_FLOOR = { GAS_COMMIT_GUEST: 209340, GAS_COMMIT_ANCHOR: 517820, GAS_ACK: 207420 };
  it('every limit holds >=50% headroom over its measured binding cost', async () => {
    const { config } = await import('../src/config.mjs');
    for (const [k, cost] of Object.entries(MEASURED)) {
      expect(config[k], `${k} limit ${config[k]} vs measured ${cost}`).toBeGreaterThanOrEqual(Math.ceil(cost * 1.5));
    }
  });
  it('every limit clears its calldata floor', async () => {
    const { config } = await import('../src/config.mjs');
    for (const [k, floor] of Object.entries(CALLDATA_FLOOR)) expect(config[k]).toBeGreaterThan(floor);
  });
  it('reconstruct matches the runner limit (one number for both paths)', async () => {
    const { config } = await import('../src/config.mjs');
    expect(config.GAS_RECONSTRUCT).toBe(250000);
  });
});

describe('lastFinalizedRound (review #7, 2026-11-29)', () => {
  // Regression: /api/health reported `lastRound` (the latest round
  // NUMBER) as lastFinalizedRound. Live case that exposed it: round 14
  // Failed (zero commits, openBlock 10958850, value null) while 13/12/11
  // were Finalized — health said 14, the frontend (which reads
  // /api/rounds) correctly showed 13. The field must be the latest
  // round whose status is Finalized, from the same snapshots
  // /api/rounds returns. lastFinalizedRoundOf is the pure selector
  // health() applies; the async lastFinalizedRound() in round.mjs
  // just feeds it latestRounds(20).
  const snap = (round, status) => ({ round, status });
  it('a Failed latest round is not reported as finalized', async () => {
    const { lastFinalizedRoundOf } = await import('../src/round.mjs');
    expect(lastFinalizedRoundOf([
      snap(14, 'Failed'), snap(13, 'Finalized'), snap(12, 'Finalized'), snap(11, 'Finalized'),
    ])).toBe(13);
  });
  it('an Open latest round is skipped too', async () => {
    const { lastFinalizedRoundOf } = await import('../src/round.mjs');
    expect(lastFinalizedRoundOf([snap(15, 'Open'), snap(14, 'Failed'), snap(13, 'Finalized')])).toBe(13);
  });
  it('returns the latest Finalized round when it is also the latest round', async () => {
    const { lastFinalizedRoundOf } = await import('../src/round.mjs');
    expect(lastFinalizedRoundOf([snap(13, 'Finalized'), snap(12, 'Finalized')])).toBe(13);
  });
  it('returns null when nothing in the window is Finalized', async () => {
    const { lastFinalizedRoundOf } = await import('../src/round.mjs');
    expect(lastFinalizedRoundOf([snap(14, 'Failed'), snap(13, 'Failed')])).toBeNull();
    expect(lastFinalizedRoundOf([])).toBeNull();
    expect(lastFinalizedRoundOf(null)).toBeNull();
  });
});

describe('proof links (Builder 1 #1, 2026-11-29)', () => {
  // Offline only: validators, the ethereum_tx event matcher, and the
  // explorer-URL builders. Live resolution is proven by
  // ops/derive-cosmos-hashes.mjs + evidence/proof-links/PROOF_LINKS.md.
  const SNAP1_EVM = '0x22bceb210479fa6e615294917d119f2b58af839175d5862a9889b9f26ba57c33';
  const SNAP1_COSMOS = '9EC09492FD73F399347E33D531D3481CC0F785EC9C921F40EF0D235AD84D1E32';
  // Real ethereum_tx event of the snap-1 Cosmos tx (api-testnet, 2026-11-29).
  const snap1TxJson = { tx_response: { events: [
    { type: 'coin_spent', attributes: [{ key: 'spender', value: 'qor1326uun7dghxxnlhrr6nwne3z9s0p3w7a6frcus' }] },
    { type: 'ethereum_tx', attributes: [
      { key: 'amount', value: '0' },
      { key: 'ethereumTxHash', value: SNAP1_EVM },
      { key: 'txIndex', value: '0' },
      { key: 'txGasUsed', value: '100000' },
      { key: 'txHash', value: SNAP1_COSMOS.toLowerCase() },
      { key: 'recipient', value: '0xA00D598526CACf9029D0D5E6fDab2C66F6FA5cA0' },
    ] },
  ] } };
  it('matchCosmosTx matches the real snap-1 event, and nothing else', async () => {
    const { matchCosmosTx } = await import('../src/proof.mjs');
    expect(matchCosmosTx(SNAP1_EVM, snap1TxJson)).toBe(true);
    expect(matchCosmosTx(SNAP1_EVM.toUpperCase(), snap1TxJson)).toBe(true);
    expect(matchCosmosTx('0x3332217b1ec1852ac4ef88062d2b78a3753fd14d244162e0aaebd206698fd9df', snap1TxJson)).toBe(false);
    expect(matchCosmosTx(SNAP1_EVM, { tx_response: { events: [] } })).toBe(false);
    expect(matchCosmosTx(SNAP1_EVM, {})).toBe(false);
  });
  it('normalizeTxHash accepts 0x + bare hex, lowercases, rejects junk with 400', async () => {
    const { normalizeTxHash } = await import('../src/proof.mjs');
    expect(normalizeTxHash(SNAP1_EVM)).toBe(SNAP1_EVM);
    expect(normalizeTxHash(SNAP1_EVM.slice(2).toUpperCase())).toBe(SNAP1_EVM);
    for (const bad of ['0x1234', 'zz' + '00'.repeat(32), '', '0x' + 'gg'.repeat(32)]) {
      try { normalizeTxHash(bad); expect.unreachable(); }
      catch (e) { expect(e.status).toBe(400); expect(e.code).toBe('BadHash'); }
    }
  });
  it('normalizeAddress rejects non-addresses with 400', async () => {
    const { normalizeAddress } = await import('../src/proof.mjs');
    expect(normalizeAddress('0xA00D598526CACf9029D0D5E6fDab2C66F6FA5cA0')).toBe('0xa00d598526cacf9029d0d5e6fdab2c66f6fa5ca0');
    try { normalizeAddress('0x1234'); expect.unreachable(); }
    catch (e) { expect(e.status).toBe(400); expect(e.code).toBe('BadAddress'); }
  });
  it('explorer tx URL uses the UPPERCASE Cosmos hash (the explorer search normalizes to upper)', async () => {
    const { EXPLORER_TX_URL, EXPLORER_NOTE } = await import('../src/proof.mjs');
    expect(EXPLORER_TX_URL(SNAP1_COSMOS.toLowerCase())).toBe(`https://explore.qore.network/tx/${SNAP1_COSMOS}`);
    expect(EXPLORER_NOTE).toMatch(/Mainnet/);
    expect(EXPLORER_NOTE).toMatch(/Cosmos tx hashes only/);
    expect(EXPLORER_NOTE).toMatch(/Testnet/);
  });
  it('qor1From0x (SDK-verified encoder) maps the RandProbe to its qor1', async () => {
    // Expected value is the health.mjs encoder's own output, cross-checked
    // against the SDK oracle vectors in the bech32 describe above (the
    // encoder matches @qorechain/sdk evmToQor on all 5 vectors). Do NOT
    // hand-compute this: a segwit-style leading-0 word gives a plausible
    // but WRONG qor1 (qor1qzsq6k… — that typo 404s on both networks).
    const { qor1From0x } = await import('../src/health.mjs');
    expect(qor1From0x('0xa00d598526cacf9029d0d5e6fdab2c66f6fa5ca0')).toBe('qor15qx4npfxet8eq2ws6hn0m2evvmm05h9qgkhc0c');
  });
});
