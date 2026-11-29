// QoreX signArbitrary live probe (wallet gate, WALLET_DECISION_OUR_ENTRIES.md).
//
// The gate, before any wallet flow is built: ONE live probe of signArbitrary
// from the REAL QoreX extension on testnet, the signature verified by the
// deployed contract, the tx hash recorded. The SIGNING happens in the user's
// Chrome (a subagent cannot run it); this script prepares everything else
// and verifies + submits what comes back.
//
// Why the bytes line up (QoreSign message-signing-v1, stable):
//   signArbitrary(chainId, address, data) returns a hybrid signature whose
//   ML-DSA-87 half signs UTF-8("qorechain-msg-v1|" + chainId + "|" + data).
//   Astragal's commitGuest verifies, via pqcVerify (0x0A01), a signature
//   over PqLib.message(digest) = "qorechain-msg-v1|qorechain-diana|0x" +
//   64 lowercase hex of digestGuest(...). So with chainId =
//   "qorechain-diana" and data = "0x<digestGuest hex>" (66 ASCII bytes),
//   the ML-DSA half signs EXACTLY the 99 bytes commitGuest verifies.
//   No adaptation layer, no re-encoding: the probe is byte-exact.
//   The returned JSON shape is { signatureType: "ml-dsa-87-hybrid",
//   classical: { keyType, publicKey: b64, signature: b64 },
//   pq: { algorithmId: 1, signature: b64 } } — the pq.signature (4,627 B)
//   is what goes into commitGuest.
//
// Flow:
//   1. prepare --guest-evm 0x... --guest-qor1 qor1... [--round N]
//      Picks an open round (or opens one via the relay), checks the guest's
//      on-chain key status (registered, algoId 1, possessionProven, 2,592 B
//      pk — BLOCKER if not, with the fix), generates a fresh one-use secret
//      (rejection-sampled < P, never printed), computes secretCommit +
//      digestGuest + the exact 66-char data string, and prints the browser
//      snippet for the coordinator. State (incl. the secret) goes to
//      ~/workspace/user/files/qorex-probe-state.json (mode 600, outside the
//      repo, never committed); evidence (no secret) goes to
//      evidence/qorex-probe.json.
//   2. In Chrome (coordinator): switch QoreX to testnet (extension:
//      Developer mode — tap the version number 7 times — then "Switch to
//      testnet (diana)"), run the snippet, paste the returned JSON back.
//   3. submit --sig <file.json|json|base64|hex>
//      Verifies the ML-DSA half against the 99-byte message via the LIVE
//      PqLibHarness (eth_call, no tx), then POSTs /api/commit/guest
//      (relayer submits commitGuest; the guest address is explicit in the
//      call, so the relay CAN submit it — _requireSig checks the guest's
//      key, not msg.sender). Records the commit tx hash + block.
//   4. reveal — after commitEnd, POSTs /api/reveal/guest with the secret
//      from the state file, so the round value includes the guest.
//   5. status — live round + key-status + commit/reveal state.
//   verify --sig ... — step 3's verification only, no submit.
//
// Fallback (never waived silently): if the extension cannot switch to
// testnet, signArbitrary is absent, or the key is unregistered and cannot
// be registered from QoreX, prepare/submit print the exact blocker and
// exit non-zero. The fallback is browser-held keys signing (Pattern C),
// labelled honestly — it is a different probe, not this one.
//
// No private keys are used or read here. The only secret is the fresh
// probe secret, kept in the state file only (mode 600, outside the repo).
// Usage examples are in docs/QOREX_PROBE.md.
import { readFile, writeFile, chmod } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { randomBytes } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(join(ROOT, 'contracts', 'package.json'));
const { createPublicClient, http, keccak256, encodeAbiParameters, stringToHex, getAddress, publicKeyToAddress } = require('viem');
const { secretCommit } = await import('../packages/proto/src/digests.mjs');

