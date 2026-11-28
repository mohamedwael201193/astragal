// Keeper daemon (Spec 6.4). Commands:
//   init | register | check | claim-seat --seat N --refund 0x.. | run [--relay URL] | leave --seat N
// All commands read --secrets <file> with {secp, pqcSecret, kemSeed}; never print them.
// run loop (every 3 s; 2 s on LAB): for rounds in [commitEnd, ackEnd) not yet
// acked by my seat, fetch my EnvelopeSealed logs, decrypt AFTER commitEnd
// only (never before — honest-keeper rule, supports A2/C2), verify the
// plaintext (1, round, anchor, seat) and shareCommit, sign ackDigest
// (digest cross-checked against Astragal.digestAck; refuse on mismatch),
// submit directly (own scoped window) or POST /api/ack.
// After revealEnd: postShare for certified-unrevealed anchors I acked;
// reconstruct when >= T shares are posted. Shares are erased after settle.
import { encodeAbiParameters, keccak256, decodeEventLog } from 'viem';
import { loadSecrets, accountFromSecrets, walletFromSecrets, publicClient, headBlock, gasPrice13, restGet, kemKeyOf, toQor1, log, sleep, spaced } from './lib/chain.mjs';
import { loadState, saveState, eraseRoundSecrets } from './lib/state.mjs';
import { openShare, kemKeyHash } from './lib/seal.mjs';
import { ASTRAGAL_ABI } from '../backend/src/abi/astragal.mjs';
import { REGISTRY_ABI } from '../backend/src/abi/others.mjs';
import { ackDigest, shareCommit, checkInterpolation, pqMessage } from '../backend/src/proto.mjs';

const args = process.argv.slice(2);
const cmd = args[0];
const flag = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : null; };
const secretsPath = flag('--secrets') ?? process.env.KEEPER_SECRETS ?? 'keeper-secrets.json';
const apiUrl = (flag('--relay') ?? process.env.API_URL ?? '').replace(/\/$/, '');
const astragalAddr = (flag('--astragal') ?? process.env.ASTRAGAL_LIVE ?? process.env.ASTRAGAL_LAB ?? '').toLowerCase();
const registryAddr = (flag('--registry') ?? process.env.REGISTRY_LIVE ?? process.env.REGISTRY_LAB ?? '').toLowerCase();
const statePath = flag('--state') ?? 'keeper-state.json';
const ASTRAGAL = { address: astragalAddr, abi: ASTRAGAL_ABI };
const REGISTRY = { address: registryAddr, abi: REGISTRY_ABI };

function needAddr() {
  if (!astragalAddr || !registryAddr) throw new Error('set --astragal/--registry or ASTRAGAL_LIVE/REGISTRY_LIVE env');
}

async function signMldsa(secrets, digest) {
  // ML-DSA-87 sign of the QoreSign message. @qorechain/pqc:
  // mldsa87.keygen(seed32: Uint8Array): KeyPair (sync),
  // sign(secretKey, message, {hedged}) (sync; deterministic by default,
  // reproducible against the cross-language test vectors).
  const { mldsa87 } = await import('@qorechain/pqc');
  const seed = Buffer.from(String(secrets.pqcSecret).replace(/^0x/, ''), 'hex');
  const kp = mldsa87.keygen(seed);
  const msg = new TextEncoder().encode(pqMessage(digest));
  const sig = mldsa87.sign(kp.secretKey, msg);
  return `0x${Buffer.from(sig).toString('hex')}`;
}

