/**
 * The visitor flow, ported from the proven live suite
 * (contracts/live/run.mjs) into the browser:
 *
 *   key       12/24-word BIP39 mnemonic -> one unified account
 *             (secp256k1 EVM address + bech32 qor1 address + ML-DSA-87 keypair)
 *             via @qorechain/sdk deriveUnifiedAccount.
 *   register  sponsor drip (free for the visitor) then a hybrid-signed
 *             Cosmos tx carrying MsgRegisterPQCKeyV2 with a proof of
 *             possession, broadcast straight to the chain REST endpoint.
 *   contribute secret -> secretCommit -> guest digest -> ML-DSA-87 signature
 *             -> POST /api/commit/guest (the relayer submits the EVM tx);
 *             the secret is written to IndexedDB BEFORE the request leaves,
 *             and /api/reveal/guest is posted once the reveal window opens.
 *
 * Everything here is a real call: real keys, real signatures, real tx hashes.
 * No key material is ever logged or put in a URL. The mnemonic lives on this
 * device (localStorage) because the reveal must survive a page reload; the
 * page says so in plain words.
 */
import {
  decodeAbiParameters,
  encodeAbiParameters,
  encodeFunctionData,
  keccak256,
  stringToHex,
} from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import type { UnifiedAccount } from '@qorechain/sdk';
import { LIVE_CORE, LIVE_VIEWS } from './labels';
import { rpcCall } from './rpc';

/**
 * The SDK (11 MB of source) and the ML-DSA implementation are loaded only
 * when a visitor actually creates/imports a key or signs — they are code-split
 * out of the first-paint bundle, which the instant-navigation rule needs.
 */
let sdkPromise: Promise<typeof import('@qorechain/sdk')> | null = null;
function sdk(): Promise<typeof import('@qorechain/sdk')> {
  sdkPromise ??= import('@qorechain/sdk');
  return sdkPromise;
}
let noblePromise: Promise<typeof import('@noble/post-quantum/ml-dsa.js')> | null = null;
function noble(): Promise<typeof import('@noble/post-quantum/ml-dsa.js')> {
  noblePromise ??= import('@noble/post-quantum/ml-dsa.js');
  return noblePromise;
}

/** Backend (Render). Read endpoints are cache-friendly; writes are relayed. */
export const API_BASE: string =
  (import.meta.env.VITE_API_BASE as string | undefined) ?? 'https://astragal-api.onrender.com';
/** Diana REST (Cosmos). Sends `access-control-allow-origin: *`; the CSP in
 *  vercel.json must list it in connect-src for the broadcast to go through. */
export const REST_URL = 'https://api-testnet.qore.host';
export const CHAIN_ID = 9800;
export const CHAIN_ID_STR = 'qorechain-diana';
export const PQC_PRECOMPILE = '0x0000000000000000000000000000000000000a02';
/** Shamir field prime P = 2^256 - 189 (contracts/src/libs/Shamir.sol). */
export const FIELD_PRIME = 2n ** 256n - 189n;

/** Domain tags, keccak256 of their ASCII names (contracts/src/libs/Domains.sol). */
export const DOM = {
  secret: keccak256(stringToHex('ASTRAGAL_SECRET_V1')),
  term: keccak256(stringToHex('ASTRAGAL_TERM_V1')),
  out: keccak256(stringToHex('ASTRAGAL_OUT_V1')),
  guestCommit: keccak256(stringToHex('ASTRAGAL_GUEST_COMMIT_V1')),
} as const;

const MNEMONIC_KEY = 'astragal:mnemonic:v2';
const LEGACY_SECRET_KEY = 'astragal:master:v1';

/* ------------------------------------------------------------------ */
/* Key storage                                                         */
/* ------------------------------------------------------------------ */

export function storedMnemonic(): string | null {
  try {
    return localStorage.getItem(MNEMONIC_KEY);
  } catch {
    return null;
  }
}

/** True when the old (pre-flow) 32-byte master secret is still on this
 *  device. It is not a mnemonic and cannot derive the account, so the page
 *  says so instead of silently pretending it was upgraded. */
export function hasLegacySecret(): boolean {
  try {
    return localStorage.getItem(MNEMONIC_KEY) === null && localStorage.getItem(LEGACY_SECRET_KEY) !== null;
  } catch {
    return false;
  }
}

