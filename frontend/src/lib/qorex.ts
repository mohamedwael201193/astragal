import { useEffect, useState } from 'react';
// QoreX, the wallet's native lane, used from the join flow.
//
// QoreX signs a QoreChain transaction with secp256k1 and ML-DSA-87 together;
// the page never holds the post-quantum key. The wallet's reply carries a
// `shield` field, and only "shielded" means the hybrid signature was used. This
// file reports that field as it came, and never upgrades a missing or other
// value to "shielded".
//
// Method names and the reply shape follow docs.qorechain.io/qorex/dapp-integration.

export const QOREX_CHAIN_ID = 'qorechain-diana';

export type QoreXResult = { txHash?: string; code?: number; height?: number | string; shield?: string };
export type QoreXNative = {
  capabilities?: string[];
  enable: (chainId: string) => Promise<unknown>;
  getKey?: (chainId: string) => Promise<{ bech32Address?: string; address?: string }>;
  signAndBroadcast: (input: {
    chainId: string;
    messages: { typeUrl: string; value: Uint8Array }[];
    memo?: string;
    gasLimit?: number;
  }) => Promise<QoreXResult>;
  signArbitrary?: (chainId: string, signer: string, data: string) => Promise<QoreXArbitrarySig>;
};

/** QoreX's signArbitrary reply (QoreSign message-signing-v1): a classical
 *  secp256k1 (ADR-36) layer and the ML-DSA-87 layer, both base64. */
export type QoreXArbitrarySig = {
  signatureType?: string;
  pq?: { algorithmId?: number; signature?: string };
  signature?: string;
};

export function qorexNative(): QoreXNative | undefined {
  return (window as unknown as { qorex?: { native?: QoreXNative } }).qorex?.native;
}

/** Detect by capability first, then by the method itself (app 1.2.0 declares no capabilities). */
export function qorexCanSign(native: QoreXNative | undefined): boolean {
  if (!native) return false;
  if (Array.isArray(native.capabilities) && native.capabilities.includes('signAndBroadcast')) return true;
  return typeof native.signAndBroadcast === 'function';
}

function pbVarint(n: number): Uint8Array {
  const out: number[] = [];
  let v = n;
  while (v > 127) {
    out.push((v & 0x7f) | 0x80);
    v = Math.floor(v / 128);
  }
  out.push(v);
  return new Uint8Array(out);
}
function concat(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}
function pbString(field: number, value: string): Uint8Array {
  const body = new TextEncoder().encode(value);
  return concat([new Uint8Array([(field << 3) | 2]), pbVarint(body.length), body]);
}

/** cosmos.bank.v1beta1.MsgSend: from(1) to(2) amount(3, repeated Coin{denom(1) amount(2)}). */
export function encodeMsgSend(from: string, to: string, amount: string, denom: string): Uint8Array {
  const coin = concat([pbString(1, denom), pbString(2, amount)]);
  const coinField = concat([new Uint8Array([(3 << 3) | 2]), pbVarint(coin.length), coin]);
  return concat([pbString(1, from), pbString(2, to), coinField]);
}

export type ShieldReading = { kind: 'hybrid' | 'not-hybrid' | 'unreported'; text: string };

/** The honest reading of the wallet's `shield` field. */
export function readShield(shield: string | undefined): ShieldReading {
  if (shield === undefined || shield === '') {
    return { kind: 'unreported', text: 'The wallet did not report whether the post-quantum layer was added, so this is not claimed.' };
  }
  if (shield === 'shielded') {
    return { kind: 'hybrid', text: 'shielded: signed with secp256k1 and ML-DSA-87 together.' };
  }
  return { kind: 'not-hybrid', text: `${shield}: the wallet reports this was not the hybrid signature.` };
}

