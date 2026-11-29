// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {KeeperRegistry} from "./KeeperRegistry.sol";
import {IAstragal} from "./interfaces/IAstragal.sol";

/// @title AstragalSettlement
/// @notice Bond settlement for Astragal (Spec 2.8). Split out of Astragal.sol
///      by P7: the monolithic core was 28,793 B runtime and Diana enforces
///      the contract-size limit at execution, so settlement lives here and
///      the core keeps the round engine + funds + claimables.
/// @dev The settlement is deployed separately, BEFORE the core, with the
///      core's predicted address (the core stores the settlement address as
///      an immutable; deploying it from the core would embed its init code
///      in the core's runtime and defeat the split). No owner, no admin,
///      no setter — both addresses are immutables set at deploy time.
///      Only the core may call `settle`; only this contract may call the
///      core's `settleApply`. The core holds the reentrancy lock for the
///      whole flow (its `settleAnchor` is nonReentrant) and `settleApply`
///      marks the anchor settled before any payout or slash call, so the
///      two-contract flow is as atomic as the monolithic version.
///      The registry's `slash` is restricted to the core, so this contract
///      never calls it directly: it returns the withheld mask and the core
///      performs the slashes in `settleApply`. `refundToAt(epoch, seat)` is a public
///      view, so the penalty distribution reads the epoch keeper's refundTo.
/// @notice The core's settlement-facing functions (implemented by Astragal).
interface IAstragalCore {
    function settleRead(uint64 r, address anchor)
        external
        view
        returns (
            uint8 status,
            uint8 state,
            bool settled,
            uint256 bond,
            address refundTo,
            uint8 postedMask,
            uint8 ackedMask
        );
    function roundEpoch(uint64 r) external view returns (uint64);
    function settleApply(
        uint64 r,
        address anchor,
        address settler,
        address[] calldata creditAccounts,
        uint256[] calldata creditAmounts,
        uint256 burnAmount,
        uint8 withheldMask,
        uint8 finalState
    ) external;
}