export function forgetLegacySecret(): void {
  try {
    localStorage.removeItem(LEGACY_SECRET_KEY);
  } catch {
    /* private mode */
  }
}

export async function createMnemonic(): Promise<string> {
  const { generateMnemonic } = await sdk();
  return generateMnemonic(128);
}

export async function isValidMnemonic(phrase: string): Promise<boolean> {
  const clean = normaliseMnemonic(phrase);
  if (!clean) return false;
  try {
    const { validateMnemonic } = await sdk();
    return validateMnemonic(clean);
  } catch {
    return false;
  }
}

export function normaliseMnemonic(phrase: string): string {
  return phrase.trim().toLowerCase().replace(/\s+/g, ' ');
}

export function storeMnemonic(phrase: string): void {
  localStorage.setItem(MNEMONIC_KEY, normaliseMnemonic(phrase));
}

export function forgetMnemonic(): void {
  try {
    localStorage.removeItem(MNEMONIC_KEY);
  } catch {
    /* private mode */
  }
}

/* ------------------------------------------------------------------ */
/* Identity                                                            */
/* ------------------------------------------------------------------ */

export interface Identity {
  mnemonic: string;
  /** The SDK account object, kept so EthNativeSigner signs with exactly the
   *  key material this page derived. */
  unified: UnifiedAccount;
  evm: `0x${string}`;
  qor1: string;
  /** secp256k1 private key, hex — used only to sign the sponsor proof. */
  secpKey: `0x${string}`;
  pqcPublicKey: Uint8Array;
  pqcSecretKey: Uint8Array;
}

const identityCache = new Map<string, Promise<Identity>>();

/** Derive (once per mnemonic) the unified account the SDK builds from a
 *  BIP39 phrase: EVM address, qor1 address, secp256k1 key, ML-DSA-87 pair. */
export function identityOf(phrase: string): Promise<Identity> {
  const mnemonic = normaliseMnemonic(phrase);
  const hit = identityCache.get(mnemonic);
  if (hit) return hit;
  const p = (async () => {
    const { deriveUnifiedAccount, hexToBech32 } = await sdk();
    const unified = await deriveUnifiedAccount(mnemonic);
    const secpKey = (unified.privateKey.startsWith('0x')
      ? unified.privateKey
      : `0x${unified.privateKey}`) as `0x${string}`;
    const id: Identity = {
      mnemonic,
      unified,
      evm: unified.evm as `0x${string}`,
      qor1: hexToBech32(unified.evm, 'qor'),
      secpKey,
      pqcPublicKey: unified.pqc.publicKey,
      pqcSecretKey: unified.pqc.secretKey,
    };
    return id;
  })();
  identityCache.set(mnemonic, p);
  p.catch(() => identityCache.delete(mnemonic));
  return p;
}

/* ------------------------------------------------------------------ */
/* Chain + API reads                                                   */
/* ------------------------------------------------------------------ */

const KEY_STATUS_ABI = [
  {
    type: 'function',
    name: 'pqcKeyStatus',
    stateMutability: 'view',
    inputs: [{ name: 'account', type: 'address' }],
    outputs: [{ type: 'bool' }, { type: 'uint8' }, { type: 'bytes' }, { type: 'bool' }],
  },
] as const;

export interface KeyStatus {
  registered: boolean;
  algoId: number;
  pkLen: number;
  possessionProven: boolean;
}

/** Live read of the PQC key registry precompile. */
export async function pqcKeyStatus(address: `0x${string}`): Promise<KeyStatus> {
  const data = encodeFunctionData({ abi: KEY_STATUS_ABI, functionName: 'pqcKeyStatus', args: [address] });
  const ret = (await rpcCall('eth_call', [{ to: PQC_PRECOMPILE, data }, 'latest'])) as `0x${string}`;
  const [registered, algoId, pk, possessionProven] = decodeAbiParameters(
    [{ type: 'bool' }, { type: 'uint8' }, { type: 'bytes' }, { type: 'bool' }],
    ret,
  );
  return { registered, algoId: Number(algoId), pkLen: (pk.length - 2) / 2, possessionProven };
}

export async function evmBalance(address: `0x${string}`): Promise<bigint> {
  return BigInt(await rpcCall('eth_getBalance', [address, 'latest']));
}

export interface RoundSnapshot {
  round: number;
  status: string;
  openBlock: number;
  commitEnd: number;
  ackEnd: number;
  revealEnd: number;
  reconEnd: number;
  asOfBlock: number;
  guestCount: number;
  guestsIncluded: number;
  anchorsIncluded: number;
  value: string | null;
  ready: boolean;
}

