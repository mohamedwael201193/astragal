// Anchor CLI (Spec 6.5): node keeper/anchor.mjs run --secrets <file> --bond-from relayer|self [--rounds N]
// Per round, in the first third of the commit window: draw (s, seed),
// compute shares/commits with the proto lib, fetch each occupied seat
// keeper's KEM key from the REST registry and REFUSE if any
// keccak256(key) != kemKeyHash pinned on chain, seal one envelope per
// occupied seat (purpose astragal-share-v1), sign anchorDigest, submit
// (self: own scoped window + bond; relayer: POST /api/commit/anchor).
// Stores (s, seed) in anchor-state.json (mode 600) until settle, then erases.
import { isEntry } from './lib/ismain.mjs';
import { randomBytes } from 'node:crypto';
import { encodeAbiParameters } from 'viem';
import { loadSecrets, accountFromSecrets, walletFromSecrets, publicClient, headBlock, gasPrice13, kemKeyOf, toQor1, log, sleep, spaced } from './lib/chain.mjs';
import { loadState, saveState, eraseRoundSecrets, sweepPlan } from './lib/state.mjs';
import { sealShare, kemKeyHash } from './lib/seal.mjs';
import { ASTRAGAL_ABI, VIEWS_ABI } from '../backend/src/abi/astragal.mjs';
import { REGISTRY_ABI } from '../backend/src/abi/others.mjs';
import { dealShares, shareCommit, sharesRootOf, envelopesRootOf, anchorDigest, pqMessage, P } from '../backend/src/proto.mjs';

const args = process.argv.slice(2);
const flag = (n) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : null; };
const secretsPath = flag('--secrets') ?? 'anchor-secrets.json';
const bondFrom = flag('--bond-from') ?? 'relayer';
const roundsWantedCli = Number(flag('--rounds') ?? 1);
const apiUrl = (flag('--relay') ?? process.env.API_URL ?? '').replace(/\/$/, '');
const astragalAddr = (flag('--astragal') ?? process.env.ASTRAGAL_LIVE ?? process.env.ASTRAGAL_LAB ?? '').toLowerCase();
const registryAddr = (flag('--registry') ?? process.env.REGISTRY_LIVE ?? process.env.REGISTRY_LAB ?? '').toLowerCase();
const statePath = flag('--state') ?? 'anchor-state.json';
const ASTRAGAL = { address: astragalAddr, abi: ASTRAGAL_ABI };
const viewsAddr = (flag('--views') ?? process.env.VIEWS_LIVE ?? process.env.VIEWS_LAB ?? '').toLowerCase();
const VIEWS = { address: viewsAddr, abi: VIEWS_ABI };
const ANCHOR_BOND = BigInt(process.env.ANCHOR_BOND_WEI ?? 200000000000000000n); // 0.2 QOR LIVE

// P15: the relayer answers POST /api/commit/anchor with 202 + a job id now
// (the receipt wait runs server-side in the background). Poll the job until
// it mines or fails — a 202 is acceptance, NOT a mined commit. Throws on a
// failed job or on timeout (the caller must not assume the commit landed).
async function waitForRelayJob(jobId, timeoutMs = 120000) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const res = await fetch(`${apiUrl}/api/jobs/${jobId}`);
    const j = await res.json().catch(() => ({}));
    if (res.ok && j.job?.status === 'mined') return j.job.txHash;
    if (res.ok && j.job?.status === 'failed') {
      throw new Error(`relayer job ${jobId} failed: ${j.job.error?.code ?? '?'} ${j.job.error?.message ?? ''}`.slice(0, 300));
    }
    if (!res.ok && res.status !== 404) throw new Error(`job poll HTTP ${res.status}`);
    if (Date.now() > deadline) throw new Error(`relayer job ${jobId} still pending after ${timeoutMs / 1000}s`);
    await sleep(2000);
  }
}

async function signMldsa(secrets, digest) {
  // ML-DSA-87 sign of the QoreSign message. @qorechain/pqc:
  // mldsa87.keygen(seed32: Uint8Array): KeyPair (sync),
  // sign(secretKey, message, {hedged}) (sync; deterministic by default).
  const { mldsa87 } = await import('@qorechain/pqc');
  const seed = Buffer.from(String(secrets.pqcSecret).replace(/^0x/, ''), 'hex');
  const kp = mldsa87.keygen(seed);
  const sig = mldsa87.sign(kp.secretKey, new TextEncoder().encode(pqMessage(digest)));
  return `0x${Buffer.from(sig).toString('hex')}`;
}