/** Connect: one approval per site, reveals only the public address. */
export async function qorexConnect(native: QoreXNative): Promise<string> {
  await native.enable(QOREX_CHAIN_ID);
  const key = await native.getKey?.(QOREX_CHAIN_ID);
  const addr = key?.bech32Address ?? key?.address;
  if (!addr) throw new Error('QoreX returned no qorechain-diana address.');
  return addr;
}

/** One real native-lane send of 1 uqor to the wallet's own address, with a memo. */
export async function qorexSignCheck(native: QoreXNative, from: string, memo: string): Promise<QoreXResult> {
  return native.signAndBroadcast({
    chainId: QOREX_CHAIN_ID,
    messages: [{ typeUrl: '/cosmos.bank.v1beta1.MsgSend', value: encodeMsgSend(from, from, '1', 'uqor') }],
    memo,
    gasLimit: 300000,
  });
}

/** True when this QoreX build can sign a QoreSign message (ML-DSA-87 layer included). */
export function qorexCanSignMessage(native: QoreXNative | undefined): boolean {
  if (!native) return false;
  if (Array.isArray(native.capabilities)) return native.capabilities.includes('signArbitrary');
  return typeof native.signArbitrary === 'function';
}

function b64ToHex(b64: string): `0x${string}` {
  const bin = atob(b64);
  let out = '';
  for (let i = 0; i < bin.length; i++) out += bin.charCodeAt(i).toString(16).padStart(2, '0');
  return `0x${out}`;
}

/** ML-DSA-87 signature length (FIPS 204, level 5). */
export const MLDSA87_SIG_BYTES = 4627;

/**
 * Ask QoreX to sign a contract digest with the wallet's own registered ML-DSA-87 key.
 * QoreX signs "qorechain-msg-v1|qorechain-diana|" + data; with data = "0x" + 64 lowercase
 * hex that is exactly the 99-byte message the Astragal core passes to pqcVerify (0x0A01),
 * so the chain checks this signature against the key QoreX registered for the account.
 */
/** The exact string passed to QoreX signArbitrary: "0x" + the 32-byte digest, nothing else. */
export function qorexSignData(digest: `0x${string}`): `0x${string}` {
  if (!/^0x[0-9a-fA-F]{64}$/.test(digest)) throw new Error('digest must be 32 bytes');
  return `0x${digest.slice(2).toLowerCase()}`;
}

export async function qorexSignDigest(native: QoreXNative, signer: string, digest: `0x${string}`): Promise<`0x${string}`> {
  if (!native.signArbitrary) throw new Error('This QoreX build cannot sign messages.');
  const data = qorexSignData(digest);
  const r = await native.signArbitrary(QOREX_CHAIN_ID, signer, data);
  const pq = r?.pq?.signature;
  if (!pq) throw new Error('QoreX returned no ML-DSA-87 signature layer.');
  if (r.pq?.algorithmId !== undefined && r.pq.algorithmId !== 1) throw new Error(`QoreX signed with algorithm ${r.pq.algorithmId}, not ML-DSA-87.`);
  const hex = b64ToHex(pq);
  if ((hex.length - 2) / 2 !== MLDSA87_SIG_BYTES) throw new Error(`unexpected ML-DSA-87 signature length ${(hex.length - 2) / 2}`);
  return hex;
}

const BECH32 = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l';
/** qor1… and 0x… are two encodings of the same 20 bytes on QoreChain. */
export function qor1ToEvm(addr: string): `0x${string}` {
  const lower = addr.toLowerCase();
  if (!lower.startsWith('qor1')) throw new Error('not a qor1 address');
  const data = lower.slice(4, -6);
  let acc = 0;
  let bits = 0;
  const out: number[] = [];
  for (const c of data) {
    const v = BECH32.indexOf(c);
    if (v < 0) throw new Error('bad bech32 character');
    acc = ((acc << 5) | v) & 0xffff;
    bits += 5;
    while (bits >= 8) {
      bits -= 8;
      out.push((acc >> bits) & 0xff);
    }
  }
  if (out.length !== 20) throw new Error('a qor1 account address has 20 bytes');
  return `0x${out.map((b) => b.toString(16).padStart(2, '0')).join('')}`;
}