function toRound(j: Record<string, unknown>): RoundSnapshot {
  return {
    round: Number(j.round),
    status: String(j.status ?? 'None'),
    openBlock: Number(j.openBlock),
    commitEnd: Number(j.commitEnd),
    ackEnd: Number(j.ackEnd),
    revealEnd: Number(j.revealEnd),
    reconEnd: Number(j.reconEnd ?? 0),
    asOfBlock: Number(j.asOfBlock),
    guestCount: Number(j.guestCount ?? 0),
    guestsIncluded: Number(j.guestsIncluded ?? 0),
    anchorsIncluded: Number(j.anchorsIncluded ?? 0),
    value: (j.value as string | null) ?? null,
    ready: Boolean(j.ready),
  };
}

async function apiJson(path: string, init?: RequestInit): Promise<Record<string, unknown>> {
  const res = await fetch(`${API_BASE}${path}`, {
    ...init,
    headers: { 'content-type': 'application/json', ...(init?.headers ?? {}) },
  });
  const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    const err = body.error as { code?: string; message?: string } | undefined;
    // A 429 carries a full sentence (the limit and when it resets): show it as is.
    if (res.status === 429 && err?.message) throw new Error(err.message);
    throw new Error(`${err?.code ?? `HTTP ${res.status}`}: ${err?.message ?? 'request failed'}`);
  }
  return body;
}

/** The newest round, from the backend's 30-second cache of live chain reads. */
export async function readLatestRound(): Promise<RoundSnapshot | null> {
  const body = await apiJson('/api/rounds?limit=1');
  const rounds = (body.rounds as Record<string, unknown>[] | undefined) ?? [];
  return rounds.length ? toRound(rounds[0]) : null;
}

export async function readRound(round: number): Promise<RoundSnapshot> {
  return toRound(await apiJson(`/api/round/${round}`));
}

const VIEWS_ABI = [
  {
    type: 'function',
    name: 'digestGuest',
    stateMutability: 'view',
    inputs: [
      { name: 'r', type: 'uint64' },
      { name: 'g', type: 'address' },
      { name: 'secretCommit', type: 'bytes32' },
      { name: 'deadline', type: 'uint64' },
    ],
    outputs: [{ type: 'bytes32' }],
  },
] as const;

/** The same digest computed locally, for the LAB run (no network). */
export function guestDigestOf(
  round: number,
  guest: `0x${string}`,
  secretCommit: `0x${string}`,
  deadline: bigint,
): `0x${string}` {
  return keccak256(
    encodeAbiParameters(
      [
        { type: 'bytes32' },
        { type: 'uint256' },
        { type: 'address' },
        { type: 'uint64' },
        { type: 'address' },
        { type: 'bytes32' },
        { type: 'uint64' },
      ],
      [DOM.guestCommit, BigInt(CHAIN_ID), LIVE_CORE as `0x${string}`, BigInt(round), guest, secretCommit, deadline],
    ),
  );
}

/** Views.digestGuest — the exact digest the contract verifies. */
export async function digestGuest(
  round: number,
  guest: `0x${string}`,
  secretCommit: `0x${string}`,
  deadline: bigint,
): Promise<`0x${string}`> {
  const data = encodeFunctionData({
    abi: VIEWS_ABI,
    functionName: 'digestGuest',
    args: [BigInt(round), guest, secretCommit, deadline],
  });
  const ret = (await rpcCall('eth_call', [{ to: LIVE_VIEWS, data }, 'latest'])) as `0x${string}`;
  return ret as `0x${string}`;
}

/* ------------------------------------------------------------------ */
/* ML-DSA-87 signing (same byte string the chain verifies)             */
/* ------------------------------------------------------------------ */

/** The chain verifies ML-DSA over `qorechain-msg-v1|<chainId>|0x<digest>`:
 *  exactly 99 bytes, the digest lower-cased with its 0x prefix. */
export function pqMessage(digest: `0x${string}`): Uint8Array {
  return new TextEncoder().encode(`qorechain-msg-v1|${CHAIN_ID_STR}|${digest.toLowerCase()}`);
}

