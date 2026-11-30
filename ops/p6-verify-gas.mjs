// P6 pqcVerify gas probe (2026-11-29): deploy PqLibHarness linked to the
// LIVE PqLib, then eth_estimateGas verify() with the REAL round-2 guest
// signature (extracted from commitGuest tx 0x62c37658...), plus eth_call
// verify true / tampered false. Also estimates keyStatus (0x0A02).
//   node ops/p6-verify-gas.mjs
// Needs a BROAD deployer window (creation is refused under a scoped one):
// opens one first (0.15 QOR). Deploy ~0.05 QOR. Writes
// evidence/p6-verify-gas.json. Seed: read in-process only, never printed.
import { readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(join(ROOT, 'contracts', 'package.json'));
const { createPublicClient, createWalletClient, http, decodeAbiParameters, encodeFunctionData, keccak256 } = require('viem');
const { privateKeyToAccount } = require('viem/accounts');
const { deriveEvmAccount, hexToBech32 } = require('@qorechain/sdk');
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
const run = promisify(execFile);

const RPC = 'https://evm-testnet.qore.host';
const LIVE_PQLIB = '0xe1814c1b0a289ed93fa8ab3d3d1ce3f3cb8a9346';
const VERIFY_PC = '0x0000000000000000000000000000000000000a01';
const KEYS_PC = '0x0000000000000000000000000000000000000a02';
const VIEWS = '0xf8ed91e26ab5e7c38860240517e55b90e21dd8bb';
const COMMIT_TX = '0x62c37658a39a46067c5071a6be7e2b185f61d1106e10493e34c8d809a815fd6d';
const GUEST = '0x463D25991dc1c4191a5EC8e93C87516FB1367F16';

const c = createPublicClient({ transport: http(RPC) });

// 1. Broad window for the deployer (creation needs it).
const raw = await readFile(join(process.env.HOME ?? '', 'workspace', 'user', 'files', 'env-abd70884.txt'), 'utf8');
const seedLine = raw.split('\n').map((l) => l.replace(/\r$/, '')).find((l) => l.startsWith('seed='));
const mnemonic = seedLine.slice('seed='.length).trim();
const deployerAcct = await deriveEvmAccount(mnemonic);
const deployerQor1 = hexToBech32(deployerAcct.address, 'qor');
// Broad window via the ops/window.mjs CLI (window.mjs runs main() on
// import, so it cannot be imported — call it as a subprocess).
const { stdout: winOut } = await run('node', ['ops/window.mjs', '--sender', deployerQor1, '--blocks', '17280', '--txs', '500', '--max-value-qor', '20', '--force'], { cwd: ROOT, timeout: 120000 });
const win = JSON.parse(winOut);
console.log('broad window:', JSON.stringify(win));

// 2. Deploy the harness (link PqLib to LIVE).
const artifact = JSON.parse(await readFile(join(ROOT, 'contracts', 'out', 'PqLibHarness.sol', 'PqLibHarness.json'), 'utf8'));
let bytecode = artifact.bytecode.object;
const refs = artifact.bytecode.linkReferences ?? {};
for (const [file, libs] of Object.entries(refs)) {
  for (const [lib, positions] of Object.entries(libs)) {
    if (lib !== 'PqLib') throw new Error(`unexpected library ${lib}`);
    for (const { start, length } of positions) {
      const placeholder = bytecode.slice(start * 2 + 2, (start + length) * 2 + 2);
      if (!/^__\$[0-9a-f]{34}\$__$/.test(placeholder)) throw new Error(`bad placeholder ${placeholder}`);
      bytecode = bytecode.slice(0, start * 2 + 2) + LIVE_PQLIB.slice(2).toLowerCase() + bytecode.slice((start + length) * 2 + 2);
    }
  }
}
const keyHex = `0x${Buffer.from(deployerAcct.privateKey).toString('hex')}`;
const account = privateKeyToAccount(keyHex);
deployerAcct.privateKey.fill(0);
const wallet = createWalletClient({ transport: http(RPC), account });
const gasPrice = await c.getGasPrice();
const deployTx = await wallet.deployContract({ abi: artifact.abi, bytecode, account, gas: 2000000n, gasPrice: (gasPrice * 13n) / 10n, type: 'legacy' });
const rc = await c.waitForTransactionReceipt({ hash: deployTx });
if (rc.status !== 'success') throw new Error(`harness deploy reverted: ${deployTx}`);
const harness = rc.contractAddress;
const deployCostQor = Number(rc.gasUsed * rc.effectiveGasPrice) / 1e18;
console.log('harness:', harness, 'deployTx:', deployTx, 'gasUsed:', rc.gasUsed.toString(), 'costQor:', deployCostQor);

// 3. Real round-2 guest signature from the commit tx calldata.
const tx = await c.getTransaction({ hash: COMMIT_TX });
const commitAbi = [{ type: 'function', name: 'commitGuest', stateMutability: 'nonpayable', inputs: [{ type: 'uint64' }, { type: 'address' }, { type: 'bytes32' }, { type: 'uint64' }, { type: 'bytes' }], outputs: [] }];
const [round, guest, secretCommit, deadline, sig] = decodeAbiParameters(
  [{ type: 'uint64' }, { type: 'address' }, { type: 'bytes32' }, { type: 'uint64' }, { type: 'bytes' }],
  `0x${tx.input.slice(10)}`,
);
console.log('commit args: round', round.toString(), 'guest', guest, 'deadline', deadline.toString(), 'sigBytes', (sig.length - 2) / 2);

// 4. pk via harness keyStatus, digest via Views, msg via harness message().
const harnessAbi = artifact.abi;
const ks = await c.readContract({ address: harness, abi: harnessAbi, functionName: 'keyStatus', args: [KEYS_PC, GUEST] });
const pk = ks.pubkey ?? ks[2];
console.log('keyStatus: ok', ks.ok ?? ks[0], 'algoId', ks.algoId ?? ks[1], 'pkBytes', (pk.length - 2) / 2, 'possessionProven', ks.possessionProven ?? ks[3]);
const viewsAbi = [{ type: 'function', name: 'digestGuest', stateMutability: 'view', inputs: [{ type: 'uint64' }, { type: 'address' }, { type: 'bytes32' }, { type: 'uint64' }], outputs: [{ type: 'bytes32' }] }];
const digest = await c.readContract({ address: VIEWS, abi: viewsAbi, functionName: 'digestGuest', args: [round, guest, secretCommit, deadline] });
const msgBytes = await c.readContract({ address: harness, abi: harnessAbi, functionName: 'message', args: [digest] });
console.log('digest', digest, 'msgBytes', (msgBytes.length - 2) / 2);

// 5. verify() true / tampered false (eth_call) + estimateGas.
const verifyArgs = [VERIFY_PC, pk, sig, msgBytes];
const ok = await c.readContract({ address: harness, abi: harnessAbi, functionName: 'verify', args: verifyArgs });
const tampered = await c.readContract({ address: harness, abi: harnessAbi, functionName: 'verify', args: [VERIFY_PC, pk, sig, `0x${'00'.repeat(32)}${msgBytes.slice(66)}`] });
const estVerify = await c.estimateGas({ account: deployerAcct.address, address: harness, abi: harnessAbi, functionName: 'verify', args: verifyArgs });
const estKeyStatus = await c.estimateGas({ account: deployerAcct.address, address: harness, abi: harnessAbi, functionName: 'keyStatus', args: [KEYS_PC, GUEST] });
console.log('verify real:', ok, 'tampered:', tampered, 'estimateGas verify:', estVerify.toString(), 'keyStatus:', estKeyStatus.toString());

const out = {
  probe: 'P6',
  ranAt: new Date().toISOString(),
  head: (await c.getBlockNumber()).toString(),
  windowTx: win.txHash,
  harness: { address: harness, deployTx, block: rc.blockNumber.toString(), gasUsed: rc.gasUsed.toString(), costQor: deployCostQor, linkedPqLib: LIVE_PQLIB },
  inputs: { commitTx: COMMIT_TX, round: round.toString(), guest, secretCommit, deadline: deadline.toString(), sigBytes: (sig.length - 2) / 2, pkBytes: (pk.length - 2) / 2, msgBytes: (msgBytes.length - 2) / 2, digest },
  results: { verifyRealSig: ok, verifyTamperedMsg: tampered, estimateGasVerify: estVerify.toString(), estimateGasKeyStatus: estKeyStatus.toString() },
  note: 'estimateGas on a view via eth_estimateGas; the on-chain commitGuest receipt gasUsed was 750,000 (receipt-floored at 50% of the 1,500,000 limit — the limit, not the cost). The verify() estimate is the precompile-call cost inside PqLib.verify.',
};
await writeFile(join(ROOT, 'evidence', 'p6-verify-gas.json'), JSON.stringify(out, null, 2));
console.log('wrote evidence/p6-verify-gas.json');
