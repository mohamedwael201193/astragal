import { describe, expect, it } from 'vitest';
import { hexToBytes, snapshotArtefactBytes, throwOf } from '../src/lib/throw';

describe('throwOf', () => {
  it('derives faces 1/3/4/6 from value bytes', () => {
    const t = throwOf(hexToBytes('0x00010203' + '00'.repeat(28)));
    expect(t.faces).toEqual([1, 3, 4, 6]);
    expect(t.venus).toBe(true);
  });
  it('detects non-Venus throws', () => {
    const t = throwOf(hexToBytes('0x00000000' + '00'.repeat(28)));
    expect(t.faces).toEqual([1, 1, 1, 1]);
    expect(t.venus).toBe(false);
  });
  it('throws on short input', () => {
    expect(() => throwOf(new Uint8Array(3))).toThrow();
  });
});

describe('snapshotArtefactBytes', () => {
  it('packs the three recorded RandProbe snap tx hashes (96 bytes)', () => {
    // The real snap txs from snapshot.json — the first bytes must match
    // them, not a hardcoded copy (the old hardcoded hashes matched no
    // recorded transaction anywhere in the repo).
    const b = snapshotArtefactBytes([
      '0x22bceb210479fa6e615294917d119f2b58af839175d5862a9889b9f26ba57c33',
      '0x38eaa753e6db425a0738d1b66f7d1274eb13c4ab6b7b46490212a9865a772877',
      '0x98e30cab75d9785b4cc54d74ad2ef10040fa12669fbe788d189313c76b27e900',
    ]);
    expect(b.length).toBe(96);
    expect(b[0]).toBe(0x22); // first byte of 0x22bceb21…
    expect(b[32]).toBe(0x38); // first byte of 0x38eaa753…
    expect(b[64]).toBe(0x98); // first byte of 0x98e30cab…
  });
  it('throws unless given exactly 3 snap txs', () => {
    expect(() => snapshotArtefactBytes([])).toThrow();
    expect(() => snapshotArtefactBytes(['0x22bceb21'])).toThrow();
  });
});