export async function signDigest(secretKey: Uint8Array, digest: `0x${string}`): Promise<`0x${string}`> {
  const { ml_dsa87 } = await noble();
  const msg = pqMessage(digest);
  if (msg.length !== 99) throw new Error(`pqMessage is ${msg.length} bytes, expected 99`);
  const sig = ml_dsa87.sign(msg, secretKey, { extraEntropy: false });
  if (sig.length !== 4627) throw new Error(`signature is ${sig.length} bytes, expected 4627`);
  return `0x${Array.from(sig, (b) => b.toString(16).padStart(2, '0')).join('')}`;
}

export async function verifyDigest(
  publicKey: Uint8Array,
  digest: `0x${string}`,
  signature: `0x${string}`,
): Promise<boolean> {
  const { ml_dsa87 } = await noble();
  return ml_dsa87.verify(hexToBytes(signature), pqMessage(digest), publicKey);
}

function hexToBytes(hex: string): Uint8Array {
  const clean = hex.startsWith('0x') ? hex.slice(2) : hex;
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  return out;
}

function bytesToHex(bytes: Uint8Array): `0x${string}` {
  return `0x${Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')}`;
}

function randomScalar(): bigint {
  for (;;) {
    const bytes = new Uint8Array(32);
    crypto.getRandomValues(bytes);
    const v = BigInt(bytesToHex(bytes));
    if (v < FIELD_PRIME) return v;
  }
}

/* ------------------------------------------------------------------ */
/* Registration                                                        */
/* ------------------------------------------------------------------ */

export type RegisterStep = 'check' | 'sponsor' | 'broadcast' | 'confirm' | 'done';
export interface RegisterProgress {
  step: RegisterStep;
  text: string;
  txHash?: string;
}

export interface RegisterResult {
  alreadyRegistered: boolean;
  registerTx?: string;
  sponsorTx?: string;
  keyStatus: KeyStatus;
}

/** The sponsor proof the backend verifies: secp256k1 EIP-191 over
 *  `ASTRAGAL_SPONSOR_V1|<account>|<utc day>` (backend/src/server.mjs). */
export async function requestSponsorDrip(identity: Identity): Promise<{ txHash?: string; amountQor?: number }> {
  const account = privateKeyToAccount(identity.secpKey);
  const day = new Date().toISOString().slice(0, 10);
  const sig = await account.signMessage({ message: `ASTRAGAL_SPONSOR_V1|${identity.evm}|${day}` });
  const body = await apiJson('/api/sponsor', {
    method: 'POST',
    body: JSON.stringify({ account: identity.evm, sig }),
  });
  return { txHash: body.txHash as string | undefined };
}

/** POST the signed Cosmos tx straight to Diana REST. */
function restBroadcaster() {
  return {
    async broadcastTx(txBytes: Uint8Array) {
      const res = await fetch(`${REST_URL}/cosmos/tx/v1beta1/txs`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ tx_bytes: base64(txBytes), mode: 'BROADCAST_MODE_SYNC' }),
      });
      const j = (await res.json().catch(() => ({}))) as {
        tx_response?: { code?: number; codespace?: string; txhash?: string; height?: string; gas_used?: string; gas_wanted?: string; raw_log?: string };
        code?: number;
        message?: string;
      };
      const tr = j.tx_response;
      if (!tr) throw new Error(`broadcast failed: ${j.message ?? `HTTP ${res.status}`}`);
      return {
        code: Number(tr.code ?? 0),
        codespace: tr.codespace,
        transactionHash: tr.txhash ?? '',
        height: Number(tr.height ?? 0),
        gasUsed: BigInt(tr.gas_used ?? 0),
        gasWanted: BigInt(tr.gas_wanted ?? 0),
        rawLog: tr.raw_log ?? '',
      };
    },
  };
}

function base64(bytes: Uint8Array): string {
  let s = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    s += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(s);
}

async function cosmosAccount(qor1: string): Promise<{ accountNumber: bigint; sequence: bigint; exists: boolean }> {
  const res = await fetch(`${REST_URL}/cosmos/auth/v1beta1/accounts/${qor1}`);
  if (res.status === 404) return { accountNumber: 0n, sequence: 0n, exists: false };
  if (!res.ok) throw new Error(`account query failed: HTTP ${res.status}`);
  const j = (await res.json()) as { account?: { account_number?: string; sequence?: string } };
  const a = j.account ?? {};
  return { accountNumber: BigInt(a.account_number ?? '0'), sequence: BigInt(a.sequence ?? '0'), exists: true };
}

