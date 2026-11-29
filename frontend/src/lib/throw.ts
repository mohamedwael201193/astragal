/**
 * throwOf(value) — the four knucklebone faces derived from a 32-byte round
 * value. This is the browser mirror of the proto function the Dice contract
 * mirrors (plan §5.2). Faces are 1, 3, 4, 6; all four different is "Venus".
 *
 * Derivation (frozen here; the contract + proto package are the authority at
 * port time — if they differ, THIS file changes to match them, never the
 * other way round): face i = FACES[value[i] mod 4], i = 0..3.
 */
export const FACES = [1, 3, 4, 6] as const;
export type Face = (typeof FACES)[number];

export interface Throw {
  faces: [Face, Face, Face, Face];
  venus: boolean;
}

export function throwOf(value: Uint8Array): Throw {
  if (value.length < 4) throw new Error('throwOf needs at least 4 bytes');
  const faces = [0, 1, 2, 3].map((i) => FACES[value[i] % 4]) as [Face, Face, Face, Face];
  return { faces, venus: new Set(faces).size === 4 };
}

export function hexToBytes(hex: string): Uint8Array {
  const clean = hex.startsWith('0x') ? hex.slice(2) : hex;
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  return out;
}

export function bytesToHex(bytes: Uint8Array): string {
  return [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** SHA-256 of bytes, as lowercase hex — the browser recompute primitive
 *  (/verify step 7 mix, receipt check, /lab arm recompute). */
export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', bytes.buffer as ArrayBuffer);
  return bytesToHex(new Uint8Array(digest));
}

/** The hero's RECORDED artefact bytes: the three RandProbe snap tx hashes
 *  (plan §1.2), taken from snapshot.json — the single source of truth.
 *  The caller passes the hashes; this function packs them. It used to
 *  hardcode three hashes here (0x2c30ac13… etc.) — those matched NO
 *  recorded transaction anywhere in the repo (found 2026-11-29 while
 *  building the Fate Field hero: the only copies were this function and
 *  its test), so the mosaic was drawing bytes the site could not prove.
 *  Never hardcode artefact data again — derive it from the snapshot. */
export function snapshotArtefactBytes(txs: string[]): Uint8Array {
  if (txs.length !== 3) throw new Error('snapshotArtefactBytes needs exactly 3 snap txs');
  const out = new Uint8Array(96);
  txs.forEach((t, k) => out.set(hexToBytes(t), k * 32));
  return out;
}
