// P2 window-limits probe (2026-11-29): target-count cap + maxValue units.
//   node ops/window-probe.mjs
// Uses the ops/window.mjs CLI (same mnemonic-derived deployer account).
// Step 1: open a window with 17 allowedTargets -> expect rejection
// (plan cheat-sheet says max 16). Step 2: open with 16 targets -> expect
// success; the 16-target window then stays live for the A/B pair (deployer
// only calls the core in it). The deployer's broad window (17280 blocks /
// 500 txs / 20 QOR, tx 91225578...) already proves blocks=17280 and
// maxTxs=500 are accepted. maxValue units: the live window stores
// maxValue 20000000000000000000 for a 20 QOR window, i.e. the 1e18/QOR
// (wei) scale the CLI passes — NOT uqor (1e6/QOR) as the plan states.
// Writes evidence/window-probe.json. Costs ~2 window opens (~0.3 QOR).
// Seed: read in-process by ops/window.mjs only, never printed here.
import { execFile } from 'node:child_process';
import { writeFile } from 'node:fs/promises';
import { promisify } from 'node:util';

const run = promisify(execFile);
const SENDER = 'qor1326uun7dghxxnlhrr6nwne3z9s0p3w7a6frcus';
const LIVE = {
  core: '0xd800512a7a9437d5645102310f84c5d6a4c09a74',
  views: '0x9e9ef0e039e1cd60ec15934ffc8bb7979e91430d',
  registry: '0xf837f71c4b1af661ff4781cdf4331efe1200a9e3',
  settlement: '0x4206d3247bce0c80ef6b4a69493234b3606e4254',
  router: '0x48e0209f8a1a47788c0a789fb068d35c7773866e',
  raffle: '0x8f18559273e9810e0895a7756101773af373e4d7',
  dice: '0x8603be2412967e7247a52fe33756073555d8a1b0',
  coinflip: '0xd3f1acd71811b73b73d7aac9ce2db31ac7991b2e',
  sponsor: '0xd572e10a5a19d5f3bc08bec7c9b1476583e5b080',
};
const LAB = {
  core: '0xb248744b951409a1a0c5be4b5587b056a7765747',
  views: '0x5af4eb84654db3051ad453b10b0aa941a4dc7049',
  registry: '0xaff3bf117e7be1f68dcfcb447d4f8a55143c0ca7',
  settlement: '0xc7beacba9c64e4b5891cbc654abbd169c9845b5d',
  router: '0xb1b3d4a7d4b8d90696660640a355a11d747e3954',
  raffle: '0xdb6c601603fae37e2403bc5ea489a68b4a5a23c2',
  dice: '0xb344c556f7f354450ed9b7a092dc76feadf7dad9',
};
const T16 = [...Object.values(LIVE), ...Object.values(LAB)].slice(0, 16);
const T17 = [...T16, '0xaf44673a3b83ac021d3eade30d8038a60659eb9d']; // LAB coinflip

async function attempt(label, targets) {
  const args = ['ops/window.mjs', '--sender', SENDER, '--blocks', '17280', '--txs', '500', '--max-value-qor', '20', '--targets', targets.join(','), '--force'];
  try {
    const { stdout } = await run('node', args, { cwd: process.cwd(), timeout: 120000 });
    console.log(label, 'OK', stdout.trim().slice(0, 400));
    return { label, targets: targets.length, ok: true, out: stdout.trim().slice(0, 500) };
  } catch (e) {
    const out = `${e.stdout ?? ''}\n${e.stderr ?? ''}`.trim().slice(0, 600);
    console.log(label, 'FAILED', out);
    return { label, targets: targets.length, ok: false, out };
  }
}

const head = await (await fetch('https://api-testnet.qore.host/cosmos/base/tendermint/v1beta1/blocks/latest')).json().catch(() => null);
const r17 = await attempt('17-targets', T17);
const r16 = await attempt('16-targets', T16);
// Re-read the live window to confirm which one is standing.
const { stdout: check } = await run('node', ['ops/window.mjs', '--check', '--sender', SENDER], { timeout: 60000 });
console.log('check:', check.trim().slice(0, 500));
const out = {
  probe: 'P2',
  ranAt: new Date().toISOString(),
  headHeight: head?.block?.header?.height ?? null,
  priorWindow: 'deployer broad window tx 91225578D315655F5A50CA047A9561695F9729D562CD1C17A8F42FF58FF66E3C: blocks 17280, maxTxs 500, maxValue 20 QOR (stored on chain as 20000000000000000000 = 20e18, i.e. wei scale, NOT uqor)',
  attempts: [r17, r16],
  liveWindowAfter: JSON.parse(check).window ?? null,
};
await writeFile('evidence/window-probe.json', JSON.stringify(out, null, 2));
console.log('wrote evidence/window-probe.json');