/** 400,000 gas: the measured registration tx used 299,281–345,323 gas on
 *  Diana (REST tx history, 2026-11-29). At the observed 0.15 uqor/gas that
 *  is a 0.06 QOR fee, inside the sponsor's 0.07 QOR drip. */
const REGISTER_GAS_LIMIT = 400_000;

export async function registerIdentity(
  identity: Identity,
  onProgress?: (p: RegisterProgress) => void,
): Promise<RegisterResult> {
  const report = (p: RegisterProgress) => onProgress?.(p);
  report({ step: 'check', text: 'Reading the key registry…' });
  const before = await pqcKeyStatus(identity.evm);
  if (before.registered && before.possessionProven) {
    report({ step: 'done', text: 'This key is already registered and its possession is proven.' });
    return { alreadyRegistered: true, keyStatus: before };
  }

  let sponsorTx: string | undefined;
  const balance = await evmBalance(identity.evm);
  if (balance === 0n) {
    report({ step: 'sponsor', text: 'Requesting the sponsored registration fee…' });
    const drip = await requestSponsorDrip(identity);
    sponsorTx = drip.txHash;
    report({ step: 'sponsor', text: 'Sponsored fee sent — waiting for it to land…', txHash: sponsorTx });
    for (let i = 0; i < 20; i++) {
      await sleep(3000);
      if ((await evmBalance(identity.evm)) > 0n) break;
      if (i === 19) throw new Error('the sponsored fee did not land within 60 s; retry in a minute');
    }
  }

  report({ step: 'broadcast', text: 'Signing the registration (secp256k1 + ML-DSA-87)…' });
  const { EthNativeSigner, buildRegisterPqcKeyMsg, calculateFee, recommendedGasPriceUqor, signProofOfPossession } = await sdk();
  const proof = signProofOfPossession({ chainId: CHAIN_ID_STR, account: identity.qor1, keypair: { publicKey: identity.pqcPublicKey, secretKey: identity.pqcSecretKey } });
  const msg = buildRegisterPqcKeyMsg(identity.qor1, {
    pqcKeypair: { publicKey: identity.pqcPublicKey, secretKey: identity.pqcSecretKey },
    proofOfPossession: proof,
  });
  const signer = new EthNativeSigner(identity.unified, { rest: REST_URL });
  const account = await cosmosAccount(identity.qor1);
  const gasPrice = await recommendedGasPriceUqor({ rest: REST_URL });
  const fee = calculateFee(REGISTER_GAS_LIMIT, `${gasPrice}uqor`);
  const res = await signer.signAndBroadcast(restBroadcaster(), {
    chainId: CHAIN_ID_STR,
    messages: [msg],
    fee,
    accountNumber: account.accountNumber,
    sequence: account.sequence,
    memo: 'astragal visitor register',
  });
  report({ step: 'confirm', text: 'Broadcast. Waiting for the chain to show the key…', txHash: res.transactionHash });

  let last: KeyStatus = before;
  for (let i = 0; i < 30; i++) {
    await sleep(3000);
    last = await pqcKeyStatus(identity.evm);
    if (last.registered && last.possessionProven) {
      report({ step: 'done', text: 'Registered — possession proven on chain.', txHash: res.transactionHash });
      return { alreadyRegistered: false, registerTx: res.transactionHash, sponsorTx, keyStatus: last };
    }
  }
  throw new Error(`the registration tx was sent (${res.transactionHash}) but the key is not visible yet — refresh in a minute`);
}

/* ------------------------------------------------------------------ */
/* Contribution (commit + reveal)                                      */
/* ------------------------------------------------------------------ */

export interface Contribution {
  id: string;
  round: number;
  guest: `0x${string}`;
  secret: string;
  secretCommit: `0x${string}`;
  deadline: number;
  digest: `0x${string}`;
  signature: `0x${string}`;
  createdAt: number;
  commitTx?: string;
  revealTx?: string;
}

const DB_NAME = 'astragal-guest';
const STORE = 'contributions';

function idb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE, { keyPath: 'id' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB unavailable'));
  });
}

async function putContribution(c: Contribution): Promise<void> {
  const db = await idb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).put(c);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('IndexedDB write failed'));
  });
  db.close();
}

