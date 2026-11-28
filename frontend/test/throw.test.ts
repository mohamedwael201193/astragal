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
    const b = snapshotArtefactBytes();
    expect(b.length).toBe(96);
    expect(b[0]).toBe(0x2c); // first byte of 0x2c30ac13…
    expect(b[32]).toBe(0x0c); // first byte of 0x0ce5c4e7…
    expect(b[64]).toBe(0xe0); // first byte of 0xe03be123…
  });
});