async function postApi(path, body) {
  const res = await fetch(`${apiUrl}${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`${path} HTTP ${res.status}: ${JSON.stringify(j.error ?? j).slice(0, 200)}`);
  return j;
}

async function readRound(r) {
  const [round, timing] = await spaced(() => Promise.all([
    publicClient.readContract({ ...ASTRAGAL, functionName: 'round', args: [BigInt(r)] }),
    publicClient.readContract({ ...ASTRAGAL, functionName: 'timing', args: [BigInt(r)] }),
  ]));
  return { round, timing: timing.map(Number) };
}

async function mySeat(seat) {
  const info = await spaced(() => publicClient.readContract({ ...REGISTRY, functionName: 'seatInfo', args: [seat] }));
  return info;
}

async function runLoop(secrets, seat) {
  needAddr();
  const account = accountFromSecrets(secrets);
  const wallet = walletFromSecrets(secrets);
  const state = await loadState(statePath, { acked: {}, posted: {}, shares: {} });
  log({ event: 'keeper-start', seat, keeper: account.address, api: apiUrl || 'direct-only' });
  const tickMs = process.env.LAB ? 2000 : 3000;
  for (;;) {
    try {
      const head = await headBlock();
      const last = Number(await spaced(() => publicClient.readContract({ ...ASTRAGAL, functionName: 'lastRound' })));
      for (let r = Math.max(1, last - 2); r <= last; r++) {
        const { round, timing } = await readRound(r);
        const [, commitEnd, ackEnd, revealEnd, reconEnd] = timing;
        // --- ACK phase ---
        if (head >= commitEnd && head < ackEnd && !state.acked[r]) {
          const info = await mySeat(seat);
          if (info.keeper.toLowerCase() !== account.address.toLowerCase()) { log({ event: 'not-my-seat', round: r, seat }); continue; }
          const logs = await spaced(() => publicClient.getLogs({
            address: astragalAddr, fromBlock: BigInt(timing[0]), toBlock: BigInt(head),
            events: [{ type: 'event', name: 'AnchorCommitted', inputs: ASTRAGAL_ABI.find((e) => e.name === 'AnchorCommitted').inputs }],
          })).catch(() => []);
          let mask = 0;
          const anchors = [];
          for (const l of logs) {
            const anchor = l.args.anchor; const index = Number(l.args.index);
            const envLogs = await spaced(() => publicClient.getLogs({
              address: astragalAddr, fromBlock: BigInt(timing[0]), toBlock: BigInt(head),
            })).catch(() => []);
            const env = envLogs.map((x) => { try { return decodeEventLog({ abi: ASTRAGAL_ABI, data: x.data, topics: x.topics }); } catch { return null; } })
              .find((d) => d?.eventName === 'EnvelopeSealed' && Number(d.args.r) === r && d.args.anchor.toLowerCase() === anchor.toLowerCase() && Number(d.args.seat) === seat);
            if (!env) continue;
            let y;
            try {
              const pt = await openShare({ envelope: env.args.envelope, kemSeed: secrets.kemSeed });
              const bytes = Buffer.from(pt.slice(2), 'hex');
              // Plaintext = abi.encode(uint8(1), round, dealer, uint8(seat), y): 5x32 bytes.
              if (bytes.length !== 160) continue;
              if (bytes[31] !== 1) continue;
              const ptRound = Number(bytes.readBigUInt64BE(56));
              const ptDealer = `0x${bytes.subarray(76, 96).toString('hex')}`;
              if (ptRound !== r || ptDealer.toLowerCase() !== anchor.toLowerCase()) continue;
              if (bytes[127] !== seat) continue;
              y = BigInt(`0x${bytes.subarray(128).toString('hex')}`);
            } catch { continue; }
            const expect = shareCommit(astragalAddr, r, anchor, seat, y);
            const committed = l.args.shareCommits[seat - 1];
            if (expect.toLowerCase() !== committed.toLowerCase()) continue;
            mask |= 1 << index;
            anchors.push(anchor);
            state.shares[`${r}:${anchor}`] = { seat, y: y.toString() };
          }
          if (mask !== 0 || anchors.length > 0) {
            const deadline = head + 30;
            const local = ackDigest(astragalAddr, r, seat, account.address, mask, deadline);
            const onchain = await spaced(() => publicClient.readContract({ ...ASTRAGAL, functionName: 'digestAck', args: [BigInt(r), seat, account.address, mask, BigInt(deadline)] }));
            if (local.toLowerCase() !== onchain.toLowerCase()) { log({ event: 'ack-digest-mismatch-refuse', round: r }); continue; }
            const sig = await signMldsa(secrets, local);
            const body = { round: r, seat, mask, deadline, sig };
            try {
              const res = await postApi('/api/ack', body);
              log({ event: 'acked-via-relay', round: r, seat, mask, txHash: res.txHash });
            } catch {
              const hash = await wallet.writeContract({ ...ASTRAGAL, functionName: 'ack', args: [BigInt(r), seat, mask, BigInt(deadline), sig], gas: 319000n, gasPrice: await gasPrice13(), type: 'legacy' });
              log({ event: 'acked-direct', round: r, seat, mask, txHash: hash });
            }
            state.acked[r] = true;
            await saveState(statePath, state);
          }
        }
        // --- RECON phase ---
        if (head >= revealEnd && head < reconEnd) {
          for (const key of Object.keys(state.shares)) {
            const [rr, anchor] = key.split(':');
            if (Number(rr) !== r || state.posted[key]) continue;
            const a = await spaced(() => publicClient.readContract({ ...ASTRAGAL, functionName: 'anchorOf', args: [BigInt(r), anchor] }));
            if (a.state !== 3) continue; // Certified only
            const shareCommits = (await spaced(() => publicClient.getLogs({ address: astragalAddr, fromBlock: BigInt(timing[0]), toBlock: BigInt(head) })))
              .map((x) => { try { return decodeEventLog({ abi: ASTRAGAL_ABI, data: x.data, topics: x.topics }); } catch { return null; } })
              .find((d) => d?.eventName === 'AnchorCommitted' && d.args.anchor.toLowerCase() === anchor.toLowerCase());
            if (!shareCommits) continue;
            const { y } = state.shares[key];
            try {
              const res = await postApi('/api/share', { round: r, anchor, seat, y: `0x${BigInt(y).toString(16).padStart(64, '0')}`, shareCommits: shareCommits.args.shareCommits });
              log({ event: 'share-posted', round: r, anchor, seat, txHash: res.txHash });
            } catch {
              const hash = await wallet.writeContract({ ...ASTRAGAL, functionName: 'postShare', args: [BigInt(r), anchor, seat, BigInt(y), shareCommits.args.shareCommits], gas: 82500n, gasPrice: await gasPrice13(), type: 'legacy' });
              log({ event: 'share-posted-direct', round: r, anchor, seat, txHash: hash });
            }
            state.posted[key] = true;
            await saveState(statePath, state);
          }
          // Reconstruct when >= T posted (try once per anchor).
          for (const key of Object.keys(state.posted)) {
            const [rr, anchor] = key.split(':');
            if (Number(rr) !== r || state.reconstructed?.[key]) continue;
            const posted = [];
            for (let s = 1; s <= 5; s++) {
              const [ok, y] = await spaced(() => publicClient.readContract({ ...ASTRAGAL, functionName: 'sharePosted', args: [BigInt(r), anchor, s] }));
              if (ok) posted.push({ seat: s, y });
            }
            if (posted.length >= 3) {
              const xs = posted.slice(0, 3).map((p) => p.seat);
              const ys = posted.slice(0, 3).map((p) => p.y);
              // Interpolate at 0 via the integer relation: brute-force sClaim from local Lagrange.
              const sClaim = lagrangeAtZero(xs, ys);
              if (checkInterpolation(xs, ys, sClaim)) {
                const shareCommits = (await spaced(() => publicClient.getLogs({ address: astragalAddr, fromBlock: BigInt(timing[0]), toBlock: BigInt(head) })))
                  .map((x) => { try { return decodeEventLog({ abi: ASTRAGAL_ABI, data: x.data, topics: x.topics }); } catch { return null; } })
                  .find((d) => d?.eventName === 'AnchorCommitted' && d.args.anchor.toLowerCase() === anchor.toLowerCase());
                try {
                  const res = await postApi('/api/reconstruct', { round: r, anchor, seats: xs, sClaim: `0x${sClaim.toString(16).padStart(64, '0')}`, shareCommits: shareCommits.args.shareCommits });
                  log({ event: 'reconstructed', round: r, anchor, txHash: res.txHash });
                } catch (e) { log({ event: 'reconstruct-failed', round: r, anchor, error: String(e?.message ?? e).slice(0, 120) }); }
                state.reconstructed = { ...(state.reconstructed ?? {}), [key]: true };
                await saveState(statePath, state);
              }
            }
          }
        }
        // Erase round secrets after settle/finalize.
        if (head >= reconEnd && state.secrets?.[r]) {
          eraseRoundSecrets(state, r);
          await saveState(statePath, state);
        }
      }
    } catch (err) {
      log({ event: 'tick-error', error: String(err?.message ?? err).slice(0, 200) });
    }
    await sleep(tickMs);
  }
}

function lagrangeAtZero(xs, ys) {
  const P = 2n ** 256n - 189n;
  const mod = (x) => ((x % P) + P) % P;
  const inv = (a) => { let [old, nw] = [mod(a), 1n]; let [b, b2] = [P, 0n]; while (b !== 0n) { const q = old / b; [old, b] = [b, old - q * b]; [nw, b2] = [b2, nw - q * b2]; } return mod(nw); };
  let s = 0n;
  for (let i = 0; i < xs.length; i++) {
    let num = 1n, den = 1n;
    for (let j = 0; j < xs.length; j++) {
      if (i === j) continue;
      num = mod(num * BigInt(-xs[j]));
      den = mod(den * BigInt(xs[i] - xs[j]));
    }
    s = mod(s + ys[i] * num * inv(den));
  }
  return s;
}

const [secrets, seat] = await (async () => {
  if (cmd === 'init') {
    const { randomBytes } = await import('node:crypto');
    const secp = `0x${randomBytes(32).toString('hex')}`;
    const pqcSecret = randomBytes(32).toString('hex');
    const kemSeed = randomBytes(32).toString('hex');
    await (await import('node:fs/promises')).writeFile(secretsPath, JSON.stringify({ secp, pqcSecret, kemSeed }, null, 2), { mode: 0o600 });
    const account = accountFromSecrets({ secp });
    console.log(JSON.stringify({ secpAddress: account.address, qor1: toQor1(account.address), note: 'keys written to secrets file (mode 600); addresses only printed' }));
    process.exit(0);
  }
  return [await loadSecrets(secretsPath), Number(flag('--seat') ?? process.env.KEEPER_SEAT ?? 0)];
})();

if (cmd === 'check') {
  needAddr();
  const account = accountFromSecrets(secrets);
  const qor1 = toQor1(account.address);
  const ks = await restGet(`/qorechain/pqc/v1/account/${qor1}`).catch(() => null);
  const kem = await kemKeyOf(qor1);
  const bal = await publicClient.getBalance({ address: account.address });
  console.log(JSON.stringify({
    address: account.address, qor1,
    pqRegistered: Boolean(ks?.key?.public_key ?? ks?.public_key),
    kemOnChain: Boolean(kem),
    kemKeyHash: kem ? kemKeyHash(kem) : null,
    balanceQor: (Number(bal) / 1e18).toFixed(6),
  }, null, 2));
  process.exit(0);
}
if (cmd === 'register') {
  // MsgRegisterPQCKeyV2 with PoP + MsgRegisterKEMKey, hybrid-signed via
  // @qorechain/sdk EthNativeSigner. Full flow needs the SDK; this scaffold
  // prints the exact steps and exits non-zero until the SDK path is wired
  // (Phase 4 step 2, after npm ci). Never print secrets.
  console.log(JSON.stringify({ error: 'register needs @qorechain/sdk (EthNativeSigner, buildRegisterPqcKeyMsg, signProofOfPossession, pqcMsg.registerKemKey); wire in Phase 4 after npm ci', account: accountFromSecrets(secrets).address }));
  process.exit(2);
}
if (cmd === 'claim-seat') {
  needAddr();
  if (!seat || !flag('--refund')) { console.error('usage: claim-seat --seat N --refund 0x...'); process.exit(2); }
  const wallet = walletFromSecrets(secrets);
  const account = accountFromSecrets(secrets);
  const kem = await kemKeyOf(toQor1(account.address));
  if (!kem) { console.error('no KEM key registered on chain; run register first'); process.exit(2); }
  const head = await headBlock();
  const deadline = head + 100;
  const nonce = await publicClient.readContract({ ...REGISTRY, functionName: 'nonces', args: [account.address] }).catch(() => 0n);
  const { seatClaimDigest } = await import('../backend/src/proto.mjs');
  const digest = seatClaimDigest(registryAddr, seat, account.address, kemKeyHash(kem), flag('--refund'), nonce, deadline);
  const sig = await signMldsa(secrets, digest);
  const hash = await wallet.writeContract({ ...REGISTRY, functionName: 'claimSeat', args: [seat, account.address, kemKeyHash(kem), flag('--refund'), BigInt(deadline), sig], value: 1000000000000000000n, gas: 400000n, gasPrice: await gasPrice13(), type: 'legacy' });
  log({ event: 'seat-claimed', seat, txHash: hash });
  process.exit(0);
}
if (cmd === 'leave') {
  needAddr();
  if (!seat) { console.error('usage: leave --seat N'); process.exit(2); }
  const wallet = walletFromSecrets(secrets);
  const account = accountFromSecrets(secrets);
  const head = await headBlock();
  const deadline = head + 100;
  const nonce = await publicClient.readContract({ ...REGISTRY, functionName: 'nonces', args: [account.address] }).catch(() => 0n);
  const { seatLeaveDigest } = await import('../backend/src/proto.mjs');
  const digest = seatLeaveDigest(registryAddr, seat, account.address, nonce, deadline);
  const sig = await signMldsa(secrets, digest);
  const hash = await wallet.writeContract({ ...REGISTRY, functionName: 'leaveSeat', args: [seat, BigInt(deadline), sig], gas: 200000n, gasPrice: await gasPrice13(), type: 'legacy' });
  log({ event: 'seat-left', seat, txHash: hash });
  process.exit(0);
}
if (cmd === 'run') {
  if (!seat) { console.error('usage: run --seat N [--relay URL]'); process.exit(2); }
  await runLoop(secrets, seat);
}
console.error('usage: keeper.mjs <init|register|check|claim-seat|run|leave> --secrets <file>');
process.exit(2);
