// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {PqBase} from "./PqBase.sol";
import {Domains} from "./libs/Domains.sol";
import {IAstragal} from "./interfaces/IAstragal.sol";
import {IAstragalViews} from "./interfaces/IAstragalViews.sol";

/// @title AstragalRaffle
/// @notice Permissionless raffles drawn from Finalized Astragal rounds. Anyone may fund
///      the pot; entrants join with an ML-DSA-87 signature (one entry each) before the
///      bound round's commit window ends (consumer rule R2). The winner is
///      `derive(round, this, raffleId) % entrantCount`, paid pull. If the round Failed,
///      funders are refunded pro-rata. No owner; no house; the house guest enters at
///      most one entry per raffle as an ops rule (J1-04), disclosed on every surface.
contract AstragalRaffle is PqBase {
    IAstragalViews public immutable VIEWS;

    struct Raffle {
        uint64 round;
        uint256 pot;
        bool drawn;
        bool refunded;
        address winner;
    }

    mapping(uint256 => Raffle) private _raffles;
    mapping(uint256 => address[]) private _entrants;
    mapping(uint256 => mapping(address => bool)) private _entered;
    mapping(uint256 => mapping(address => uint256)) private _funded;
    mapping(uint256 => address[]) private _funders;
    mapping(address => uint256) private _claimable;
    uint256 public nextId;
    bool private _locked;

    event RaffleCreated(uint256 indexed raffleId, uint64 round);
    event RaffleFunded(uint256 indexed raffleId, address indexed funder, uint256 amount, uint256 pot);
    event RaffleEntered(uint256 indexed raffleId, address indexed entrant);
    event RafflePaid(uint256 indexed raffleId, address indexed winner, uint256 amount, uint64 round);
    event RaffleRefunded(uint256 indexed raffleId, uint64 round, uint256 pot);

    error UnknownRaffle();
    error WrongState();
    error Expired();
    error AlreadyEntered();
    error NoEntrants();
    error NotReady();
    error NothingToWithdraw();
    error TransferFailed();
    error Reentrant();

    modifier nonReentrant() {
        if (_locked) revert Reentrant();
        _locked = true;
        _;
        _locked = false;
    }

    constructor(address verifyPc, address keysPc, address views) PqBase(verifyPc, keysPc) {
        if (views == address(0)) revert UnknownRaffle();
        VIEWS = IAstragalViews(views);
    }

    function claimable(address account) external view returns (uint256) {
        return _claimable[account];
    }

    function raffleOf(uint256 raffleId)
        external
        view
        returns (uint64 round, uint256 pot, bool drawn, bool refunded, address winner, uint256 entrantCount)
    {
        Raffle storage r = _raffles[raffleId];
        return (r.round, r.pot, r.drawn, r.refunded, r.winner, _entrants[raffleId].length);
    }

    function entrantAt(uint256 raffleId, uint256 i) external view returns (address) {
        return _entrants[raffleId][i];
    }

    function isEntered(uint256 raffleId, address entrant) external view returns (bool) {
        return _entered[raffleId][entrant];
    }

    /// @notice Digest an entrant signs to join a raffle.
    function digestEntry(uint256 raffleId, address entrant, uint64 deadline) external view returns (bytes32) {
        return
            keccak256(abi.encode(Domains.DOM_RAFFLE_ENTRY, block.chainid, address(this), raffleId, entrant, deadline));
    }

    /// @notice Create a raffle bound to the newest Open round.
    function createRaffle() external returns (uint256 raffleId) {
        uint64 round = VIEWS.lastRound();
        if (round == 0 || VIEWS.status(round) != IAstragal.Status.Open) revert UnknownRaffle();
        raffleId = ++nextId;
        _raffles[raffleId].round = round;
        emit RaffleCreated(raffleId, round);
    }

    /// @notice Fund the pot (anyone, any amount, before the draw).
    function fund(uint256 raffleId) external payable {
        Raffle storage r = _raffles[raffleId];
        if (r.round == 0 || r.drawn || r.refunded) revert WrongState();
        if (msg.value == 0) revert NothingToWithdraw();
        if (_funded[raffleId][msg.sender] == 0) _funders[raffleId].push(msg.sender);
        _funded[raffleId][msg.sender] += msg.value;
        r.pot += msg.value;
        emit RaffleFunded(raffleId, msg.sender, msg.value, r.pot);
    }

    /// @notice Join with an ML-DSA-87 signature. Entries close at the round's commitEnd.
    function enterSigned(uint256 raffleId, address entrant, uint64 deadline, bytes calldata sig) external {
        Raffle storage r = _raffles[raffleId];
        if (r.round == 0 || r.drawn || r.refunded) revert WrongState();
        uint64 commitEnd = VIEWS.commitEndOf(r.round);
        if (block.number >= commitEnd) revert Expired();
        if (block.number > deadline) revert Expired();
        if (_entered[raffleId][entrant]) revert AlreadyEntered();
        _requireSig(
            entrant,
            keccak256(abi.encode(Domains.DOM_RAFFLE_ENTRY, block.chainid, address(this), raffleId, entrant, deadline)),
            sig
        );
        _entered[raffleId][entrant] = true;
        _entrants[raffleId].push(entrant);
        emit RaffleEntered(raffleId, entrant);
    }

    /// @notice Draw the winner from the Finalized round. Pot paid pull to the winner.
    function draw(uint256 raffleId) external nonReentrant returns (address winner) {
        Raffle storage r = _raffles[raffleId];
        if (r.round == 0 || r.drawn || r.refunded) revert WrongState();
        if (VIEWS.status(r.round) != IAstragal.Status.Finalized) revert NotReady();
        if (_entrants[raffleId].length == 0) revert NoEntrants();
        bytes32 drawValue = VIEWS.derive(r.round, address(this), bytes32(raffleId));
        winner = _entrants[raffleId][uint256(drawValue) % _entrants[raffleId].length];
        r.drawn = true;
        r.winner = winner;
        _claimable[winner] += r.pot;
        emit RafflePaid(raffleId, winner, r.pot, r.round);
    }

    /// @notice Refund funders pro-rata when the bound round Failed.
    function refund(uint256 raffleId) external nonReentrant {
        Raffle storage r = _raffles[raffleId];
        if (r.round == 0 || r.drawn || r.refunded) revert WrongState();
        if (VIEWS.status(r.round) != IAstragal.Status.Failed) revert NotReady();
        r.refunded = true;
        uint256 pot = r.pot;
        if (pot > 0) {
            // Pro-rata refund: the pot is exactly the sum of contributions, so
            // each funder gets its own contribution back.
            address[] storage funders = _funders[raffleId];
            for (uint256 i; i < funders.length; i++) {
                _claimable[funders[i]] += _funded[raffleId][funders[i]];
            }
        }
        emit RaffleRefunded(raffleId, r.round, pot);
    }

    /// @notice Pull out a claimable balance (raffle winnings / refunds).
    function withdraw() external nonReentrant {
        uint256 amount = _claimable[msg.sender];
        if (amount == 0) revert NothingToWithdraw();
        _claimable[msg.sender] = 0;
        (bool ok,) = payable(msg.sender).call{value: amount}("");
        if (!ok) revert TransferFailed();
    }
}