export type HybridReadBack = {
  hash: string;
  code: number;
  height: number;
  time: string;
  /** `pqc_hybrid_verify.status` as the chain recorded it (e.g. "verified"). */
  hybridStatus: string | null;
  /** The algorithm the chain named in that event (dilithium5 = ML-DSA-87). */
  algorithm: string | null;
  /** True when the stored transaction carries the PQCHybridSignature extension. */
  hasPqcExtension: boolean;
  memo: string;
};

/** Read a native transaction back from the chain (REST) and report what the
 *  validators recorded about its post-quantum signature. Retries while it indexes. */
export async function readHybridTx(hash: string, rest = 'https://api-testnet.qore.host', tries = 15): Promise<HybridReadBack> {
  const h = hash.replace(/^0x/, '').toUpperCase();
  for (let i = 0; i < tries; i++) {
    const res = await fetch(`${rest}/cosmos/tx/v1beta1/txs/${h}`);
    if (res.ok) {
      const j = (await res.json()) as {
        tx?: { body?: { memo?: string; extension_options?: { '@type'?: string }[] } };
        tx_response?: { code: number; height: string; timestamp: string; events?: { type: string; attributes: { key: string; value: string }[] }[] };
      };
      const r = j.tx_response;
      if (r) {
        const ev = (r.events ?? []).find((e) => e.type === 'pqc_hybrid_verify');
        const attr = (k: string) => ev?.attributes.find((a) => a.key === k)?.value ?? null;
        return {
          hash: h,
          code: r.code,
          height: Number(r.height),
          time: r.timestamp,
          hybridStatus: attr('status'),
          algorithm: attr('algorithm_id'),
          hasPqcExtension: (j.tx?.body?.extension_options ?? []).some((o) => (o['@type'] ?? '').includes('PQCHybridSignature')),
          memo: j.tx?.body?.memo ?? '',
        };
      }
    }
    await new Promise((r) => setTimeout(r, 2000));
  }
  throw new Error('the chain has not indexed this transaction yet; open it on the explorer in a moment');
}

/**
 * QoreX injects window.qorex after the page script may already have run, so a
 * single read at first render can miss it (that sent a reload to the No-wallet
 * path). This hook re-checks every 250 ms for up to 5 s and on focus.
 */
export function useQorexNative(): QoreXNative | undefined {
  const [native, setNative] = useState<QoreXNative | undefined>(() => qorexNative());
  useEffect(() => {
    if (native) return;
    let n = 0;
    const check = () => {
      const q = qorexNative();
      if (q) setNative(() => q);
      return !!q;
    };
    const id = setInterval(() => {
      n += 1;
      if (check() || n >= 20) clearInterval(id);
    }, 250);
    window.addEventListener('focus', check);
    return () => {
      clearInterval(id);
      window.removeEventListener('focus', check);
    };
  }, [native]);
  return native;
}

/** Remembered QoreX connection (public address only) and chosen path. */
const QX_ADDR = 'astragal.qorex.addr';
const PATH_KEY = 'astragal.add.path';
export function rememberedQorexAddr(): string | null {
  try {
    return localStorage.getItem(QX_ADDR);
  } catch {
    return null;
  }
}
export function rememberQorexAddr(addr: string | null) {
  try {
    if (addr) localStorage.setItem(QX_ADDR, addr);
    else localStorage.removeItem(QX_ADDR);
  } catch {
    /* storage blocked */
  }
}
export function rememberedPath(): 'qorex' | 'browser' | null {
  try {
    const v = localStorage.getItem(PATH_KEY);
    return v === 'qorex' || v === 'browser' ? v : null;
  } catch {
    return null;
  }
}
export function rememberPath(p: 'qorex' | 'browser') {
  try {
    localStorage.setItem(PATH_KEY, p);
  } catch {
    /* storage blocked */
  }
}