const RPC = 'https://evm-testnet.qore.host';
const API = (process.env.API_URL ?? 'https://astragal-api.onrender.com').replace(/\/$/, '');
const CORE = '0xd800512a7a9437d5645102310f84c5d6a4c09a74';
const VIEWS = '0x9e9ef0e039e1cd60ec15934ffc8bb7979e91430d';
const HARNESS = '0xd857910962c0731d7ca6f387f3165fb19d4534e3'; // PqLibHarness (P6)
const VERIFY_PC = '0x0000000000000000000000000000000000000a01';
const KEYS_PC = '0x0000000000000000000000000000000000000a02';
const CHAIN_ID = 'qorechain-diana';
const P = 2n ** 256n - 189n; // Shamir field prime (Spec 2.3)
const STATE_PATH = join(process.env.HOME ?? '', 'workspace', 'user', 'files', 'qorex-probe-state.json');
const EVIDENCE_PATH = join(ROOT, 'evidence', 'qorex-probe.json');

const c = createPublicClient({ transport: http(RPC) });
const harnessAbi = JSON.parse(await readFile(join(ROOT, 'contracts', 'out', 'PqLibHarness.sol', 'PqLibHarness.json'), 'utf8')).abi;
const viewsAbi = [
  { type: 'function', name: 'status', stateMutability: 'view', inputs: [{ type: 'uint64' }], outputs: [{ type: 'uint8' }] },
  { type: 'function', name: 'timing', stateMutability: 'view', inputs: [{ type: 'uint64' }], outputs: [{ type: 'uint64' }, { type: 'uint64' }, { type: 'uint64' }, { type: 'uint64' }, { type: 'uint64' }] },
  { type: 'function', name: 'digestGuest', stateMutability: 'view', inputs: [{ type: 'uint64' }, { type: 'address' }, { type: 'bytes32' }, { type: 'uint64' }], outputs: [{ type: 'bytes32' }] },
  { type: 'function', name: 'lastRound', stateMutability: 'view', inputs: [], outputs: [{ type: 'uint64' }] },
];

