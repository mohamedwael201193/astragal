// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {AstragalTestBase} from "./base/AstragalTestBase.sol";
import {AstragalSettlement} from "../src/AstragalSettlement.sol";

/// @notice Exposes the Settlement split helpers for direct unit tests.
///      `_penaltySplit`'s early-return branch (no posters, or zero penalty)
///      is unreachable through the live settle path — reconstruction requires
///      T shares posted, and the bond makes the penalty positive — so it is
///      tested here against its documented burn-all behaviour instead.
contract SettlementHarness is AstragalSettlement {
    constructor(address core, address registry) AstragalSettlement(core, registry, 3, 5, 1000, 1000) {}

    function exposedPenaltySplit(address refundTo, uint256 refunded, uint8 postedMask, uint256 penalty)
        external
        view
        returns (address[] memory accounts, uint256[] memory amounts, uint256 burnAmount)
    {
        return exposedPenaltySplitAt(0, refundTo, refunded, postedMask, penalty);
    }

    function exposedPenaltySplitAt(uint64 epoch, address refundTo, uint256 refunded, uint8 postedMask, uint256 penalty)
        public
        view
        returns (address[] memory accounts, uint256[] memory amounts, uint256 burnAmount)
    {
        SettleInput memory inp;
        inp.refundTo = refundTo;
        inp.postedMask = postedMask;
        inp.epoch = epoch;
        return _penaltySplit(inp, refunded, penalty);
    }

    function exposedForfeitSplit(uint256 amount, address settler)
        external
        view
        returns (address[] memory accounts, uint256[] memory amounts, uint256 burnAmount)
    {
        return _forfeitSplit(amount, settler);
    }
}

/// @title SettlementTest
/// @notice Unit tests for the Settlement split helpers, including the
///      defensive branches no live settle path can reach.
contract SettlementTest is AstragalTestBase {
    SettlementHarness internal harness;

    function setUp() public override {
        super.setUp();
        harness = new SettlementHarness(address(core), address(registry));
    }

    function testPenaltySplitNoPostersBurnsAll() public view {
        (address[] memory accounts, uint256[] memory amounts, uint256 burn) =
            harness.exposedPenaltySplit(address(0xabc), 100, 0, 40);
        assertEq(accounts.length, 1);
        assertEq(accounts[0], address(0xabc));
        assertEq(amounts[0], 100);
        assertEq(burn, 40);
    }

    function testPenaltySplitZeroPenaltyRefundsOnly() public view {
        (address[] memory accounts, uint256[] memory amounts, uint256 burn) =
            harness.exposedPenaltySplit(address(0xabc), 100, 0x1f, 0);
        assertEq(accounts.length, 1);
        assertEq(accounts[0], address(0xabc));
        assertEq(amounts[0], 100);
        assertEq(burn, 0);
    }

    function testForfeitSplitZeroAmount() public view {
        (address[] memory accounts, uint256[] memory amounts, uint256 burn) =
            harness.exposedForfeitSplit(0, address(0xabc));
        assertEq(accounts.length, 0);
        assertEq(amounts.length, 0);
        assertEq(burn, 0);
    }

    function testForfeitSplitPositive() public view {
        // SETTLER_BPS = 1000 → settler share 100 of 1000, burn 900.
        (address[] memory accounts, uint256[] memory amounts, uint256 burn) =
            harness.exposedForfeitSplit(1000, address(0xabc));
        assertEq(accounts.length, 1);
        assertEq(accounts[0], address(0xabc));
        assertEq(amounts[0], 100);
        assertEq(burn, 900);
    }

    /// @dev Seat 1 changes hands after epoch 0 froze. Returns (old, new) keepers.
    function _swapSeat1() internal returns (address oldKeeper, address newKeeper) {
        claimSeats(5);
        oldKeeper = registry.keeperOf(0, 1);
        vm.prank(address(core));
        registry.freeze(0);
        uint64 deadline = uint64(block.number) + 1000;
        bytes32 leaveDigest = registry.digestSeatLeave(1, oldKeeper, deadline);
        registry.leaveSeat(1, deadline, mockSign(oldKeeper, leaveDigest));
        rollTo(601);
        vm.prank(oldKeeper);
        registry.withdrawBond(1);
        newKeeper = _claimSeat1For("A1newKeeper");
    }

    function _claimSeat1For(string memory name) internal returns (address keeper) {
        keeper = makeAddr(name);
        registerKey(keeper);
        uint64 deadline = uint64(block.number) + 1000;
        bytes32 kem = keccak256("A1kem");
        bytes32 digest = registry.digestSeatClaim(1, keeper, kem, keeper, deadline);
        registry.claimSeat{value: KEEPER_BOND}(1, keeper, kem, keeper, deadline, mockSign(keeper, digest));
    }

    /// @notice A1: the penalty goes to the refundTo of the keeper that held the
    ///      seat in the round's epoch, not to whoever holds the seat now.
    function testPenaltySplitPaysEpochKeeperNotLiveSeatHolder() public {
        (address oldKeeper, address newKeeper) = _swapSeat1();
        (address[] memory accounts,,) = harness.exposedPenaltySplitAt(0, address(0xabc), 90, 0x01, 10);
        assertEq(accounts.length, 2);
        assertEq(accounts[0], address(0xabc));
        assertEq(accounts[1], oldKeeper);
        (address[] memory accounts2,,) = harness.exposedPenaltySplitAt(2, address(0xabc), 90, 0x01, 10);
        assertEq(accounts2[1], newKeeper);
    }
}
