import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const here = dirname(fileURLToPath(import.meta.url));
const repoScript = resolve(here, '../../ops/reverify.mjs');
const servedCopy = resolve(here, '../public/ops/reverify.mjs');

// R4-2: the served copy of the verifier must be byte-identical to the repo
// script. The public copy once predated 26a195d (R19 SKIP, 14 passed /
// 7 skipped) while the repo script passed R19 (15 passed / 6 skipped) —
// and the home receipt card quoted the stale output as "real output".
// The vite build plugin (sync-reverify in vite.config.ts) re-copies on
// every build; this test fails loudly if the two ever drift again.
describe('reverify sync', () => {
  it('frontend/public/ops/reverify.mjs is byte-identical to ops/reverify.mjs', () => {
    expect(readFileSync(servedCopy).equals(readFileSync(repoScript))).toBe(true);
  });

  it('the home receipt card quotes the current script output (21/0/0, R6-R8 and R19 PASS)', () => {
    const roll = readFileSync(resolve(here, '../src/pages/Roll.tsx'), 'utf8');
    expect(roll).toContain('21 passed, 0 failed, 0 skipped');
    for (const id of ['PASS R6', 'PASS R7', 'PASS R8']) expect(roll).toContain(id);
    expect(roll).toContain('PASS R19');
    expect(roll).not.toContain('SKIP R19 no LAB fault rounds recorded yet');
    expect(roll).not.toContain('14 passed, 0 failed, 7 skipped');
    expect(roll).not.toContain('15 passed, 0 failed, 6 skipped');
  });
});
