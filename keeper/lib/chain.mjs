// Keeper shared chain client. Reads secrets ONLY from a --secrets file
// ({secp, pqcSecret, kemSeed}); never prints them. JSON-line logging only.
// Uses @qorechain/sdk when installed; falls back to plain viem + REST so
// the daemon can still read/submit with its own scoped window.
import { readFile, writeFile } from 'node:fs/promises';
import { createPublicClient, createWalletClient, http, parseAbi } from 'viem';
import { defineChain } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';

export const EVM_RPC = process.env.EVM_RPC_URL ?? 'https://evm-testnet.qore.host';
export const REST = process.env.REST_URL ?? 'https://api-testnet.qore.host';
export const CHAIN_ID = 9800;
export const diana = defineChain({
  id: 9800, name: 'QoreChain Diana', network: 'qorechain-diana',
  nativeCurrency: { name: 'QOR', symbol: 'QOR', decimals: 18 },
  rpcUrls: { default: { http: [EVM_RPC] } },
});
export const publicClient = createPublicClient({ chain: diana, transport: http(EVM_RPC) });

export const log = (obj) => console.log(JSON.stringify({ ts: new Date().toISOString(), ...obj }));
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function loadSecrets(path) {
  const j = JSON.parse(await readFile(path, 'utf8'));
  if (!j.secp) throw new Error('secrets file needs {secp, pqcSecret?, kemSeed?}');
  return j;
}
export function accountFromSecrets(secrets) {
  return privateKeyToAccount(secrets.secp);
}
export function walletFromSecrets(secrets) {
  const account = accountFromSecrets(secrets);
  return createWalletClient({ chain: diana, transport: http(EVM_RPC), account });
}
export async function headBlock() {
  // Via spaced(): a bare getBlockNumber timeout killed the A/B pair run
  // 2026-11-29 (fault round 7, waiting for closeAcks — viem
  // "The request took too long to respond", no retry, process exit).
  return Number(await spaced(() => publicClient.getBlockNumber()));
}
export async function gasPrice13() {
  const p = await spaced(() => publicClient.getGasPrice());
  return (p * 13n) / 10n;
}
// 150 ms spacing + jitter retry (shared Cloudflare limit, pitfall 15).
let lastCall = 0;
export async function spaced(fn, retries = 4) {
  for (let i = 0; i <= retries; i++) {
    const wait = 150 - (Date.now() - lastCall);
    if (wait > 0) await sleep(wait);
    lastCall = Date.now();
    try { return await fn(); } catch (e) {
      // viem timeouts read "The request took too long to respond ...
      // Details: The request timed out." — neither contains "timeout",
      // so match the actual phrasing too (else the retry never fires).
      if (i === retries || !/1015|429|rate|timeout|timed out|took too long|fetch failed/i.test(String(e?.message ?? e))) throw e;
      await sleep(500 * 2 ** i * (0.5 + Math.random()));
    }
  }
}
export async function restGet(path) {
  return spaced(async () => {
    const res = await fetch(`${REST}${path}`);
    if (!res.ok) throw new Error(`REST ${res.status} ${path}`);
    return res.json();
  });
}
// qor1 bech32 for a 0x address (same 20 bytes). BIP-173: the checksum
// polymod runs over hrpExpand(hrp) + data + 6 zeros, where hrpExpand is
// [c>>5 for c in hrp] + [0] + [c&31 for c in hrp]. The earlier version
// omitted the LOW parts ([c&31]), so every qor1 it produced had a wrong
// checksum and the chain refused it ("decoding bech32 failed") — the
// anchor could never fetch KEM keys and no keeper flow could resolve its
// qor1. Fixed 2026-11-29; verified against @qorechain/sdk evmToQor.
export function toQor1(address) {
  const CHARSET = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l';
  const bytes = Buffer.from(address.slice(2), 'hex');
  let acc = 0, bits = 0; const words = [];
  for (const b of bytes) { acc = (acc << 8) | b; bits += 8; while (bits >= 5) { bits -= 5; words.push((acc >> bits) & 31); } }
  if (bits) words.push((acc << (5 - bits)) & 31);
  const hrp = 'qor';
  const data = [...hrp].map((c) => c.charCodeAt(0) >> 5);
  const low = [...hrp].map((c) => c.charCodeAt(0) & 31);
  const polymod = (vals) => {
    let chk = 1;
    for (const v of vals) {
      const b = chk >> 25;
      chk = ((chk & 0x1ffffff) << 5) ^ v;
      for (let k = 0; k < 5; k++) if ((b >> k) & 1) chk ^= [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3][k];
    }
    return chk;
  };
  const pm = polymod([...data, 0, ...low, ...words, 0, 0, 0, 0, 0, 0]) ^ 1;
  const cs = Array.from({ length: 6 }, (_, i) => (pm >> (5 * (5 - i))) & 31);
  return `qor1${[...words, ...cs].map((w) => CHARSET[w]).join('')}`;
}
export async function windowOf(qor1Addr) {
  const j = await restGet(`/qorechain/pqc/v1/evm_window/${qor1Addr}`);
  return j?.window ?? j;
}
export async function kemKeyOf(qor1Addr) {
  const j = await restGet(`/qorechain/pqc/v1/kem/${qor1Addr}`);
  const b64 = j?.key?.public_key ?? j?.public_key ?? j?.key;
  return b64 ? Buffer.from(b64, 'base64') : null;
}
