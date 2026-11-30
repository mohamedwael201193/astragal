// J1-09 — round recompute INPUTS, recorded so an independent judge can
// redo a guest-only round's value from public chain data alone.
//
//   node ops/recompute-round2.mjs [--round N]
//
// Default N = 2 (the J1-09 round). Builder 1 #6 generalized it to any
// guest-only round: it reads evidence/rounds/previous-deployment/N.json and writes
// evidence/rounds/previous-deployment/N-recompute.json. Rounds 7/8 (finalized late 2026-11-29
// as guest-only rounds) were verified with --round 7 / --round 8.
// Fault/control rounds (9/11) have TWO terms (guest + anchor) and are NOT
// covered here — their recompute is the A/B arms in lab.json plus the reviewer's
// independent 10-check recompute.
// Method: fetch the round-N reveal tx and commit tx from the EVM RPC,
// decode their inputs with the frozen Astragal ABI, then recompute with
// packages/proto (the same code the browser /verify page uses) and compare
// against (a) the value recorded in evidence/rounds/N.json and (b) the
// value stored on chain (Views.randomness(N)).
//
// The secret below IS public: the guest published it in the on-chain
// reveal tx. The round is finalized; the secret is spent.
// Recording it here is the point of J1-09 — the recompute inputs must be
// in evidence, not only in the builder's claim.
import { readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { secretCommit, term, roundValue } from '../packages/proto/src/digests.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(join(ROOT, 'contracts', 'package.json'));
const { createPublicClient, http, decodeFunctionData, parseAbi } = require('viem');

const RPC = 'https://evm-testnet.qore.host';
const CHAIN_ID = 9800;
const CORE = '0x30bc333b19ad70d485ed7526443b0fb530980e37';
const VIEWS = '0xf8ed91e26ab5e7c38860240517e55b90e21dd8bb';

const argv = process.argv.slice(2);
const roundFlag = argv.indexOf('--round');
const ROUND = roundFlag >= 0 ? Number(argv[roundFlag + 1]) : 2;
if (!Number.isInteger(ROUND) || ROUND < 1) { console.error('usage: node ops/recompute-round2.mjs [--round N]'); process.exit(1); }
const rec = JSON.parse(await readFile(join(ROOT, 'evidence', 'rounds', 'previous-deployment', `${ROUND}.json`), 'utf8'));
const c = createPublicClient({ transport: http(RPC) });
const artifact = JSON.parse(await readFile(join(ROOT, 'contracts', 'out', 'Astragal.sol', 'Astragal.json'), 'utf8'));

const getTx = async (hash) => {
  const tx = await c.getTransaction({ hash });
  if (!tx || !tx.input) throw new Error(`tx not found: ${hash}`);
  return tx;
};

// 1. Reveal tx → the secret (public on chain).
const revealTx = await getTx(rec.txs.revealGuest);
const reveal = decodeFunctionData({ abi: artifact.abi, data: revealTx.input });
if (reveal.functionName !== 'revealGuest') throw new Error(`reveal tx decoded as ${reveal.functionName}`);
const [, revealGuest, secret] = reveal.args;
if (revealGuest.toLowerCase() !== rec.guest.toLowerCase()) throw new Error('reveal guest mismatch');

// 2. Commit tx → secretCommit + deadline (sig kept as length only; the
//    sig itself is in the commit tx for anyone to re-verify).
const commitTx = await getTx(rec.txs.commitGuest);
const commit = decodeFunctionData({ abi: artifact.abi, data: commitTx.input });
if (commit.functionName !== 'commitGuest') throw new Error(`commit tx decoded as ${commit.functionName}`);
const [, commitGuest, onChainSecretCommit, deadline, sig] = commit.args;
if (commitGuest.toLowerCase() !== rec.guest.toLowerCase()) throw new Error('commit guest mismatch');

// 3. Recompute from the public inputs.
const recomputedCommit = secretCommit(CHAIN_ID, CORE, rec.round, rec.guest, secret);
const termHex = term(rec.round, rec.guest, secret);
const acc = termHex; // single included term: XOR of one term is itself
const recomputedValue = roundValue(CHAIN_ID, CORE, rec.round, acc, rec.anchorsIncluded, rec.guestsIncluded);

// 4. On-chain stored value (Views.randomness returns [value, ready]).
const viewsAbi = parseAbi(['function randomness(uint64 r) view returns (bytes32 value, bool ready)']);
const [storedValue, storedReady] = await c.readContract({ address: VIEWS, abi: viewsAbi, functionName: 'randomness', args: [BigInt(ROUND)] });

const out = {
  round: ROUND,
  method: `fetch reveal + commit txs from the EVM RPC, decode with the frozen Astragal ABI, recompute with packages/proto, compare against the recorded value and Views.randomness(${ROUND})`,
  inputs: {
    chainId: CHAIN_ID,
    core: CORE,
    views: VIEWS,
    round: rec.round,
    guest: rec.guest,
    revealTx: rec.txs.revealGuest,
    revealBlock: rec.blocks.revealGuest,
    commitTx: rec.txs.commitGuest,
    commitBlock: rec.blocks.commitGuest,
    deadline: Number(deadline),
    sigBytes: sig.length / 2 - 1,
    secret: `0x${secret.toString(16).padStart(64, '0')}`,
    secretNote: `PUBLIC — published in the on-chain reveal tx (block ${rec.blocks.revealGuest}); round ${ROUND} is finalized, the secret is spent.`,
  },
  recompute: {
    secretCommitFromSecret: recomputedCommit,
    secretCommitOnChain: onChainSecretCommit,
    secretCommitMatch: recomputedCommit.toLowerCase() === onChainSecretCommit.toLowerCase(),
    term: termHex,
    acc,
    anchorsIncluded: rec.anchorsIncluded,
    guestsIncluded: rec.guestsIncluded,
    recomputedValue,
    recordedValue: rec.value,
    recordedMatch: recomputedValue.toLowerCase() === rec.value.toLowerCase(),
    storedValue,
    storedReady,
    storedMatch: recomputedValue.toLowerCase() === storedValue.toLowerCase(),
  },
  verdict: null,
  ranAt: new Date().toISOString(),
};
out.verdict = out.recompute.secretCommitMatch && out.recompute.recordedMatch && out.recompute.storedMatch
  ? `PASS — the round-${ROUND} value recomputes byte-identically from the public reveal + commit txs, and matches the value stored on chain`
  : 'FAIL — see the match flags above';
await writeFile(join(ROOT, 'evidence', 'rounds', 'previous-deployment', `${ROUND}-recompute.json`), `${JSON.stringify(out, null, 2)}\n`);
console.log(JSON.stringify({ event: 'recompute-round', round: ROUND, verdict: out.verdict, recomputedValue, storedValue, secretCommitMatch: out.recompute.secretCommitMatch, recordedMatch: out.recompute.recordedMatch, storedMatch: out.recompute.storedMatch }));
if (out.verdict.startsWith('FAIL')) process.exit(1);
