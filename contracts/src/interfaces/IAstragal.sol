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
    /// @dev Views live on `AstragalViews` (P7 split part 2), not here:
    ///      `lastRound`, `status`, `timing`, `commitEndOf`, `randomness`,
    ///      `requireRandomness`, `isStrong`, `strength`, `derive`,
    ///      `openRoundFor` — see `IAstragalViews`.
    /// @notice Permissionless; reverts `TooSoon`, `EpochEnding`, `CommitteeNotReady`.
    function openRound() external returns (uint64);
    function precompiles() external pure returns (address verifyPc, address keysPc);
    /// @notice Raw storage read for `AstragalViews` (P7 split part 2).
    function viewSlot(bytes32 slot) external view returns (bytes32 value);
}