function randomScalar() {
  for (;;) {
    const v = BigInt(`0x${randomBytes(32).toString('hex')}`);
    if (v < P) return v;
  }
}

// opts.secrets / opts.state = in-memory secrets and state (backend worker: no files); opts.rounds, opts.signal.
export async function runAnchor(opts = {}) {
  if (!astragalAddr || !registryAddr) throw new Error('set --astragal/--registry or env');
  const secrets = opts.secrets ?? await loadSecrets(secretsPath);
  const roundsWanted = opts.rounds ?? roundsWantedCli;
  const account = accountFromSecrets(secrets);
  const wallet = walletFromSecrets(secrets);
  const stPath = opts.statePath ?? statePath;
  const state = opts.state ?? await loadState(stPath, { secrets: {} });
  if (opts.state && opts.statePath) Object.assign(opts.state, await loadState(stPath, {}));
  state.secrets ??= {};
  // In-memory state is persisted only when opts.statePath is also given (0600 file, written before each submit).
  const persist = opts.state && !opts.statePath ? async () => {} : () => saveState(stPath, state);
  async function revealRound(last) {
        const { s, seed, shareCommits } = state.secrets[last];
        // Erase the secrets ONLY after a successful receipt. Any failure (425 "window
        // not open yet" from the relayer, non-JSON/5xx, network drop, reverted tx)
        // retries while head < revealEnd; the head >= revealEnd branch below is the
        // only failure erase point.
        let revealTx = null;
        try {
          revealTx = await wallet.writeContract({ ...ASTRAGAL, functionName: 'revealAnchor', args: [BigInt(last), account.address, BigInt(s), seed, shareCommits], gas: 150000n, gasPrice: await gasPrice13(), type: 'legacy' });
        } catch (e) {
          // Fallback: the relayer.
          try {
            const res = await fetch(`${apiUrl}/api/reveal/anchor`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ round: last, anchor: account.address, secret: `0x${BigInt(s).toString(16).padStart(64, '0')}`, seed, shareCommits }) });
            const j = await res.json();
            log({ event: 'anchor-reveal-via-relay', round: last, txHash: j.txHash ?? null, status: res.status });
            if (res.ok && j.txHash) revealTx = j.txHash.startsWith('0x') ? j.txHash : `0x${j.txHash}`;
          } catch (e2) { log({ event: 'reveal-failed', round: last, error: String(e2?.message ?? e2).slice(0, 120) }); }
        }
        let confirmed = false;
        if (revealTx) {
          try {
            const rc = await publicClient.waitForTransactionReceipt({ hash: revealTx, timeout: 60_000 });
            confirmed = rc.status === 'success';
            log({ event: confirmed ? 'anchor-revealed' : 'anchor-reveal-reverted', round: last, txHash: revealTx });
          } catch (e3) { log({ event: 'reveal-receipt-failed', round: last, error: String(e3?.message ?? e3).slice(0, 120) }); }
        }
    return confirmed;
  }
  let done = 0;
  while (done < roundsWanted && !opts.signal?.aborted) {
    const wait = opts.rl?.standDownMs?.() ?? 0;
    if (wait > 0) await sleep(wait);
    const head = await headBlock();
    const last = Number(await spaced(() => publicClient.readContract({ ...VIEWS, functionName: 'lastRound' })));
    if (!last) { log({ event: 'no-round-open' }); await sleep(10000); continue; }
    const timing = (await spaced(() => publicClient.readContract({ ...VIEWS, functionName: 'timing', args: [BigInt(last)] }))).map(Number);
    const [openBlock, commitEnd, ackEnd, revealEnd] = timing;
    // Sweep every older round still held in state: reveal inside its window, erase once it is past revealEnd.
    const held = Object.keys(state.secrets).filter((r) => Number(r) !== Number(last));
    const timings = {};
    for (const r of held) timings[r] = (await spaced(() => publicClient.readContract({ ...VIEWS, functionName: 'timing', args: [BigInt(r)] }))).map(Number);
    const plan = sweepPlan(held, last, head, timings);
    for (const r of plan.erase) { eraseRoundSecrets(state, r); await persist(); }
    for (const r of plan.reveal) { if (await revealRound(Number(r))) { eraseRoundSecrets(state, r); await persist(); } }
    if (state.secrets[last]) {
      // Reveal phase: submit revealAnchor in [ackEnd, revealEnd).
      if (head >= ackEnd && head < revealEnd) {
        const confirmed = await revealRound(last);
        if (!confirmed) { await sleep(3000); continue; }
        eraseRoundSecrets(state, last);
        await persist();
        done++;
      } else if (head >= revealEnd) {
        eraseRoundSecrets(state, last); // missed window: reconstruction covers it
        await persist();
        done++;
      } else { await sleep(3000); continue; }
    } else if (head < openBlock + Math.floor((commitEnd - openBlock) / 3)) {
      // Commit in the first third of the commit window.
      const s = randomScalar();
      const seed = `0x${randomBytes(32).toString('hex')}`;
      const shares = dealShares(s, seed, 3, 5);
      const shareCommits = shares.map((y, i) => shareCommit(astragalAddr, last, account.address, i + 1, y));
      const sharesRoot = sharesRootOf(shareCommits);
      // Fetch occupied seats + KEM keys; refuse on any pin mismatch.
      const epoch = Number(await spaced(() => publicClient.readContract({ address: registryAddr, abi: REGISTRY_ABI, functionName: 'epochOf', args: [BigInt(head)] })));
      const envelopes = [];
      for (let seat = 1; seat <= 5; seat++) {
        const [keeper, kemHash] = await spaced(() => publicClient.readContract({ address: registryAddr, abi: REGISTRY_ABI, functionName: 'keeperAt', args: [BigInt(epoch), seat] }));
        if (!keeper || keeper === '0x0000000000000000000000000000000000000000') { envelopes.push('0x'); continue; }
        const kem = await kemKeyOf(toQor1(keeper));
        if (!kem) { log({ event: 'kem-missing-refuse', round: last, seat, keeper }); throw new Error(`no KEM key on chain for seat ${seat}`); }
        if (kemKeyHash(kem).toLowerCase() !== kemHash.toLowerCase()) { log({ event: 'kem-pin-mismatch-refuse', round: last, seat, keeper }); throw new Error(`KEM pin mismatch for seat ${seat}`); }
        const plaintext = encodeAbiParameters(
          [{ type: 'uint8' }, { type: 'uint64' }, { type: 'address' }, { type: 'uint8' }, { type: 'uint256' }],
          [1, BigInt(last), account.address, seat, shares[seat - 1]],
        );
        envelopes.push(await sealShare({ plaintext, mlkemPublicKey: kem }));
      }
      const envelopesRoot = envelopesRootOf(envelopes);
      const { secretCommit } = await import('../backend/src/proto.mjs');
      const sc = secretCommit(astragalAddr, last, account.address, s);
      const deadline = head + 60;
      const digest = anchorDigest(astragalAddr, last, account.address, sc, sharesRoot, envelopesRoot, account.address, ANCHOR_BOND, deadline);
      const onchain = await spaced(() => publicClient.readContract({ ...VIEWS, functionName: 'digestAnchor', args: [BigInt(last), account.address, sc, sharesRoot, envelopesRoot, account.address, BigInt(deadline)] }));
      if (digest.toLowerCase() !== onchain.toLowerCase()) { log({ event: 'anchor-digest-mismatch-refuse', round: last }); throw new Error('anchor digest mismatch'); }
      const sig = await signMldsa(secrets, digest);
      state.secrets[last] = { s: s.toString(), seed, shareCommits };
      await persist(); // persist BEFORE submitting
      if (bondFrom === 'self') {
        const hash = await wallet.writeContract({ ...ASTRAGAL, functionName: 'commitAnchor', args: [BigInt(last), account.address, sc, shareCommits, envelopesRoot, account.address, BigInt(deadline), sig, envelopes], value: ANCHOR_BOND, gas: 682000n, gasPrice: await gasPrice13(), type: 'legacy' });
        log({ event: 'anchor-committed-direct', round: last, txHash: hash });
      } else {
        const res = await fetch(`${apiUrl}/api/commit/anchor`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ round: last, anchor: account.address, secretCommit: sc, shareCommits, envelopesRoot, refundTo: account.address, deadline, sig, envelopes }) });
        const j = await res.json();
        if (!res.ok) throw new Error(`relayer commit failed: ${JSON.stringify(j.error ?? j).slice(0, 200)}`);
        // 202 = job accepted (P15): poll until the commit mines; 200 (?sync=1)
        // carries the txHash directly.
        const txHash = res.status === 202 ? await waitForRelayJob(j.jobId) : j.txHash;
        log({ event: 'anchor-committed-via-relay', round: last, txHash, jobId: j.jobId ?? null });
      }
    } else { await sleep(3000); }
  }
  log({ event: 'anchor-done', rounds: done });
}
if (isEntry(import.meta.url)) {
  runAnchor().catch((e) => { log({ event: 'anchor-fatal', error: String(e?.message ?? e).slice(0, 300) }); process.exit(1); });
}
