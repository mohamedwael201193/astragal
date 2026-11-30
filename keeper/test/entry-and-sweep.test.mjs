import { describe, expect, it } from 'vitest';
import { mkdtempSync, symlinkSync, writeFileSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { isEntry } from '../lib/ismain.mjs';
import { sweepPlan } from '../lib/state.mjs';

describe('isEntry', () => {
  it('true for the script itself and for a symlink to it, false for another file or no argv', () => {
    const d = mkdtempSync(join(tmpdir(), 'entry-'));
    const real = join(d, 'a.mjs');
    writeFileSync(real, '');
    const link = join(d, 'b.mjs');
    symlinkSync(real, link);
    const other = join(d, 'c.mjs');
    writeFileSync(other, '');
    const url = pathToFileURL(realpathSync(real)).href;
    expect(isEntry(url, real)).toBe(true);
    expect(isEntry(url, link)).toBe(true);
    expect(isEntry(url, other)).toBe(false);
    expect(isEntry(url, undefined)).toBe(false);
    expect(isEntry(url, join(d, 'missing.mjs'))).toBe(false);
  });
});

describe('sweepPlan', () => {
  const timings = { 5: [100, 200, 260, 290], 6: [300, 400, 460, 490], 7: [600, 700, 760, 790] };
  it('erases every held round past revealEnd and reveals every one inside its window, skipping the last round', () => {
    const p = sweepPlan(['5', '6', '7'], 7, 480, timings);
    expect(p.erase).toEqual(['5']);
    expect(p.reveal).toEqual(['6']);
  });
  it('erases several old rounds, not only the newest', () => {
    const p = sweepPlan(['5', '6'], 7, 900, timings);
    expect(p.erase).toEqual(['5', '6']);
    expect(p.reveal).toEqual([]);
  });
  it('leaves rounds before their reveal window alone', () => {
    expect(sweepPlan(['6'], 7, 350, timings)).toEqual({ erase: [], reveal: [] });
  });
});

import { readFileSync, statSync, readdirSync } from 'node:fs';
import { loadState, saveState } from '../lib/state.mjs';
describe('saveState', () => {
  it('writes a 0600 file atomically and leaves no temp file', async () => {
    const d = mkdtempSync(join(tmpdir(), 'state-'));
    const p = join(d, 's.json');
    await saveState(p, { a: 1 });
    await saveState(p, { a: 2, secrets: { 5: { s: 'x' } } });
    expect(JSON.parse(readFileSync(p, 'utf8')).a).toBe(2);
    expect(statSync(p).mode & 0o777).toBe(0o600);
    expect(readdirSync(d)).toEqual(['s.json']);
    expect((await loadState(p, {})).a).toBe(2);
  });
});
