// FROZEN ABIs (gate 2.G, commit 15f6327, source 6a35229, solc 0.8.28).
// Same fail-fast loader as ./astragal.mjs: every ABI is verified against
// FREEZE.json at import. The pre-freeze scaffold (transcribed from Spec
// 3.5/3.7) is gone. Notable frozen deltas vs the scaffold, all verified
// against contracts/abi/*.json before the swap:
//   - write functions used by the relayer (commitGuest, commitAnchor,
//     revealGuest, revealAnchor, ack, postShare, reconstruct, openRound,
//     closeAcks, finalize, settleAnchor, claimSeat, leaveSeat, enterSigned,
//     play, fulfil, drip, createRaffle, draw) are byte-identical.
//   - KeeperRegistry gains claimNonce(seat) (the per-seat claim nonce that
//     goes into the seat digests); there is no `nonces(address)` getter —
//     keeper.mjs used it with a silent .catch(()=>0n), which would have
//     signed every seat claim with nonce 0.
//   - SeatClaimed gains a 5th field (refundTo).
//   - Frozen ABIs carry the custom errors, so decodeRevert can name them.
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

function loadFrozen(name) {
  const freeze = JSON.parse(readFileSync(new URL('./FREEZE.json', import.meta.url), 'utf8'));
  const entry = freeze.contracts[name];
  if (!entry) throw new Error(`frozen ABI ${name} missing from FREEZE.json`);
  const doc = JSON.parse(readFileSync(new URL(`./${name}.json`, import.meta.url), 'utf8'));
  const hash = createHash('sha256').update(JSON.stringify(doc.abi)).digest('hex');
  if (hash !== doc.abiSha256) throw new Error(`frozen ABI ${name}: abiSha256 mismatch in ${name}.json`);
  if (hash !== entry.abiSha256) throw new Error(`frozen ABI ${name}: abiSha256 drift vs FREEZE.json`);
  if (doc.frozenAt !== freeze.frozenAt || doc.sourceCommit !== freeze.sourceCommit) {
    throw new Error(`frozen ABI ${name}: freeze stamp drift vs FREEZE.json`);
  }
  return doc.abi;
}

export const REGISTRY_ABI = loadFrozen('KeeperRegistry');
export const RAFFLE_ABI = loadFrozen('AstragalRaffle');
export const ROUTER_ABI = loadFrozen('AstragalRouter');
export const DICE_ABI = loadFrozen('AstragalDice');
export const SPONSOR_ABI = loadFrozen('AstragalSponsor');
