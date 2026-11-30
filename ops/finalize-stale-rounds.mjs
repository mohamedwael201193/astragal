// Finalize stale Open rounds with a house wallet (no backend, no deployer seed).
//   node ops/finalize-stale-rounds.mjs --rounds 7,8 --secrets-dir /tmp/a19-secrets --who anchor
// finalize() is permissionless; any funded account with a live EVM window may
// call it. Used for rounds 7/8 (2026-11-29, J1-15): Open past reconEnd with a
// certified-but-never-revealed anchor (bond already settled/forfeited) and one
// revealed guest — the late path finalizes them as guest-only rounds, exactly
// like round 2. The backend /api/finalize path could NOT do this at the time:
// its GAS_FINALIZE default (49,500) is below the Finalized-path cost
// (eth_estimateGas 55,129; two relayed txs OOG-reverted, 0.00724 QOR each) —
// fixed in backend/src/config.mjs (150,000) in the same change; this script
// sends with gas 120,000 and verifies the on-chain status afterwards.
// Reads ONLY the named --who secrets file (same dir the A19 runner uses).
// Prints JSON lines; exits 1 if any round is not Finalized/Failed afterwards.
import { readFile } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const { loadSecrets, walletFromSecrets, publicClient, gasPrice13, log } =
  await import('../keeper/lib/chain.mjs');
const { ASTRAGAL_ABI, VIEWS_ABI } = await import('../backend/src/abi/astragal.mjs');

const CORE = '0x30bc333b19ad70d485ed7526443b0fb530980e37';
const VIEWS = { address: '0xf8ed91e26ab5e7c38860240517e55b90e21dd8bb', abi: VIEWS_ABI };
const ASTRAGAL = { address: CORE, abi: ASTRAGAL_ABI };
const GAS_FINALIZE = 120000n; // measured estimate 55,129 (2026-11-29); 2x headroom, floor charges 60,000

const args = process.argv.slice(2);
const flag = (n) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : null; };
const rounds = (flag('--rounds') ?? '').split(',').map((s) => BigInt(s.trim())).filter(Boolean);
const secretsDir = flag('--secrets-dir') ?? '';
const who = flag('--who') ?? 'anchor';
if (!rounds.length || !secretsDir) {
  console.error('usage: node ops/finalize-stale-rounds.mjs --rounds 7,8 --secrets-dir <dir> [--who anchor]');
  process.exit(1);
}

const secrets = await loadSecrets(join(secretsDir, `${who}.json`));
const wallet = walletFromSecrets(secrets);
const from = wallet.account.address;
log({ event: 'finalize-stale-start', from, rounds: rounds.map(Number) });

let failed = 0;
for (const r of rounds) {
  const before = Number(await publicClient.readContract({ ...VIEWS, functionName: 'status', args: [r] }));
  log({ event: 'finalize-stale-before', round: Number(r), status: before });
  if (before !== 1) { log({ event: 'finalize-stale-skip', round: Number(r), reason: 'not Open' }); continue; }
  const hash = await wallet.writeContract({
    ...ASTRAGAL, functionName: 'finalize', args: [r],
    gas: GAS_FINALIZE, gasPrice: await gasPrice13(), type: 'legacy',
  });
  const receipt = await publicClient.waitForTransactionReceipt({ hash });
  const after = Number(await publicClient.readContract({ ...VIEWS, functionName: 'status', args: [r] }));
  const value = await publicClient.readContract({ ...VIEWS, functionName: 'randomness', args: [r] });
  const ok = receipt.status === 'success' && (after === 2 || after === 3);
  log({
    event: 'finalize-stale-done', round: Number(r), txHash: hash,
    block: Number(receipt.blockNumber), gasUsed: receipt.gasUsed.toString(),
    receiptStatus: receipt.status, statusAfter: after, value, ok,
  });
  if (!ok) failed++;
}
process.exit(failed ? 1 : 0);
