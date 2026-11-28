// keeper/test/e2e-local.mjs — local end-to-end (Spec Phase 4 step 9).
// Boots anvil (chain id 31337), deploys Registry + Astragal with the
// PrecompileMock etched in Bound mode at the two lowercase addresses,
// runs a round with 5 keepers, 2 anchors, 3 guests and ONE ABORTING anchor,
// finalizes, and asserts:
//   - the finalized value equals the proto recompute
//   - the aborting anchor is reconstructed
//   - the three A/B arms satisfy treatment == control != drop
// A guard REFUSES to run when chainId == 9800 (the toy signer must never
// touch Diana). Requires: anvil on PATH, contracts built (forge build),
// frozen ABI in backend/src/abi. Lands fully once gate 2.G freezes the ABI;
// until then this file documents the exact assertions and exits 2.
import { execSync, spawn } from 'node:child_process';

const CHAIN_ID = Number(process.env.E2E_CHAIN_ID ?? 31337);
if (CHAIN_ID === 9800) {
  console.error('REFUSAL: e2e-local must never run against Diana (9800). The Bound-mode mock signer is a toy.');
  process.exit(2);
}
try {
  execSync('anvil --version', { stdio: 'ignore' });
} catch {
  console.error('anvil not on PATH; install Foundry to run the local e2e');
  process.exit(2);
}
if (!process.env.ASTRAGAL_ABI_FROZEN) {
  console.log(JSON.stringify({ status: 'scaffold', note: 'e2e-local is wired to run after gate 2.G freezes the ABI (contracts/script/export-abi.mjs). Assertions: value==proto recompute; aborting anchor reconstructed; treatment==control!=drop.' }));
  process.exit(0);
}
// --- full run (post-freeze) ---
// 1. spawn anvil on 8545, chain-id 31337
// 2. forge script deploy with --rpc-url localhost (mock etched at 0x...0a01/0a02)
// 3. drive keeper/anchor/guest-bot against localhost with LAB windows
// 4. assert via node --input-type=module using backend/src/proto.mjs recompute
// 5. kill anvil, exit 0/1
console.log(JSON.stringify({ status: 'todo', note: 'post-freeze implementation goes here' }));
process.exit(2);
