// House guest bot (Spec 6.6 step 2): contributes one guest term per round so
// rounds are never empty. Labelled TEAM everywhere; counted separately from
// outsiders; never described as independence. Uses the same commit/reveal
// path as a phone guest (ML-DSA-87 signed commit, preimage reveal).
import { randomBytes } from 'node:crypto';
import { loadSecrets, accountFromSecrets, walletFromSecrets, publicClient, headBlock, gasPrice13, log, sleep, spaced } from './lib/chain.mjs';
import { loadState, saveState } from './lib/state.mjs';
import { secretCommit, guestDigest, pqMessage, P } from '../backend/src/proto.mjs';
import { ASTRAGAL_ABI, VIEWS_ABI } from '../backend/src/abi/astragal.mjs';

const args = process.argv.slice(2);
const flag = (n) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : null; };
const secretsPath = flag('--secrets') ?? 'guest-secrets.json';
const apiUrl = (flag('--relay') ?? process.env.API_URL ?? '').replace(/\/$/, '');
const astragalAddr = (flag('--astragal') ?? process.env.ASTRAGAL_LIVE ?? process.env.ASTRAGAL_LAB ?? '').toLowerCase();
const statePath = flag('--state') ?? 'guest-state.json';
const ASTRAGAL = { address: astragalAddr, abi: ASTRAGAL_ABI };
const viewsAddr = (flag('--views') ?? process.env.VIEWS_LIVE ?? process.env.VIEWS_LAB ?? '').toLowerCase();
const VIEWS = { address: viewsAddr, abi: VIEWS_ABI };

async function signMldsa(secrets, digest) {
  const { mldsa87 } = await import('@qorechain/pqc');
  const seed = Buffer.from(String(secrets.pqcSecret).replace(/^0x/, ''), 'hex');
  const kp = mldsa87.keygen(seed);
  const sig = mldsa87.sign(kp.secretKey, new TextEncoder().encode(pqMessage(digest)));
  return `0x${Buffer.from(sig).toString('hex')}`;
}
function randomScalar() {
  for (;;) { const v = BigInt(`0x${randomBytes(32).toString('hex')}`); if (v < P) return v; }
}

async function main() {
  const secrets = await loadSecrets(secretsPath);
  const account = accountFromSecrets(secrets);
  const wallet = walletFromSecrets(secrets);
  const state = await loadState(statePath, { secrets: {} });
  for (;;) {
    try {
      const head = await headBlock();
      const last = Number(await spaced(() => publicClient.readContract({ ...VIEWS, functionName: 'lastRound' })));
      if (last) {
        const timing = (await spaced(() => publicClient.readContract({ ...VIEWS, functionName: 'timing', args: [BigInt(last)] }))).map(Number);
        const [, commitEnd, ackEnd] = timing;
        if (!state.secrets[last] && head < commitEnd - 5) {
          const s = randomScalar();
          const sc = secretCommit(astragalAddr, last, account.address, s);
          const deadline = head + 60;
          const digest = guestDigest(astragalAddr, last, account.address, sc, deadline);
          const sig = await signMldsa(secrets, digest);
          state.secrets[last] = s.toString();
          await saveState(statePath, state);
          try {
            const res = await fetch(`${apiUrl}/api/commit/guest`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ round: last, guest: account.address, secretCommit: sc, deadline, sig }) });
            const j = await res.json();
            log({ event: 'guest-committed', round: last, txHash: j.txHash, status: res.status });
          } catch {
            const hash = await wallet.writeContract({ ...ASTRAGAL, functionName: 'commitGuest', args: [BigInt(last), account.address, sc, BigInt(deadline), sig], gas: 297000n, gasPrice: await gasPrice13(), type: 'legacy' });
            log({ event: 'guest-committed-direct', round: last, txHash: hash });
          }
        }
        if (state.secrets[last] && head >= commitEnd && head < ackEnd) {
          const s = state.secrets[last];
          try {
            const res = await fetch(`${apiUrl}/api/reveal/guest`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ round: last, guest: account.address, secret: `0x${BigInt(s).toString(16).padStart(64, '0')}` }) });
            const j = await res.json();
            log({ event: 'guest-revealed', round: last, txHash: j.txHash, status: res.status });
          } catch {
            // Direct reveal fallback: 300,000 gas, NOT 66,000 — a relayed
            // revealGuest with a 66,000 limit reverted out-of-gas live
            // 2026-11-29 (round 4, tx 0x550975df..., gasUsed == limit).
            const hash = await wallet.writeContract({ ...ASTRAGAL, functionName: 'revealGuest', args: [BigInt(last), account.address, BigInt(s)], gas: 300000n, gasPrice: await gasPrice13(), type: 'legacy' });
            log({ event: 'guest-revealed-direct', round: last, txHash: hash });
          }
          delete state.secrets[last];
          await saveState(statePath, state);
        }
      }
    } catch (e) { log({ event: 'guest-tick-error', error: String(e?.message ?? e).slice(0, 150) }); }
    await sleep(3000);
  }
}
main().catch((e) => { log({ event: 'guest-fatal', error: String(e?.message ?? e).slice(0, 200) }); process.exit(1); });
