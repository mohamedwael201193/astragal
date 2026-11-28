// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IAstragal} from "../interfaces/IAstragal.sol";

/// @title AstragalConsumerBase
/// @notice Base for example consumers. Encodes the consumer rule (Spec 2.13, R1-R4)
///      as helpers so every consumer follows it the same way:
///      (R1) pick a round that is Open with at least MIN_LEAD blocks of commit window
///      left when state becomes irreversible; (R2) close entries before commitEnd;
///      (R3) settle only when `randomness` is ready and, if bias-resistance is needed,
///      `isStrong`; (R4) on RoundFailed, refund.
abstract contract AstragalConsumerBase {
    IAstragal public immutable BEACON;
    /// @notice Minimum commit lead (blocks) required when entries close.
    uint32 public immutable MIN_LEAD;

    error RoundNotOpen();
    error NotEnoughLead();
    error NotReady();
    error NotStrong();
    error RoundFailed();

    constructor(address beacon, uint32 minLead) {
        if (beacon == address(0)) revert NotReady();
        BEACON = IAstragal(beacon);
        MIN_LEAD = minLead;
    }

    /// @notice R1: the newest Open round with at least MIN_LEAD blocks of commit
    ///      window left, or 0 if none qualifies.
    function _pickRound() internal view returns (uint64) {
        return BEACON.openRoundFor(MIN_LEAD);
    }

    /// @notice R1+R2: require the round to be Open with enough commit lead left.
    function _requireOpenWithLead(uint64 round) internal view {
        if (BEACON.status(round) != IAstragal.Status.Open) revert RoundNotOpen();
        (, uint64 commitEnd,,,) = BEACON.timing(round);
        if (commitEnd <= block.number || commitEnd - block.number < MIN_LEAD) revert NotEnoughLead();
    }

    /// @notice R3: require the round Finalized and return its value.
    function _requireValue(uint64 round) internal view returns (bytes32) {
        (bytes32 value, bool ready) = BEACON.randomness(round);
        if (!ready) revert NotReady();
        return value;
    }

    /// @notice R3 (strong): require Finalized AND at least one anchor included.
    function _requireStrongValue(uint64 round) internal view returns (bytes32) {
        if (!BEACON.isStrong(round)) revert NotStrong();
        return BEACON.requireRandomness(round);
    }

    /// @notice R4: revert with RoundFailed if the round failed (callers refund).
    function _requireNotFailed(uint64 round) internal view {
        if (BEACON.status(round) == IAstragal.Status.Failed) revert RoundFailed();
    }
}