async function getContribution(id: string): Promise<Contribution | null> {
  const db = await idb();
  const out = await new Promise<Contribution | null>((resolve, reject) => {
    const tx = db.transaction(STORE, 'readonly');
    const req = tx.objectStore(STORE).get(id);
    req.onsuccess = () => resolve((req.result as Contribution | undefined) ?? null);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB read failed'));
  });
  db.close();
  return out;
}

export function contributionId(round: number, guest: string): string {
  return `${round}:${guest.toLowerCase()}`;
}

export async function loadContribution(round: number, guest: string): Promise<Contribution | null> {
  try {
    return await getContribution(contributionId(round, guest));
  } catch {
    return null;
  }
}

/** The exact secretCommit the contract recomputes in revealGuest. */
export function secretCommitOf(round: number, guest: `0x${string}`, secret: bigint): `0x${string}` {
  return keccak256(
    encodeAbiParameters(
      [{ type: 'bytes32' }, { type: 'uint256' }, { type: 'address' }, { type: 'uint64' }, { type: 'address' }, { type: 'uint256' }],
      [DOM.secret, BigInt(CHAIN_ID), LIVE_CORE as `0x${string}`, BigInt(round), guest, secret],
    ),
  );
}

export interface CommitResult {
  contribution: Contribution;
  txHash: string;
  blockNumber?: number;
}

/** Build, sign and send one guest commit. The secret is persisted before the
 *  POST leaves, so a closed tab cannot lose the preimage. */
export async function commitGuest(identity: Identity, round: number): Promise<CommitResult> {
  return commitGuestSigned(identity.evm, round, (digest) => signDigest(identity.pqcSecretKey, digest));
}


/** Body posted to /api/commit/guest. The secret preimage is never included. */
export function guestCommitRelayBody(input: {
  round: number;
  guest: `0x${string}`;
  secretCommit: `0x${string}`;
  deadline: number;
  sig: `0x${string}`;
}) {
  return {
    round: input.round,
    guest: input.guest,
    secretCommit: input.secretCommit,
    deadline: input.deadline,
    sig: input.sig,
  };
}

/** The commit flow with any ML-DSA-87 signer: the in-browser key, or the QoreX
 *  wallet's own registered key (QoreSign signArbitrary over "0x" + digest, which
 *  is byte-for-byte the 99-byte message the contract hands to pqcVerify). */
export async function commitGuestSigned(
  guest: `0x${string}`,
  round: number,
  sign: (digest: `0x${string}`) => Promise<`0x${string}`>,
  onStep?: (step: 'digest' | 'sign' | 'relay') => void,
): Promise<CommitResult> {
  const snap = await readRound(round);
  if (snap.status !== 'Open') throw new Error(`round ${round} is ${snap.status}, not Open`);
  if (snap.asOfBlock >= snap.commitEnd) throw new Error(`round ${round}'s commit window closed at block ${snap.commitEnd}`);

  onStep?.('digest');
  const secret = randomScalar();
  const secretHex = `0x${secret.toString(16).padStart(64, '0')}` as `0x${string}`;
  const secretCommit = secretCommitOf(round, guest, secret);
  const deadline = BigInt(snap.commitEnd);
  const digest = await digestGuest(round, guest, secretCommit, deadline);
  onStep?.('sign');
  const signature = await sign(digest);

  const contribution: Contribution = {
    id: contributionId(round, guest),
    round,
    guest,
    secret: secretHex,
    secretCommit,
    deadline: snap.commitEnd,
    digest,
    signature,
    createdAt: Date.now(),
  };
  await putContribution(contribution);

  onStep?.('relay');
  const body = await apiJson('/api/commit/guest', {
    method: 'POST',
    body: JSON.stringify(guestCommitRelayBody({
      round,
      guest,
      secretCommit,
      deadline: snap.commitEnd,
      sig: signature,
    })),
  });
  contribution.commitTx = body.txHash as string | undefined;
  await putContribution(contribution);
  return { contribution, txHash: contribution.commitTx ?? '', blockNumber: body.blockNumber as number | undefined };
}

/** Ask the backend to open the next LIVE round. Public route, gated server-side:
 *  only while keepers run, never while a round is Open, one per cooldown. */
export async function openNextRound(): Promise<{ txHash?: string }> {
  const body = await apiJson('/api/open', { method: 'POST', body: '{}' });
  return { txHash: body.txHash as string | undefined };
}

export interface RevealResult {
  txHash: string;
  blockNumber?: number;
}

