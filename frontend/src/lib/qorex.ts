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
