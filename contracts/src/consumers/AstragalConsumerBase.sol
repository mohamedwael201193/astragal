// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IAstragal} from "../interfaces/IAstragal.sol";
import {IAstragalViews} from "../interfaces/IAstragalViews.sol";

/// @title AstragalConsumerBase
/// @notice Base for example consumers. Encodes the consumer rule (Spec 2.13, R1-R4)
///      as helpers so every consumer follows it the same way:
///      (R1) pick a round that is Open with at least MIN_LEAD blocks of commit window
///      left when state becomes irreversible; (R2) close entries before commitEnd;
///      (R3) settle only when `randomness` is ready and, if bias-resistance is needed,
///      `isStrong`; (R4) on RoundFailed, refund.
abstract contract AstragalConsumerBase {
    IAstragalViews public immutable VIEWS;
    /// @notice Minimum commit lead (blocks) required when entries close.
    uint32 public immutable MIN_LEAD;

    error RoundNotOpen();
    error NotEnoughLead();
    error NotReady();
    error NotStrong();
    error RoundFailed();

    constructor(address views, uint32 minLead) {
        if (views == address(0)) revert NotReady();
        VIEWS = IAstragalViews(views);
        MIN_LEAD = minLead;
    }

    /// @notice R1: the newest Open round with at least MIN_LEAD blocks of commit
    ///      window left, or 0 if none qualifies.
    function _pickRound() internal view returns (uint64) {
        return VIEWS.openRoundFor(MIN_LEAD);
    }

    /// @notice R1+R2: require the round to be Open with enough commit lead left.
    function _requireOpenWithLead(uint64 round) internal view {
        if (VIEWS.status(round) != IAstragal.Status.Open) revert RoundNotOpen();
        uint64 commitEnd = VIEWS.commitEndOf(round);
        if (commitEnd <= block.number || commitEnd - block.number < MIN_LEAD) revert NotEnoughLead();
    }

    /// @notice R3: require the round Finalized and return its value.
    function _requireValue(uint64 round) internal view returns (bytes32) {
        (bytes32 value, bool ready) = VIEWS.randomness(round);
        if (!ready) revert NotReady();
        return value;
    }

    /// @notice R3 (strong): require Finalized AND at least one anchor included.
    function _requireStrongValue(uint64 round) internal view returns (bytes32) {
        if (!VIEWS.isStrong(round)) revert NotStrong();
        return VIEWS.requireRandomness(round);
    }

    /// @notice R3 (strong) + per-consumer derivation: require Finalized AND
    ///      strong, return `derive(round, this, salt)` — the per-use value,
    ///      so two uses bound to the same round (two flips, two dice plays)
    ///      do not agree by construction. (The raw value must NOT be used
    ///      for a per-use outcome: every use of the round would share it.)
    function _requireStrongDerived(uint64 round, bytes32 salt) internal view returns (bytes32) {
        if (!VIEWS.isStrong(round)) revert NotStrong();
        return VIEWS.derive(round, address(this), salt);
    }

    /// @notice R4: revert with RoundFailed if the round failed (callers refund).
    function _requireNotFailed(uint64 round) internal view {
        if (VIEWS.status(round) == IAstragal.Status.Failed) revert RoundFailed();
    }
}