contract AstragalSettlement {
    IAstragalCore public immutable CORE;
    KeeperRegistry public immutable REGISTRY;
    uint8 public immutable T;
    uint8 public immutable N;
    uint16 public immutable RECON_PENALTY_BPS;
    uint16 public immutable SETTLER_BPS;

    error NotCore();
    error UnknownRound();
    error AlreadySettled();
    error ReconstructFirst();
    error NotReady();

    constructor(address core, address registry, uint8 t, uint8 n, uint16 reconPenaltyBps, uint16 settlerBps) {
        CORE = IAstragalCore(core);
        REGISTRY = KeeperRegistry(registry);
        T = t;
        N = n;
        RECON_PENALTY_BPS = reconPenaltyBps;
        SETTLER_BPS = settlerBps;
    }

    /// @notice Packed settlement inputs (one memory pointer, not seven locals:
    ///      the legacy codegen stack limit bit the tuple destructure).
    struct SettleInput {
        uint8 status;
        uint8 state;
        bool settled;
        uint256 bond;
        address refundTo;
        uint8 postedMask;
        uint8 ackedMask;
        uint64 epoch;
    }

    function _read(uint64 r, address anchor) internal view returns (SettleInput memory inp) {
        (inp.status, inp.state, inp.settled, inp.bond, inp.refundTo, inp.postedMask, inp.ackedMask) =
            CORE.settleRead(r, anchor);
        inp.epoch = CORE.roundEpoch(r);
    }

    /// @notice Packed settlement decision (one memory pointer).
    struct SettleOutcome {
        uint8 finalState;
        uint256 refunded;
        uint256 forfeited;
        address[] creditAccounts;
        uint256[] creditAmounts;
        uint256 burnAmount;
        uint8 withheldMask;
    }

    function settle(uint64 r, address anchor, address settler)
        external
        returns (uint8 finalState, uint256 refunded, uint256 forfeited)
    {
        if (msg.sender != address(CORE)) revert NotCore();
        SettleOutcome memory o = _decide(r, anchor, settler);
        CORE.settleApply(
            r, anchor, settler, o.creditAccounts, o.creditAmounts, o.burnAmount, o.withheldMask, o.finalState
        );
        return (o.finalState, o.refunded, o.forfeited);
    }

    function _decide(uint64 r, address anchor, address settler) internal view returns (SettleOutcome memory o) {
        SettleInput memory inp = _read(r, anchor);
        if (inp.state == uint8(IAstragal.AnchorState.None)) revert UnknownRound();
        if (inp.settled) revert AlreadySettled();

        o.finalState = inp.state;
        if (inp.state == uint8(IAstragal.AnchorState.Certified)) {
            // Certified and never revealed: reconstruction failed (posted < T)
            // forfeits the bond AND slashes every withholding acker — even
            // when the round itself Failed (otherwise a round with no other
            // contributors would let withholders escape slashing).
            // A certified anchor with >= T shares posted must be reconstructed
            // first (in-window, or late via reconstruct after finalize).
            if (_popcount(inp.postedMask) >= T) revert ReconstructFirst();
            o.finalState = uint8(IAstragal.AnchorState.Excluded);
            o.forfeited = inp.bond;
            (o.creditAccounts, o.creditAmounts, o.burnAmount) = _forfeitSplit(inp.bond, settler);
            o.withheldMask = inp.ackedMask & uint8(~inp.postedMask);
        } else if (inp.state == uint8(IAstragal.AnchorState.Fraud)) {
            // Proven dealing fraud forfeits, even in a Failed round.
            o.forfeited = inp.bond;
            (o.creditAccounts, o.creditAmounts, o.burnAmount) = _forfeitSplit(inp.bond, settler);
        } else if (inp.status == uint8(IAstragal.Status.Failed)) {
            // A Failed round refunds every remaining anchor in full.
            o.refunded = inp.bond;
            (o.creditAccounts, o.creditAmounts) = _singleCredit(inp.refundTo, inp.bond);
        } else if (inp.state == uint8(IAstragal.AnchorState.Uncertified)) {
            // Uncertified anchors are excluded and refunded in full.
            o.refunded = inp.bond;
            (o.creditAccounts, o.creditAmounts) = _singleCredit(inp.refundTo, inp.bond);
        } else if (inp.state == uint8(IAstragal.AnchorState.Revealed)) {
            o.refunded = inp.bond;
            (o.creditAccounts, o.creditAmounts) = _singleCredit(inp.refundTo, inp.bond);
        } else if (inp.state == uint8(IAstragal.AnchorState.Reconstructed)) {
            uint256 penalty = (inp.bond * RECON_PENALTY_BPS) / 10000;
            o.refunded = inp.bond - penalty;
            o.forfeited = penalty;
            (o.creditAccounts, o.creditAmounts, o.burnAmount) =
                _penaltySplit(inp, o.refunded, penalty);
        } else {
            revert NotReady();
        }
    }

    /// @notice Forfeit split: SETTLER_BPS to the settler's claimable, rest burned.
    function _forfeitSplit(uint256 amount, address settler)
        internal
        view
        returns (address[] memory accounts, uint256[] memory amounts, uint256 burnAmount)
    {
        uint256 settlerShare = (amount * SETTLER_BPS) / 10000;
        uint256 n = settlerShare > 0 ? 1 : 0;
        accounts = new address[](n);
        amounts = new uint256[](n);
        if (n == 1) {
            accounts[0] = settler;
            amounts[0] = settlerShare;
        }
        burnAmount = amount - settlerShare;
    }

    /// @notice One credit (full refund).
    function _singleCredit(address to, uint256 amount)
        internal
        pure
        returns (address[] memory accounts, uint256[] memory amounts)
    {
        accounts = new address[](1);
        amounts = new uint256[](1);
        accounts[0] = to;
        amounts[0] = amount;
    }

    /// @notice Split a reconstruction penalty equally among the keepers that
    ///      posted a valid share (credit to each seat's refundTo); rounding
    ///      remainder burned. A posting seat with no refundTo contributes its
    ///      share to the burn (mirrors the monolithic `_distributePenalty`).
    function _penaltySplit(SettleInput memory inp, uint256 refunded, uint256 penalty)
        internal
        view
        returns (address[] memory accounts, uint256[] memory amounts, uint256 burnAmount)
    {
        uint8 posted = _popcount(inp.postedMask);
        if (posted == 0 || penalty == 0) {
            accounts = new address[](1);
            amounts = new uint256[](1);
            accounts[0] = inp.refundTo;
            amounts[0] = refunded;
            burnAmount = penalty;
            return (accounts, amounts, burnAmount);
        }
        uint256 per = penalty / posted;
        uint256 distributed = 0;
        uint256 seatCredits = 0;
        for (uint8 seat = 1; seat <= N; seat++) {
            if ((inp.postedMask & uint8(1 << (seat - 1))) == 0) continue;
            if (REGISTRY.refundToAt(inp.epoch, seat) == address(0)) continue;
            seatCredits++;
        }
        accounts = new address[](1 + seatCredits);
        amounts = new uint256[](1 + seatCredits);
        accounts[0] = inp.refundTo;
        amounts[0] = refunded;
        uint256 i = 1;
        for (uint8 seat = 1; seat <= N; seat++) {
            if ((inp.postedMask & uint8(1 << (seat - 1))) == 0) continue;
            address to = REGISTRY.refundToAt(inp.epoch, seat);
            if (to == address(0)) continue;
            accounts[i] = to;
            amounts[i] = per;
            distributed += per;
            i++;
        }
        burnAmount = penalty - distributed;
    }

    function _popcount(uint8 x) internal pure returns (uint8 n) {
        while (x != 0) {
            n += x & 1;
            x >>= 1;
        }
    }
}
