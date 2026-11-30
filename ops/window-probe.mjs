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
  core: '0x30bc333b19ad70d485ed7526443b0fb530980e37',
  views: '0xf8ed91e26ab5e7c38860240517e55b90e21dd8bb',
  registry: '0x3eff1e73cd3982ec38fb7bf3de8b8e6346d206cc',
  settlement: '0x6d0498ce2025391a8409bfe8b74a9566ca35ea90',
  router: '0x95cc698a05927ed1a6544b4dff7bb6b01388cc5d',
  raffle: '0x67e79f32f152fccd674ad7f9a99110019e3a47c8',
  dice: '0xedb5d6a33a643c5d510925e08706009381073595',
  coinflip: '0x32ad4498b1510e9fa8e1519c9fde64f00f160a31',
  sponsor: '0xd572e10a5a19d5f3bc08bec7c9b1476583e5b080',
};
const LAB = {
  core: '0xd15fad767517dfb40f5c248441a0d48080fe2756',
  views: '0x32a2ee6b41574f0883db8302b5a5f34c9045ed82',
  registry: '0xc0996bd04f65cf805079be19bc257637759d4d64',
  settlement: '0x11caf83605973ea4594c5b41b989ffd3054f9b59',
  router: '0xa1684430df7368addb29ada232fde1c030e08d81',
  raffle: '0x0af67d2511c5588446708df10028207d8409140c',
  dice: '0xce543e1a60b0cdf0572fe40c3dc571cf82b85ec6',
};
const T16 = [...Object.values(LIVE), ...Object.values(LAB)].slice(0, 16);
const T17 = [...T16, '0x3d56189a56b5cd69a5d84661c5faab9938805c1e']; // LAB coinflip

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
