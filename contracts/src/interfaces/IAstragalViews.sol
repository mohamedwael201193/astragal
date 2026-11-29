// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IAstragal} from "./IAstragal.sol";

/// @title IAstragalViews
/// @notice The read-only face of Astragal (Spec 3.2, 3.6), implemented by
///      `AstragalViews`, NOT by the core. P7 split part 2: the core was
///      26,445 B, still 1,869 B over Diana's enforced 24,576 B contract-size
///      limit, and the views (~2,500 B) were the only remaining chunk big
///      enough to move. Every function here is byte-identical in behaviour
///      to the view it replaces on the core: same inputs, same outputs, same
///      reverts (`NotReady`), same domain separation (digests bind the CORE
///      address and `ANCHOR_BOND`, never this contract's address).
/// @dev The views contract reads the core's storage through the core's
///      `viewSlot(bytes32)` raw-slot reader and the core's public immutable
///      getters. The core storage layout it relies on is FROZEN (see
///      `AstragalViews`): any change to the core's state-variable order or
///      struct field order breaks these views and needs a spec version bump.
interface IAstragalViews {
    /// @return the total round length in blocks (COMMIT + ACK + REVEAL + RECON)
    function roundLength() external view returns (uint32);
    /// @return the latest opened round id (0 if none)
    function lastRound() external view returns (uint64);
    function status(uint64 round) external view returns (IAstragal.Status);
    /// @return openBlock, commitEnd, ackEnd, revealEnd, reconEnd (all 0 for an unknown round)
    function timing(uint64 round) external view returns (uint64, uint64, uint64, uint64, uint64);
    /// @notice Commit-window end for a round (0 for an unknown round).
    function commitEndOf(uint64 round) external view returns (uint64);
    /// @notice The beacon value. `ready` is true only when the round is Finalized. Never reverts.
    function randomness(uint64 round) external view returns (bytes32 value, bool ready);
    /// @notice Reverts `NotReady` unless Finalized.
    function requireRandomness(uint64 round) external view returns (bytes32);
    /// @return true iff Finalized and at least one anchor was included (bias-resistance claim applies)
    function isStrong(uint64 round) external view returns (bool);
    /// @return anchorsIncluded, guestsIncluded for a Finalized round, else (0,0)
    function strength(uint64 round) external view returns (uint8, uint16);
    /// @notice Per-consumer, per-use value: keccak256(abi.encode(DOM_DERIVE, value, consumer, salt)). Reverts NotReady.
    function derive(uint64 round, address consumer, bytes32 salt) external view returns (bytes32);
    /// @notice Newest Open round whose commit window still has at least `minLead` blocks left, or 0.
    function openRoundFor(uint32 minLead) external view returns (uint64);

    /// @notice Full round row (Spec 3.6): openBlock, epoch, status,
    ///      anchorCount, guestCount, anchorsIncluded, guestsIncluded,
    ///      unresolved, acksClosed, ackSeats, certifiedMask, acc, value.
    function round(uint64 r)
        external
        view
        returns (
            uint64,
            uint64,
            IAstragal.Status,
            uint8,
            uint16,
            uint8,
            uint16,
            uint8,
            bool,
            uint8,
            uint8,
            bytes32,
            bytes32
        );
    /// @notice Full anchor row (Spec 3.6): secretCommit, sharesRoot,
    ///      refundTo, bond, index, ackedMask, postedMask, state.
    function anchorOf(uint64 r, address a)
        external
        view
        returns (
            bytes32 secretCommit,
            bytes32 sharesRoot,
            address refundTo,
            uint96 bond,
            uint8 index,
            uint8 ackedMask,
            uint8 postedMask,
            uint8 state
        );
    function anchorAtIndex(uint64 r, uint8 i) external view returns (address);
    function guestCommitOf(uint64 r, address g) external view returns (bytes32);
    function guestRevealed(uint64 r, address g) external view returns (bool);
    function anchorSettled(uint64 r, address a) external view returns (bool);
    function sharePosted(uint64 r, address a, uint8 seat) external view returns (bool posted, uint256 y);
    function claimable(address account) external view returns (uint256);

    /// @notice Digests (Spec 2.4): identical to the core's removed views.
    function digestGuest(uint64 r, address g, bytes32 secretCommit, uint64 deadline) external view returns (bytes32);
    function digestAnchor(
        uint64 r,
        address a,
        bytes32 secretCommit,
        bytes32 sharesRoot,
        bytes32 envelopesRoot,
        address refundTo,
        uint64 deadline
    ) external view returns (bytes32);
    function digestAck(uint64 r, uint8 seat, address keeper, uint8 mask, uint64 deadline)
        external
        view
        returns (bytes32);
}
