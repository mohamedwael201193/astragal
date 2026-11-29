// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {AstragalConsumerBase} from "./AstragalConsumerBase.sol";
import {IAstragal} from "../interfaces/IAstragal.sol";

/// @title ExampleCoinFlip
/// @notice Minimal example consumer showing the R1-R4 rule end to end. A player opens
///      a flip bound to an Open round with enough commit lead (R1); the flip settles
///      only once the round is Finalized AND strong (R3), from `derive(round, this,
///      flipId)` bit 0. If the round Failed (R4) the flip is void — there is no money
///      at stake in this example, so "refund" is just the void state.
contract ExampleCoinFlip is AstragalConsumerBase {
    enum FlipStatus {
        None,
        Pending,
        Heads,
        Tails,
        Void
    }

    struct Flip {
        address player;
        uint64 round;
        FlipStatus status;
    }

    mapping(uint256 => Flip) private _flips;
    uint256 public nextFlipId;

    event FlipOpened(uint256 indexed flipId, address indexed player, uint64 round);
    event FlipSettled(uint256 indexed flipId, bool heads);
    event FlipVoided(uint256 indexed flipId);

    error UnknownFlip();
    error WrongState();

    constructor(address beacon, uint32 minLead) AstragalConsumerBase(beacon, minLead) {}

    function flipOf(uint256 flipId) external view returns (address player, uint64 round, FlipStatus status) {
        Flip storage f = _flips[flipId];
        return (f.player, f.round, f.status);
    }

    /// @notice Open a flip on a round with enough commit lead left (R1, R2: the flip
    ///      is the irreversible state, so it must open before commitEnd - MIN_LEAD).
    function openFlip(uint64 round) external returns (uint256 flipId) {
        _requireOpenWithLead(round);
        flipId = ++nextFlipId;
        _flips[flipId] = Flip({player: msg.sender, round: round, status: FlipStatus.Pending});
        emit FlipOpened(flipId, msg.sender, round);
    }

    /// @notice Settle from the Finalized strong round (R3). Anyone may call.
    function settleFlip(uint256 flipId) external returns (bool heads) {
        Flip storage f = _flips[flipId];
        if (f.status == FlipStatus.None) revert UnknownFlip();
        if (f.status != FlipStatus.Pending) revert WrongState();
        if (VIEWS.status(f.round) == IAstragal.Status.Failed) {
            f.status = FlipStatus.Void;
            emit FlipVoided(flipId);
            return false;
        }
        bytes32 derived = _requireStrongDerived(f.round, bytes32(flipId));
        heads = uint256(derived) & 1 == 1;
        f.status = heads ? FlipStatus.Heads : FlipStatus.Tails;
        emit FlipSettled(flipId, heads);
    }
}
