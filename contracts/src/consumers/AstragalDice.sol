// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {PqBase} from "../PqBase.sol";
import {Domains} from "../libs/Domains.sol";
import {IAstragal} from "../interfaces/IAstragal.sol";
import {IAstragalViews} from "../interfaces/IAstragalViews.sol";

/// @title AstragalDice
/// @notice Free-play dice (no wagering, no house, no payable `bet()` — Spec App. D).
///      A player with a PoP-proven ML-DSA-87 key signs once per Finalized round; the
///      throw is `derive(round, this, player)` mapped to four d6. The same player
///      replaying the same round gets the same throw (it is derived, not drawn twice).
contract AstragalDice is PqBase {
    IAstragalViews public immutable VIEWS;

    mapping(uint64 => mapping(address => uint8[4])) private _throws;
    mapping(uint64 => mapping(address => bool)) private _played;

    event DicePlayed(uint64 indexed round, address indexed player, uint8 d1, uint8 d2, uint8 d3, uint8 d4);

    error NotReady();
    error Expired();
    error AlreadyPlayed();

    constructor(address verifyPc, address keysPc, address views) PqBase(verifyPc, keysPc) {
        if (views == address(0)) revert NotReady();
        VIEWS = IAstragalViews(views);
    }

    /// @notice The four dice for a beacon value: bytes 0..3, each mod 6 + 1.
    function throwOf(bytes32 v) public pure returns (uint8[4] memory dice) {
        for (uint256 i; i < 4; i++) {
            dice[i] = uint8(uint8(v[i]) % 6) + 1;
        }
    }

    function throwPlayed(uint64 round, address player) external view returns (bool, uint8[4] memory) {
        return (_played[round][player], _throws[round][player]);
    }

    /// @notice Digest a player signs to play a round.
    function digestPlay(uint64 round, address player, uint64 deadline) external view returns (bytes32) {
        return keccak256(abi.encode(Domains.DOM_DICE_PLAY, block.chainid, address(this), round, player, deadline));
    }

    /// @notice Play a Finalized round (free; signed; once per player per round).
    function play(uint64 round, address player, uint64 deadline, bytes calldata sig)
        external
        returns (uint8[4] memory dice)
    {
        if (VIEWS.status(round) != IAstragal.Status.Finalized) revert NotReady();
        if (block.number > deadline) revert Expired();
        if (_played[round][player]) revert AlreadyPlayed();
        _requireSig(
            player,
            keccak256(abi.encode(Domains.DOM_DICE_PLAY, block.chainid, address(this), round, player, deadline)),
            sig
        );
        bytes32 derived = VIEWS.derive(round, address(this), bytes32(uint256(uint160(player))));
        dice = throwOf(derived);
        _played[round][player] = true;
        _throws[round][player] = dice;
        emit DicePlayed(round, player, dice[0], dice[1], dice[2], dice[3]);
    }
}