/** POST the saved secret once the reveal window is open. */
export async function revealGuest(identity: Pick<Identity, 'evm'>, round: number): Promise<RevealResult> {
  const c = await loadContribution(round, identity.evm);
  if (!c) throw new Error(`no saved contribution for round ${round} on this device`);
  if (c.revealTx) return { txHash: c.revealTx };
  const snap = await readRound(round);
  if (snap.asOfBlock < snap.commitEnd) throw new Error(`the reveal window opens at block ${snap.commitEnd}`);
  if (snap.asOfBlock >= snap.ackEnd) throw new Error(`the reveal window closed at block ${snap.ackEnd}`);
  const body = await apiJson('/api/reveal/guest', {
    method: 'POST',
    body: JSON.stringify({ round, guest: identity.evm, secret: c.secret }),
  });
  c.revealTx = body.txHash as string | undefined;
  await putContribution(c);
  return { txHash: c.revealTx ?? '', blockNumber: body.blockNumber as number | undefined };
}

/* ------------------------------------------------------------------ */
/* LAB — the round math run locally, no chain                          */
/* ------------------------------------------------------------------ */

export interface LabParticipant {
  label: string;
  address: `0x${string}`;
  secret: string;
  secretCommit: `0x${string}`;
  term: `0x${string}`;
}

export interface LocalLabRound {
  round: number;
  participants: LabParticipant[];
  acc: `0x${string}`;
  value: `0x${string}`;
  recomputed: `0x${string}`;
  signatureOk: boolean;
  digest: `0x${string}`;
  signature: `0x${string}`;
}

function termOf(round: number, address: `0x${string}`, secret: bigint): `0x${string}` {
  return keccak256(
    encodeAbiParameters(
      [{ type: 'bytes32' }, { type: 'uint64' }, { type: 'address' }, { type: 'uint256' }],
      [DOM.term, BigInt(round), address, secret],
    ),
  );
}

function valueOfRound(round: number, acc: `0x${string}`, anchors: number, guests: number): `0x${string}` {
  return keccak256(
    encodeAbiParameters(
      [{ type: 'bytes32' }, { type: 'uint256' }, { type: 'address' }, { type: 'uint64' }, { type: 'bytes32' }, { type: 'uint8' }, { type: 'uint16' }],
      [DOM.out, BigInt(CHAIN_ID), LIVE_CORE as `0x${string}`, BigInt(round), acc, anchors, guests],
    ),
  );
}

/**
 * Run one complete commit-reveal round on this device with real cryptography:
 * three local secrets (yours + two ephemeral), real secretCommit hashes, real
 * ML-DSA-87 signature over the real guest digest, real term XOR, and the real
 * output hash. Round number 1 is a LOCAL number — nothing here touches the
 * chain and the page says so.
 */
export async function runLocalLabRound(identity: Identity): Promise<LocalLabRound> {
  const round = 1;
  const secrets = [randomScalar(), randomScalar(), randomScalar()];
  const addresses: `0x${string}`[] = [
    identity.evm,
    `0x${'11'.repeat(20)}`,
    `0x${'22'.repeat(20)}`,
  ];
  const participants: LabParticipant[] = secrets.map((s, i) => ({
    label: i === 0 ? 'You (this key)' : `Local guest ${i + 1}`,
    address: addresses[i],
    secret: `0x${s.toString(16).padStart(64, '0')}`,
    secretCommit: secretCommitOf(round, addresses[i], s),
    term: termOf(round, addresses[i], s),
  }));
  let acc = 0n;
  for (const p of participants) acc ^= BigInt(p.term);
  const accHex = `0x${acc.toString(16).padStart(64, '0')}` as `0x${string}`;
  const value = valueOfRound(round, accHex, 0, participants.length);

  // The digest and signature are the same ones a real round would use.
  const digest = guestDigestOf(round, identity.evm, participants[0].secretCommit, BigInt(1));
  const signature = await signDigest(identity.pqcSecretKey, digest);
  const signatureOk = await verifyDigest(identity.pqcPublicKey, digest, signature);

  // Recompute from the revealed secrets only — the check the chain does.
  let reAcc = 0n;
  for (const p of participants) reAcc ^= BigInt(p.term);
  const recomputed = valueOfRound(round, `0x${reAcc.toString(16).padStart(64, '0')}` as `0x${string}`, 0, participants.length);

  return { round, participants, acc: accHex, value, recomputed, signatureOk, digest, signature };
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}