const log = (o) => console.log(JSON.stringify(o));
const flag = (args, n) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : null; };
async function apiPost(path, body) {
  const res = await fetch(`${API}${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`${path} HTTP ${res.status}: ${JSON.stringify(j.error ?? j).slice(0, 300)}`);
  return j;
}
async function loadState() {
  try { return JSON.parse(await readFile(STATE_PATH, 'utf8')); } catch { return null; }
}
async function saveState(s) {
  await writeFile(STATE_PATH, `${JSON.stringify(s, null, 2)}\n`, { mode: 0o600 });
  await chmod(STATE_PATH, 0o600);
}
async function saveEvidence(e) {
  await writeFile(EVIDENCE_PATH, `${JSON.stringify(e, null, 2)}\n`);
}
function keccakOf(buf) {
  return keccak256(buf);
}

async function keyStatus(guestEvm) {
  // Harness keyStatus returns ONE tuple: viem gives back an object with
  // NAMED props (ok, registered, algoId, possessionProven, pubkey) for a
  // struct return — NOT a bare array (the bare-array trap applies to
  // multi-value returns like timing()/randomness(), not to single tuples).
  // Read named-first with a positional fallback, as ops/p6-verify-gas.mjs does.
  const ks = await c.readContract({
    address: HARNESS, abi: harnessAbi, functionName: 'keyStatus', args: [KEYS_PC, guestEvm],
  });
  const ok = ks.ok ?? ks[0];
  const registered = ks.registered ?? ks[1];
  const algoId = ks.algoId ?? ks[2];
  const possessionProven = ks.possessionProven ?? ks[3];
  const pubkey = ks.pubkey ?? ks[4];
  return { ok, registered, algoId, possessionProven, pubkey, pkBytes: (pubkey.length - 2) / 2 };
}

async function prepare(args) {
  const guestEvmRaw = flag(args, '--guest-evm');
  if (!guestEvmRaw) throw new Error('--guest-evm 0x... is required (from QoreX eth_requestAccounts in the browser step)');
  const guestEvm = getAddress(guestEvmRaw);
  const guestQor1 = flag(args, '--guest-qor1') ?? '';
  if (!/^qor1[0-9a-z]{38}$/.test(guestQor1)) throw new Error('--guest-qor1 must be a qor1 address (from QoreX getKey)');
  const head = Number(await c.getBlockNumber());
  const last = Number(await c.readContract({ address: VIEWS, abi: viewsAbi, functionName: 'lastRound' }));
  let round = Number(flag(args, '--round') ?? 0);
  let timing;
  if (round) {
    const st = Number(await c.readContract({ address: VIEWS, abi: viewsAbi, functionName: 'status', args: [BigInt(round)] }));
    timing = (await c.readContract({ address: VIEWS, abi: viewsAbi, functionName: 'timing', args: [BigInt(round)] })).map(Number);
    if (st !== 1 || head >= timing[1] - 30) throw new Error(`round ${round} not usable: status ${st}, head ${head}, commitEnd ${timing[1]} (need Open with >= 30 commit blocks left)`);
  } else if (last) {
    const st = Number(await c.readContract({ address: VIEWS, abi: viewsAbi, functionName: 'status', args: [BigInt(last)] }));
    const t = (await c.readContract({ address: VIEWS, abi: viewsAbi, functionName: 'timing', args: [BigInt(last)] })).map(Number);
    if (st === 1 && head < t[1] - 30) { round = last; timing = t; }
  }
  if (!round) {
    log({ event: 'qorex-probe-opening-round', reason: 'no open round with >= 30 commit blocks left' });
    const j = await apiPost('/api/open', {});
    round = Number(await c.readContract({ address: VIEWS, abi: viewsAbi, functionName: 'lastRound' }));
    timing = (await c.readContract({ address: VIEWS, abi: viewsAbi, functionName: 'timing', args: [BigInt(round)] })).map(Number);
    log({ event: 'qorex-probe-round-opened', round, openTx: j.txHash, openBlock: timing[0], commitEnd: timing[1] });
  }
  const [openBlock, commitEnd, ackEnd, revealEnd, reconEnd] = timing;
  // Gate pre-check: the guest's PQC key must already be registered with PoP.
  const ks = await keyStatus(guestEvm);
  log({ event: 'qorex-probe-keystatus', guestEvm, guestQor1, ...{ ok: ks.ok, registered: ks.registered, algoId: ks.algoId, pkBytes: ks.pkBytes, possessionProven: ks.possessionProven } });
  if (!ks.ok || !ks.registered || ks.algoId !== 1 || !ks.possessionProven || ks.pkBytes !== 2592) {
    console.error('BLOCKER: guest PQC key is not PoP-true on chain. Fix: in QoreX, send one transaction from this account first (signAndBroadcast registers the key on its first transaction), then re-run prepare. If the account has never transacted on qorechain-diana, signArbitrary will fail with 4100 pqc-key-missing.');
    process.exit(2);
  }
  // Fresh one-use secret (rejection-sampled < P). Never printed.
  let secret;
  do { secret = BigInt(`0x${randomBytes(32).toString('hex')}`); } while (secret >= P);
  const secretHex = `0x${secret.toString(16).padStart(64, '0')}`;
  const sc = secretCommit(9800, CORE, round, guestEvm, secret);
  const deadline = BigInt(head + 1000);
  const digest = await c.readContract({ address: VIEWS, abi: viewsAbi, functionName: 'digestGuest', args: [BigInt(round), guestEvm, sc, deadline] });
  const msgBytes = await c.readContract({ address: HARNESS, abi: harnessAbi, functionName: 'message', args: [digest] });
  const data = `0x${digest.slice(2).toLowerCase()}`;
  const expect = new TextEncoder().encode(`qorechain-msg-v1|qorechain-diana|${data}`);
  if (msgBytes.length !== 200 || Buffer.from(msgBytes.slice(2), 'hex').length !== 99 || !Buffer.from(msgBytes.slice(2), 'hex').equals(Buffer.from(expect))) {
    throw new Error(`harness message() mismatch: got ${msgBytes.length} hex chars, expected the 99-byte qorechain-msg-v1|qorechain-diana|${data}`);
  }
  const state = {
    probe: 'qorex-signArbitrary', chainId: CHAIN_ID, round, guestEvm, guestQor1,
    secret: secretHex, secretCommit: sc, deadline: deadline.toString(), digest, data,
    msgBytes, openBlock, commitEnd, ackEnd, revealEnd, reconEnd,
    preparedAt: new Date().toISOString(), preparedHead: head,
  };
  await saveState(state);
  const { secret: _omit, ...evidence } = state;
  await saveEvidence({ ...evidence, keyStatus: { ok: ks.ok, registered: ks.registered, algoId: ks.algoId, pkBytes: ks.pkBytes, possessionProven: ks.possessionProven } });
  log({ event: 'qorex-probe-prepared', round, guestEvm, guestQor1, digest, data, msgBytes, deadline: deadline.toString(), commitEnd, stateFile: STATE_PATH, evidenceFile: EVIDENCE_PATH });
  console.log(`\n--- BROWSER STEP (coordinator, user's Chrome) ---\n1. In QoreX: switch to testnet first — Developer mode (tap the version number 7 times) -> "Switch to testnet (diana)". A TESTNET banner must show.\n2. Open any https page (e.g. the Astragal frontend), open the console, paste:\n\nconst DATA = '${data}';\nconst CHAIN = 'qorechain-diana';\nconst native = window.qorex?.native;\nif (!native) throw new Error('QoreX not detected');\nconsole.log('capabilities:', native.capabilities);\nawait native.enable(CHAIN);\nconst key = await native.getKey(CHAIN);\nconsole.log('qor1:', key.bech32Address, 'algo:', key.algo, 'pubkey:', JSON.stringify(key));\nconst evm = window.qorex.evm;\nconst [evmAddr] = await evm.request({ method: 'eth_requestAccounts' });\nconsole.log('evm:', evmAddr);\nconst sig = await native.signArbitrary(CHAIN, key.bech32Address, DATA);\nconsole.log('SIGNATURE_JSON=' + JSON.stringify(sig));\n\n3. Copy the SIGNATURE_JSON=... line (whole JSON object) and run:\n   node ops/qorex-probe.mjs submit --sig '<that JSON>'\n   (or save it to a file and pass --sig <file>)\n4. Commit window ends at block ${commitEnd} (head ${head} now, ~${Math.max(0, commitEnd - head)} blocks left). If the window passes before submit, re-run prepare.\n   Full runbook: docs/QOREX_PROBE.md\n`);
}

function parseSigInput(raw) {
  // Accepts: a path to a JSON file, inline JSON, or a bare base64/hex ML-DSA sig.
  let text = raw;
  try {
    const f = require('node:fs').readFileSync(raw, 'utf8');
    text = f;
  } catch { /* not a file path */ }
  text = text.trim().replace(/^SIGNATURE_JSON=/, '');
  try {
    const j = JSON.parse(text);
    const cands = [
      ['pq.signature', j?.pq?.signature],
      ['pq_signature', j?.pq_signature],
      ['pqSignature', j?.pqSignature],
      ['signature', j?.signature],
    ];
    for (const [field, v] of cands) {
      if (typeof v !== 'string') continue;
      const buf = Buffer.from(v, 'base64');
      if (buf.length === 4627) return { sigHex: `0x${buf.toString('hex')}`, field, algorithmId: j?.pq?.algorithmId ?? j?.algorithmId ?? null, classical: j?.classical ?? null, rawJson: j };
      const hex = Buffer.from(v.replace(/^0x/, ''), 'hex');
      if (hex.length === 4627) return { sigHex: `0x${hex.toString('hex')}`, field, algorithmId: j?.pq?.algorithmId ?? j?.algorithmId ?? null, classical: j?.classical ?? null, rawJson: j };
    }
    throw new Error(`no 4,627-byte ML-DSA signature found in the JSON (fields present: ${Object.keys(j).join(',')}; pq keys: ${j?.pq ? Object.keys(j.pq).join(',') : 'n/a'})`);
  } catch (e) {
    if (e.message.startsWith('no 4,627-byte')) throw e;
    const b64 = Buffer.from(text, 'base64');
    if (b64.length === 4627) return { sigHex: `0x${b64.toString('hex')}`, field: 'bare-base64', algorithmId: null, classical: null, rawJson: null };
    const hex = Buffer.from(text.replace(/^0x/, ''), 'hex');
    if (hex.length === 4627) return { sigHex: `0x${hex.toString('hex')}`, field: 'bare-hex', algorithmId: null, classical: null, rawJson: null };
    throw new Error(`--sig not recognised: expected the signArbitrary JSON object, a 4,627-byte base64 signature, or a 4,627-byte hex signature (got ${text.length} chars)`);
  }
}

async function verifySig(state, sigInput) {
  const parsed = parseSigInput(sigInput);
  if (parsed.algorithmId !== null && parsed.algorithmId !== 1) throw new Error(`pq.algorithmId is ${parsed.algorithmId}, expected 1 (ML-DSA-87)`);
  const sigBytes = (parsed.sigHex.length - 2) / 2;
  if (sigBytes !== 4627) throw new Error(`ML-DSA signature is ${sigBytes} bytes, expected 4627`);
  // Best-effort classical cross-check: the secp pubkey must derive to the guest EVM address.
  let classicalOk = null;
  try {
    const pubB64 = parsed.classical?.publicKey;
    if (pubB64 && typeof publicKeyToAddress === 'function') {
      const derived = publicKeyToAddress(`0x${Buffer.from(pubB64, 'base64').toString('hex')}`);
      classicalOk = derived.toLowerCase() === state.guestEvm.toLowerCase();
    }
  } catch { classicalOk = null; }
  const ks = await keyStatus(state.guestEvm);
  if (!ks.ok || !ks.registered || ks.algoId !== 1 || !ks.possessionProven) throw new Error(`guest key status no longer PoP-true at submit time: ${JSON.stringify({ ok: ks.ok, registered: ks.registered, algoId: ks.algoId, possessionProven: ks.possessionProven })}`);
  const ok = await c.readContract({
    address: HARNESS, abi: harnessAbi, functionName: 'verify',
    args: [VERIFY_PC, ks.pubkey, parsed.sigHex, state.msgBytes],
  });
  const result = {
    field: parsed.field, algorithmId: parsed.algorithmId, sigBytes, sigKeccak: keccakOf(parsed.sigHex),
    classicalDerivesToGuest: classicalOk, keyStatus: { ok: ks.ok, registered: ks.registered, algoId: ks.algoId, pkBytes: ks.pkBytes, possessionProven: ks.possessionProven },
    msgBytes: state.msgBytes, harnessVerify: ok,
  };
  log({ event: 'qorex-probe-verified', ...result });
  return { parsed, result };
}

async function submit(args) {
  const state = await loadState();
  if (!state) throw new Error('no probe state — run prepare first');
  const sigInput = flag(args, '--sig');
  if (!sigInput) throw new Error('--sig <signArbitrary JSON | file | base64 | hex> is required');
  const head = Number(await c.getBlockNumber());
  if (head >= state.commitEnd) throw new Error(`commit window passed: head ${head} >= commitEnd ${state.commitEnd} (round ${state.round}). Re-run prepare for a fresh round.`);
  if (head > Number(state.deadline)) throw new Error(`sig deadline passed: head ${head} > deadline ${state.deadline}. Re-run prepare.`);
  const { parsed, result } = await verifySig(state, sigInput);
  if (!result.harnessVerify) {
    console.error('BLOCKER: the ML-DSA half does NOT verify over the 99-byte commit message. Possible causes: the extension signed different data (check DATA was exactly the 66-char digest string and chainId was qorechain-diana), or the account that signed is not the guest address. Do NOT submit — a commitGuest with this sig would revert. Recorded in evidence for diagnosis.');
    await saveEvidence({ ...state, secret: undefined, verification: result, submitted: false });
    process.exit(3);
  }
  const r = await apiPost('/api/commit/guest', {
    round: state.round, guest: state.guestEvm, secretCommit: state.secretCommit,
    deadline: Number(state.deadline), sig: parsed.sigHex,
  });
  log({ event: 'qorex-probe-committed', round: state.round, txHash: r.txHash, blockNumber: r.blockNumber, gasUsed: r.gasUsed });
  state.commitTx = r.txHash; state.commitBlock = r.blockNumber; state.commitGasUsed = r.gasUsed;
  await saveState(state);
  const ev = { ...state, secret: undefined, verification: result, commitTx: r.txHash, commitBlock: r.blockNumber, commitGasUsed: r.gasUsed };
  delete ev.secret;
  await saveEvidence(ev);
  console.log(`\nCOMMIT TX: ${r.txHash} (block ${r.blockNumber})\nVerify it: https://explore.qore.network/tx/${r.txHash}\nNext: after commitEnd (block ${state.commitEnd}), run: node ops/qorex-probe.mjs reveal\n`);
}

async function reveal() {
  const state = await loadState();
  if (!state) throw new Error('no probe state — run prepare first');
  if (state.revealTx) { console.log(`already revealed: ${state.revealTx}`); return; }
  const head = Number(await c.getBlockNumber());
  if (head < state.commitEnd) throw new Error(`too early: guest reveal opens at block ${state.commitEnd}, head is ${head}`);
  if (head >= state.revealEnd) throw new Error(`reveal window passed: head ${head} >= revealEnd ${state.revealEnd}`);
  const r = await apiPost('/api/reveal/guest', { round: state.round, guest: state.guestEvm, secret: state.secret });
  state.revealTx = r.txHash; state.revealBlock = r.blockNumber;
  await saveState(state);
  const ev = JSON.parse(await readFile(EVIDENCE_PATH, 'utf8').catch(() => '{}'));
  await saveEvidence({ ...ev, revealTx: r.txHash, revealBlock: r.blockNumber });
  log({ event: 'qorex-probe-revealed', round: state.round, txHash: r.txHash, blockNumber: r.blockNumber });
}

async function status() {
  const state = await loadState();
  if (!state) { console.log('no probe state — run prepare first'); return; }
  const head = Number(await c.getBlockNumber());
  const st = Number(await c.readContract({ address: VIEWS, abi: viewsAbi, functionName: 'status', args: [BigInt(state.round)] }));
  const ks = await keyStatus(state.guestEvm);
  const logs = await c.getLogs({ address: CORE, fromBlock: BigInt(state.openBlock), toBlock: BigInt(head) }).catch(() => []);
  const committed = logs.some((l) => l.topics[0] === keccak256(stringToHex('GuestCommitted(uint64,address,bytes32)')));
  log({ event: 'qorex-probe-status', round: state.round, head, status: st, commitEnd: state.commitEnd, revealEnd: state.revealEnd, keyStatusPoP: ks.possessionProven, guestCommittedLogSeen: committed, commitTx: state.commitTx ?? null, revealTx: state.revealTx ?? null });
}

const [cmd, ...args] = process.argv.slice(2);
try {
  if (cmd === 'prepare') await prepare(args);
  else if (cmd === 'verify') { const s = await loadState(); if (!s) throw new Error('no probe state — run prepare first'); const sig = flag(args, '--sig'); if (!sig) throw new Error('--sig is required'); await verifySig(s, sig); }
  else if (cmd === 'submit') await submit(args);
  else if (cmd === 'reveal') await reveal();
  else if (cmd === 'status') await status();
  else throw new Error('usage: node ops/qorex-probe.mjs <prepare|verify|submit|reveal|status> [--guest-evm 0x... --guest-qor1 qor1... --round N --sig <json|file>]');
} catch (e) {
  console.error(`qorex-probe ${cmd ?? ''} FAILED: ${e.message}`);
  process.exit(1);
}
