// Re-deploy AstragalSponsor with operator=relayer (Phase 6 step 1, unblocked
// 2026-11-29: the relayer 0xafeA4993Ad72CE1b8f48C4a07842f25CaD7c75BE exists,
// PQ + KEM registered, window live). The old sponsor (operator=deployer,
// INTERIM) is superseded, NOT deleted: it still holds its 1 QOR (no
// withdraw function exists — only drip() by its operator, 0.07/account —
// so the 1 QOR there stays locked unless dripped out 0.07 at a time).
//
//   node ops/redeploy-sponsor.mjs [--fund-qor 1]
//
// Steps: deploy AstragalSponsor[relayer, 0.07, 0.07] with the deployer
// (broad window required for creation — verified live before deploying),
// verify OPERATOR/DRIP_AMOUNT/MAX_PER_ACCOUNT on chain, fund with 1 QOR,
// update contracts/deployments/diana.json + render.yaml + backend
// config/own-accounts.json (live sponsor entry). The GitHub
// SPONSOR_CONTRACT variable and the relayer-window renewal are separate
// steps after this runs (see the printed commands): the window must be
// renewed with the new sponsor in its targets, and Render picks up the
// new SPONSOR_CONTRACT from render.yaml on auto-deploy.
// Seed: read in-process only, never printed.
import { readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(join(ROOT, 'contracts', 'package.json'));
const { createPublicClient, createWalletClient, http, keccak256 } = require('viem');
const { privateKeyToAccount } = require('viem/accounts');
const { deriveEvmAccount, hexToBech32 } = require('@qorechain/sdk');

const RPC = 'https://evm-testnet.qore.host';
const RELAYER = '0xafeA4993Ad72CE1b8f48C4a07842f25CaD7c75BE';
const DRIP = 70000000000000000n; // 0.07 QOR (plan 7.2)
const OLD_SPONSOR = '0xd572e10a5a19d5f3bc08bec7c9b1476583e5b080';

const raw = await readFile(join(process.env.HOME ?? '', 'workspace', 'user', 'files', 'env-abd70884.txt'), 'utf8');
const seedLine = raw.split('\n').map((l) => l.replace(/\r$/, '')).find((l) => l.startsWith('seed='));
const mnemonic = seedLine.slice('seed='.length).trim();
const deployerAcct = await deriveEvmAccount(mnemonic);
const deployerQor1 = hexToBech32(deployerAcct.address, 'qor');
const fundIdx = process.argv.indexOf('--fund-qor');
const fundQor = fundIdx >= 0 ? parseFloat(process.argv[fundIdx + 1]) : 1;
const fundWei = BigInt(Math.round(fundQor * 1e18));

const c = createPublicClient({ transport: http(RPC) });
// 1. Deployer window must be live + broad (creation is refused under a scoped one).
const win = await fetch(`https://api-testnet.qore.host/qorechain/pqc/v1/evm_window/${deployerQor1}`).then((r) => r.json());
if (!win.live) throw new Error('deployer EVM window is not live — open a broad window first (ops/window.mjs)');
console.log(JSON.stringify({ event: 'sponsor-redeploy-window', live: win.live, remainingBlocks: win.remaining_blocks, remainingTxs: win.remaining_txs }));

// 2. Deploy.
const artifact = JSON.parse(await readFile(join(ROOT, 'contracts', 'out', 'AstragalSponsor.sol', 'AstragalSponsor.json'), 'utf8'));
const keyHex = `0x${Buffer.from(deployerAcct.privateKey).toString('hex')}`;
const account = privateKeyToAccount(keyHex);
deployerAcct.privateKey.fill(0);
const wallet = createWalletClient({ transport: http(RPC), account });
const gasPrice = (await c.getGasPrice()) * 13n / 10n;
const deployTx = await wallet.deployContract({
  abi: artifact.abi, bytecode: artifact.bytecode.object, account,
  args: [RELAYER, DRIP, DRIP], gas: 400000n, gasPrice, type: 'legacy',
});
const rc = await c.waitForTransactionReceipt({ hash: deployTx });
if (rc.status !== 'success') throw new Error(`sponsor deploy reverted: ${deployTx}`);
const sponsor = rc.contractAddress;
const deployCostQor = Number(rc.gasUsed * rc.effectiveGasPrice) / 1e18;
console.log(JSON.stringify({ event: 'sponsor-redeploy-deployed', address: sponsor, deployTx, block: Number(rc.blockNumber), gasUsed: rc.gasUsed.toString(), costQor: deployCostQor.toFixed(9) }));

// 3. Verify immutables on chain.
const operator = await c.readContract({ address: sponsor, abi: artifact.abi, functionName: 'OPERATOR' });
const drip = await c.readContract({ address: sponsor, abi: artifact.abi, functionName: 'DRIP_AMOUNT' });
const maxPer = await c.readContract({ address: sponsor, abi: artifact.abi, functionName: 'MAX_PER_ACCOUNT' });
if (operator.toLowerCase() !== RELAYER.toLowerCase()) throw new Error(`OPERATOR is ${operator}, expected relayer ${RELAYER}`);
if (drip !== DRIP || maxPer !== DRIP) throw new Error(`drip/max mismatch: ${drip}/${maxPer}`);
console.log(JSON.stringify({ event: 'sponsor-redeploy-verified', operator, dripQor: (Number(drip) / 1e18).toFixed(2), maxPerAccountQor: (Number(maxPer) / 1e18).toFixed(2) }));

// 4. Fund.
let fundTx = null;
if (fundWei > 0n) {
  fundTx = await wallet.sendTransaction({ account, to: sponsor, value: fundWei, gasPrice, type: 'legacy' });
  const fr = await c.waitForTransactionReceipt({ hash: fundTx });
  if (fr.status !== 'success') throw new Error(`sponsor fund reverted: ${fundTx}`);
  console.log(JSON.stringify({ event: 'sponsor-redeploy-funded', tx: fundTx, block: Number(fr.blockNumber), amountQor: fundQor.toFixed(3) }));
}
const balance = await c.getBalance({ address: sponsor });
console.log(JSON.stringify({ event: 'sponsor-redeploy-balance', balanceQor: (Number(balance) / 1e18).toFixed(3) }));

// 5. Record: diana.json (live sponsor), render.yaml, own-accounts.json, spend ledger.
const dianaPath = join(ROOT, 'contracts', 'deployments', 'diana.json');
const diana = JSON.parse(await readFile(dianaPath, 'utf8'));
const old = diana.live.contracts.AstragalSponsor;
diana.live.contracts.AstragalSponsor = {
  address: sponsor,
  deployTx,
  block: Number(rc.blockNumber),
  gasUsed: Number(rc.gasUsed),
  costQor: deployCostQor.toFixed(9),
  artifactDeployedKeccak: old.artifactDeployedKeccak,
  // Never copy the old deployedBytecodeKeccak: the re-deployed code
  // differs by its operator immutable, so its keccak differs too (the
  // 2026-11-29 re-deploy copied the old value and the live record then
  // disagreed with eth_getCode until corrected by hand). Record the
  // keccak of the code actually at the new address.
  deployedBytecodeKeccak: keccak256(await c.getCode({ address: sponsor })),
  constructorArgs: { operator: RELAYER, operatorNote: 'relayer (re-deployed 2026-11-29, Phase 6 step 1 unblocked)', dripQor: '0.07', maxPerAccountQor: '0.07' },
  supersedes: { address: OLD_SPONSOR, deployTx: old.deployTx, note: 'operator was the deployer (INTERIM); still holds its 1 QOR (no withdraw; drip-only 0.07/account)' },
};
if (fundTx) diana.live.sponsorFund = { tx: fundTx, block: Number((await c.getTransactionReceipt({ hash: fundTx })).blockNumber), amountQor: fundQor.toFixed(3) };
await writeFile(dianaPath, `${JSON.stringify(diana, null, 2)}\n`);

const renderPath = join(ROOT, 'render.yaml');
let render = await readFile(renderPath, 'utf8');
render = render.replace(
  /# SPONSOR operator is still the INTERIM deployer \(Phase 6 note\) —\n      # re-deploy with operator=relayer once the relayer account exists\.\n      - key: SPONSOR_CONTRACT\n        value: "0xd572e10a5a19d5f3bc08bec7c9b1476583e5b080"/,
  `# SPONSOR operator is the relayer since 2026-11-29 (re-deploy; the old\n      # deployer-operated sponsor 0xd572e10a… still holds its 1 QOR).\n      - key: SPONSOR_CONTRACT\n        value: "${sponsor}"`,
);
if (!render.includes(sponsor)) throw new Error('render.yaml SPONSOR_CONTRACT replacement did not apply — update it by hand');
await writeFile(renderPath, render);

const ownPath = join(ROOT, 'backend', 'config', 'own-accounts.json');
const own = JSON.parse(await readFile(ownPath, 'utf8'));
const sponsorEntry = (own.accounts ?? []).find((a) => a.role === 'sponsor-contract' && a.address?.toLowerCase() === OLD_SPONSOR.toLowerCase());
if (sponsorEntry) {
  sponsorEntry.address = sponsor;
  await writeFile(ownPath, `${JSON.stringify(own, null, 2)}\n`);
} else {
  console.log(JSON.stringify({ event: 'sponsor-redeploy-own-accounts-skipped', reason: 'live sponsor-contract entry not found at the expected address — update backend/config/own-accounts.json by hand', newAddress: sponsor }));
}

// 5b. Frontend deployments (generated from diana.json; no generator script
// in the repo — update the live sponsor entry in place).
const fePath = join(ROOT, 'frontend', 'src', 'data', 'deployments.json');
const fe = JSON.parse(await readFile(fePath, 'utf8'));
if (fe.contracts?.sponsor?.address?.toLowerCase() === OLD_SPONSOR.toLowerCase()) {
  fe.contracts.sponsor.address = sponsor;
  fe.contracts.sponsor.deployTx = deployTx;
  fe.contracts.sponsor.block = Number(rc.blockNumber);
  await writeFile(fePath, `${JSON.stringify(fe, null, 2)}\n`);
} else {
  console.log(JSON.stringify({ event: 'sponsor-redeploy-frontend-skipped', reason: 'live sponsor entry not found at the expected address — update frontend/src/data/deployments.json by hand', newAddress: sponsor }));
}

const spendPath = join(ROOT, 'ops', 'spend.json');
const spend = JSON.parse(await readFile(spendPath, 'utf8'));
spend.entries.push({
  probe: 'sponsor-redeploy',
  purpose: 're-deploy AstragalSponsor with operator=relayer (Phase 6 step 1)',
  deployTx, address: sponsor, oldAddress: OLD_SPONSOR, fundTx,
  costQor: parseFloat(deployCostQor.toFixed(9)),
  note: 'Gas only. The 1 QOR funding is a transfer into the new sponsor (usable for drips), not spend; the old sponsor still holds its 1 QOR (no withdraw; drip-only).',
  at: new Date().toISOString(),
});
spend.totalDrawnQor = parseFloat((spend.totalDrawnQor + deployCostQor).toFixed(9));
await writeFile(spendPath, `${JSON.stringify(spend, null, 2)}\n`);

console.log(JSON.stringify({ event: 'sponsor-redeploy-done', address: sponsor, totalDrawnQor: spend.totalDrawnQor }));
console.log(`
NEXT STEPS (run after this):
  1. gh api repos/mohamedwael201193/astragal/actions/variables/SPONSOR_CONTRACT -X PATCH -f value=${sponsor}
  2. gh workflow run renew-window.yml -f force=true   # rebuild the relayer window with the new sponsor in its targets
  3. Push (Render auto-deploys the backend with the new SPONSOR_CONTRACT from render.yaml), then check /api/health shows sponsor ${sponsor}
  4. First live drip (via POST /api/sponsor/drip) is the remaining verification of the new operator.
`);
