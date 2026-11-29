// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @title IAstragal
/// @notice The public interface other teams call (Spec 3.2).
/// @dev Consumer rules R1-R4 (Spec 2.13): (R1) choose a round `r` that is Open and whose
///      commitEnd(r) - block.number >= MIN_LEAD at the moment the consumer's state becomes
///      irreversible; (R2) close every entry/bet BEFORE commitEnd(r); (R3) settle only when
///      randomness(r) is ready and, if the use needs bias-resistance, isStrong(r); (R4) if
///      RoundFailed, refund. A consumer that follows R1-R4 cannot be steered by anyone who
///      learns the output after entries closed.
interface IAstragal {
    enum Status {
        None,
        Open,
        Finalized,
        Failed
    }

    enum AnchorState {
        None,
        Committed,
        Certified,
        Uncertified,
        Revealed,
        Reconstructed,
        Fraud,
        Excluded
    }

    event RoundOpened(
        uint64 indexed round,
        uint64 epoch,
        uint64 openBlock,
        uint64 commitEnd,
        uint64 ackEnd,
        uint64 revealEnd,
        uint64 reconEnd
    );
    event RoundFinalized(uint64 indexed round, bytes32 value, uint8 anchorsIncluded, uint16 guestsIncluded);
    event RoundFailed(uint64 indexed round);

    /// @return the latest opened round id (0 if none)
    function lastRound() external view returns (uint64);
    function status(uint64 round) external view returns (Status);
    /// @return openBlock, commitEnd, ackEnd, revealEnd, reconEnd (all 0 for an unknown round)
    function timing(uint64 round) external view returns (uint64, uint64, uint64, uint64, uint64);
    /// @notice Commit-window end for a round (0 for an unknown round).
    function commitEndOf(uint64 round) external view returns (uint64);
    /// @notice The beacon value. `ready` is true only when the round is Finalized. Never reverts.
    function randomness(uint64 round) external view returns (bytes32 value, bool ready);
    /// @notice Reverts `NotReady(round)` unless Finalized.
    function requireRandomness(uint64 round) external view returns (bytes32);
    /// @return true iff Finalized and at least one anchor was included (bias-resistance claim applies)
    function isStrong(uint64 round) external view returns (bool);
    /// @return anchorsIncluded, guestsIncluded for a Finalized round, else (0,0)
    function strength(uint64 round) external view returns (uint8, uint16);
    /// @notice Per-consumer, per-use value: keccak256(abi.encode(DOM_DERIVE, value, consumer, salt)). Reverts NotReady.
    function derive(uint64 round, address consumer, bytes32 salt) external view returns (bytes32);
    /// @notice Newest Open round whose commit window still has at least `minLead` blocks left, or 0.
    function openRoundFor(uint32 minLead) external view returns (uint64);
    /// @notice Permissionless; reverts `TooSoon`, `EpochEnding`, `CommitteeNotReady`.
    function openRound() external returns (uint64);
    function precompiles() external pure returns (address verifyPc, address keysPc);
}
