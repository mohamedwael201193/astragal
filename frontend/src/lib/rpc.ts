/**
 * Minimal EVM JSON-RPC client for the browser (plan §2.10): the Diana EVM
 * endpoint is POST-only and sends CORS headers, so the browser can call it
 * directly. Used by /broken for the live peek() eth_call and the live
 * client-side disassembly scan. One request at a time, no batching, no
 * retries — a failed call reports its error honestly instead of retrying
 * into the shared Cloudflare rate limit.
 */
export const RPC_URL = 'https://evm-testnet.qore.host';

export async function rpcCall(method: string, params: unknown[]): Promise<string> {
  const res = await fetch(RPC_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  });
  if (!res.ok) throw new Error(`RPC answered HTTP ${res.status}`);
  const data = (await res.json()) as { result?: unknown; error?: { message?: string } };
  if (data.error) throw new Error(`RPC error: ${data.error.message ?? 'unknown'}`);
  if (typeof data.result !== 'string') throw new Error('RPC answered without a result');
  return data.result;
}

/** peek() selector, computed with viem: toFunctionSelector('peek()'). */
export const PEEK_SELECTOR = '0x59e02dd7';

export interface PeekResult {
  blockhashes: string[];
  prevrandao: string;
  timestamp: bigint;
  coinbase: string;
  basefee: bigint;
  chainid: bigint;
}

/** Decode peek()'s 9-word return: bytes32 x5, uint256, address, uint256, uint256. */
export function decodePeek(hex: string): PeekResult {
  const clean = hex.startsWith('0x') ? hex.slice(2) : hex;
  if (clean.length < 576) throw new Error(`peek() returned ${clean.length / 2} bytes, expected 288`);
  const word = (i: number) => `0x${clean.slice(i * 64, i * 64 + 64)}`;
  return {
    blockhashes: [0, 1, 2, 3].map(word),
    prevrandao: word(4),
    timestamp: BigInt(word(5)),
    coinbase: `0x${clean.slice(6 * 64 + 24, 7 * 64)}`,
    basefee: BigInt(word(7)),
    chainid: BigInt(word(8)),
  };
}

export interface OpcodeCounts {
  blockhash: number;
  prevrandao: number;
  codeBytes: number;
}

/**
 * Count BLOCKHASH (0x40) and PREVRANDAO (0x44) opcodes in deployed code.
 * Strips the trailing CBOR metadata (last 2 bytes are its length), then
 * walks opcodes skipping PUSH1–PUSH32 data so a 0x40 byte inside pushed
 * data is never counted as an opcode.
 */
export function countOpcodes(codeHex: string): OpcodeCounts {
  let clean = codeHex.startsWith('0x') ? codeHex.slice(2) : codeHex;
  if (clean.length >= 4) {
    const metaLen = parseInt(clean.slice(-4), 16);
    if (metaLen > 0 && metaLen * 2 + 4 <= clean.length) clean = clean.slice(0, -(metaLen * 2 + 4));
  }
  const bytes = new Uint8Array(clean.length / 2);
  for (let i = 0; i < bytes.length; i++) bytes[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  let blockhash = 0;
  let prevrandao = 0;
  for (let i = 0; i < bytes.length; i++) {
    const op = bytes[i];
    if (op === 0x40) blockhash++;
    else if (op === 0x44) prevrandao++;
    if (op >= 0x60 && op <= 0x7f) i += op - 0x60 + 1;
  }
  return { blockhash, prevrandao, codeBytes: bytes.length };
}
