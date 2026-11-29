// Every protocol digest (Spec 2.4), mirroring the abi.encode layouts in
// contracts/src/Astragal.sol, KeeperRegistry.sol, AstragalRaffle.sol and
// AstragalDice.sol. Each function takes the same arguments (in the same
// order) as its on-chain counterpart.
import { encodeHash, encodePackedHash, wordAddr, wordBytes32, wordUint } from './abi.mjs';
import { keccak256 } from './keccak.mjs';
import {
  DOM_ACK,
  DOM_ANCHOR_COMMIT,
  DOM_DERIVE,
  DOM_DICE_PLAY,
  DOM_GUEST_COMMIT,
  DOM_OUT,
  DOM_RAFFLE_ENTRY,
  DOM_SEAT_CLAIM,
  DOM_SEAT_LEAVE,
  DOM_SECRET,
  DOM_SHARE,
  DOM_TERM,
} from './domains.mjs';

export const hex = (b) => '0x' + BigInt(b).toString(16).padStart(64, '0');

/// @notice keccak256(abi.encode(DOM_SECRET, chainid, core, r, dealer, secret)).
export function secretCommit(chainid, core, r, dealer, secret) {
  return encodeHash([
    wordBytes32(DOM_SECRET),
    wordUint(chainid),
    wordAddr(core),
    wordUint(r),
    wordAddr(dealer),
    wordUint(secret),
  ]);
}

/// @notice keccak256(abi.encode(DOM_SHARE, chainid, core, r, anchor, seat, y)).
export function shareCommit(chainid, core, r, anchor, seat, y) {
  return encodeHash([
    wordBytes32(DOM_SHARE),
    wordUint(chainid),
    wordAddr(core),
    wordUint(r),
    wordAddr(anchor),
    wordUint(seat),
    wordUint(y),
  ]);
}

/// @notice keccak256(abi.encode(DOM_GUEST_COMMIT, chainid, core, r, guest, secretCommit, deadline)).
export function guestDigest(chainid, core, r, guest, commit, deadline) {
  return encodeHash([
    wordBytes32(DOM_GUEST_COMMIT),
    wordUint(chainid),
    wordAddr(core),
    wordUint(r),
    wordAddr(guest),
    wordBytes32(commit),
    wordUint(deadline),
  ]);
}

/// @notice keccak256(abi.encode(DOM_ANCHOR_COMMIT, chainid, core, r, anchor,
///      secretCommit, sharesRoot, envelopesRoot, refundTo, ANCHOR_BOND, deadline)).
export function anchorDigest(chainid, core, r, anchor, commit, sharesRoot, envelopesRoot, refundTo, anchorBond, deadline) {
  return encodeHash([
    wordBytes32(DOM_ANCHOR_COMMIT),
    wordUint(chainid),
    wordAddr(core),
    wordUint(r),
    wordAddr(anchor),
    wordBytes32(commit),
    wordBytes32(sharesRoot),
    wordBytes32(envelopesRoot),
    wordAddr(refundTo),
    wordUint(anchorBond),
    wordUint(deadline),
  ]);
}

/// @notice keccak256(abi.encode(DOM_ACK, chainid, core, r, seat, keeper, mask, deadline)).
export function ackDigest(chainid, core, r, seat, keeper, mask, deadline) {
  return encodeHash([
    wordBytes32(DOM_ACK),
    wordUint(chainid),
    wordAddr(core),
    wordUint(r),
    wordUint(seat),
    wordAddr(keeper),
    wordUint(mask),
    wordUint(deadline),
  ]);
}

/// @notice keccak256(abi.encode(DOM_SEAT_CLAIM, chainid, registry, seat, keeper,
///      kemKeyHash, refundTo, nonce, deadline)).
export function seatClaimDigest(chainid, registry, seat, keeper, kemKeyHash, refundTo, nonce, deadline) {
  return encodeHash([
    wordBytes32(DOM_SEAT_CLAIM),
    wordUint(chainid),
    wordAddr(registry),
    wordUint(seat),
    wordAddr(keeper),
    wordBytes32(kemKeyHash),
    wordAddr(refundTo),
    wordUint(nonce),
    wordUint(deadline),
  ]);
}

/// @notice keccak256(abi.encode(DOM_SEAT_LEAVE, chainid, registry, seat, keeper, nonce, deadline)).
export function seatLeaveDigest(chainid, registry, seat, keeper, nonce, deadline) {
  return encodeHash([
    wordBytes32(DOM_SEAT_LEAVE),
    wordUint(chainid),
    wordAddr(registry),
    wordUint(seat),
    wordAddr(keeper),
    wordUint(nonce),
    wordUint(deadline),
  ]);
}

/// @notice keccak256(abi.encode(DOM_RAFFLE_ENTRY, chainid, raffle, raffleId, entrant, deadline)).
export function raffleEntryDigest(chainid, raffle, raffleId, entrant, deadline) {
  return encodeHash([
    wordBytes32(DOM_RAFFLE_ENTRY),
    wordUint(chainid),
    wordAddr(raffle),
    wordUint(raffleId),
    wordAddr(entrant),
    wordUint(deadline),
  ]);
}

/// @notice keccak256(abi.encode(DOM_DICE_PLAY, chainid, dice, round, player, deadline)).
export function dicePlayDigest(chainid, dice, round, player, deadline) {
  return encodeHash([
    wordBytes32(DOM_DICE_PLAY),
    wordUint(chainid),
    wordAddr(dice),
    wordUint(round),
    wordAddr(player),
    wordUint(deadline),
  ]);
}

/// @notice keccak256(abi.encode(DOM_TERM, r, dealer, secret)) — no chain, no core.
export function term(r, dealer, secret) {
  return encodeHash([wordBytes32(DOM_TERM), wordUint(r), wordAddr(dealer), wordUint(secret)]);
}

/// @notice keccak256(abi.encode(DOM_OUT, chainid, core, r, acc, anchorsIncluded, guestsIncluded)).
export function roundValue(chainid, core, r, acc, anchorsIncluded, guestsIncluded) {
  return encodeHash([
    wordBytes32(DOM_OUT),
    wordUint(chainid),
    wordAddr(core),
    wordUint(r),
    wordBytes32(acc),
    wordUint(anchorsIncluded),
    wordUint(guestsIncluded),
  ]);
}

/// @notice keccak256(abi.encode(DOM_DERIVE, value, consumer, salt)).
export function derive(value, consumer, salt) {
  return encodeHash([wordBytes32(DOM_DERIVE), wordBytes32(value), wordAddr(consumer), wordBytes32(salt)]);
}

/// @notice keccak256(abi.encodePacked(shareCommits)).
export function sharesRoot(shareCommits) {
  return encodePackedHash(shareCommits);
}

/// @notice keccak256(abi.encodePacked(keccak256(envelope) for each envelope)).
export function envelopesRoot(envelopes) {
  const hashes = envelopes.map((e) => keccak256(e));
  return encodePackedHash(hashes);
}

/// @notice The exact bytes a key signs for a protocol digest (PqLib.message):
///      "qorechain-msg-v1|qorechain-diana|0x" + 64 lowercase hex chars.
export function pqMessage(digest) {
  return `qorechain-msg-v1|qorechain-diana|${digest}`;
}
