// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {AstragalTestBase} from "./base/AstragalTestBase.sol";
import {KeeperRegistry} from "../src/KeeperRegistry.sol";
import {PqBase} from "../src/PqBase.sol";

/// @title KeeperRegistryTest
/// @notice Seat lifecycle, epochs, freeze snapshots, slashing, pull payouts.
contract KeeperRegistryTest is AstragalTestBase {
    address internal constant DEAD = 0x000000000000000000000000000000000000dEaD;

    // ---- helpers ----

    function _kem(uint8 seat) internal pure returns (bytes32) {
        return keccak256(abi.encodePacked("kem", seat));
    }

    /// @notice Claim `seat` for a fresh keeper (refundTo = keeper).
    function _claimSeat(uint8 seat) internal returns (address keeper) {
        keeper = makeAddr(string(abi.encodePacked("rkeeper", uint8(48 + seat))));
        registerKey(keeper);
        uint64 deadline = uint64(block.number) + 1000;
        bytes32 digest = registry.digestSeatClaim(seat, keeper, _kem(seat), keeper, deadline);
        registry.claimSeat{value: KEEPER_BOND}(seat, keeper, _kem(seat), keeper, deadline, mockSign(keeper, digest));
    }

    function _freezeAsCore(uint64 epoch) internal returns (uint8 count) {
        vm.prank(address(core));
        count = registry.freeze(epoch);
    }

    function _slashAsCore(uint64 epoch, uint8 seat, uint256 amount, address settler) internal {
        vm.prank(address(core));
        registry.slash(epoch, seat, amount, settler);
    }

    // ---- immutables + epoch math ----

    function testImmutables() public view {
        assertEq(registry.N(), 5);
        assertEq(registry.T(), 3);
        assertEq(registry.A(), 4);
        assertEq(registry.ASTRAGAL(), address(core));
        assertEq(registry.GENESIS(), 1);
        assertEq(registry.EPOCH_BLOCKS(), 300);
        assertEq(registry.KEEPER_BOND(), 0.1 ether);
        assertEq(registry.SETTLER_BPS(), 1000);
    }

    function testEpochMath() public {
        assertEq(registry.epochOf(1), 0);
        assertEq(registry.epochOf(300), 0);
        assertEq(registry.epochOf(301), 1);
        assertEq(registry.epochOf(601), 2);
        assertEq(registry.epochEnd(0), 301);
        assertEq(registry.epochEnd(1), 601);
        vm.expectRevert(KeeperRegistry.EpochBeforeGenesis.selector);
        registry.epochOf(0);
    }

    // ---- claim ----

    function testClaimSeatHappy() public {
        address keeper = _claimSeat(1);
        (address k, bytes32 h, address rt, uint96 bond, uint64 from, uint64 leave, address funder) =
            registry.seatInfo(1);
        assertEq(k, keeper);
        assertEq(h, _kem(1));
        assertEq(rt, keeper);
        assertEq(bond, 0.1 ether);
        assertEq(from, 0);
        assertEq(leave, 0);
        assertEq(funder, address(this), "funder is the claim submitter");
        assertEq(registry.claimNonce(1), 1);
        (address k0, bytes32 h0) = registry.keeperAt(0, 1);
        assertEq(k0, keeper);
        assertEq(h0, _kem(1));
        assertEq(registry.keeperOf(0, 1), keeper);
        assertEq(registry.seatRefundTo(1), keeper);
        assertEq(registry.occupiedCount(0), 1);
        assertEq(registry.occupiedCount(1), 1);
    }

    /// @notice The bond payer is recorded, even when it is not the keeper:
    ///      this is the on-chain "who paid for it" (Spec 2.16) — a TEAM
    ///      address paying a bond directly would otherwise escape the
    ///      funding trace, which only sees transfers TO the keeper.
    function testSeatFunderIsTheBondPayer() public {
        address funder = makeAddr("thirdPartyFunder");
        address keeper = makeAddr("rkeeper9");
        registerKey(keeper);
        vm.deal(funder, 1 ether);
        uint64 deadline = uint64(block.number) + 1000;
        bytes32 digest = registry.digestSeatClaim(1, keeper, _kem(1), keeper, deadline);
        bytes memory sig = mockSign(keeper, digest);
        vm.expectEmit(true, true, false, true, address(registry));
        emit KeeperRegistry.SeatClaimed(1, keeper, _kem(1), 0, funder);
        vm.prank(funder);
        registry.claimSeat{value: KEEPER_BOND}(1, keeper, _kem(1), keeper, deadline, sig);
        (,,,,,, address recorded) = registry.seatInfo(1);
        assertEq(recorded, funder, "funder is the bond payer, not the keeper");
        assertEq(registry.seatRefundTo(1), keeper);
    }

    function testClaimSeatValidations() public {
        address keeper = makeAddr("vkeeper");
        registerKey(keeper);
        uint64 deadline = uint64(block.number) + 1000;
        bytes32 digest = registry.digestSeatClaim(1, keeper, _kem(1), keeper, deadline);
        bytes memory sig = mockSign(keeper, digest);
        // Bad seat numbers.
        vm.expectRevert(KeeperRegistry.BadSeat.selector);
        registry.claimSeat{value: KEEPER_BOND}(0, keeper, _kem(1), keeper, deadline, sig);
        vm.expectRevert(KeeperRegistry.BadSeat.selector);
        registry.claimSeat{value: KEEPER_BOND}(6, keeper, _kem(1), keeper, deadline, sig);
        // Zero kem hash / zero refundTo / zero keeper.
        vm.expectRevert(KeeperRegistry.BadKemKeyHash.selector);
        registry.claimSeat{value: KEEPER_BOND}(1, keeper, bytes32(0), keeper, deadline, sig);
        vm.expectRevert(KeeperRegistry.BadRefundTo.selector);
        registry.claimSeat{value: KEEPER_BOND}(1, keeper, _kem(1), address(0), deadline, sig);
        vm.expectRevert(KeeperRegistry.BadSeat.selector);
        registry.claimSeat{value: KEEPER_BOND}(1, address(0), _kem(1), keeper, deadline, sig);
        // Wrong bond (too little / too much).
        vm.expectRevert(KeeperRegistry.WrongBond.selector);
        registry.claimSeat{value: 0.05 ether}(1, keeper, _kem(1), keeper, deadline, sig);
        vm.expectRevert(KeeperRegistry.WrongBond.selector);
        registry.claimSeat{value: 0.2 ether}(1, keeper, _kem(1), keeper, deadline, sig);
        // Expired deadline.
        vm.expectRevert(KeeperRegistry.Expired.selector);
        registry.claimSeat{value: KEEPER_BOND}(1, keeper, _kem(1), keeper, uint64(block.number) - 1, sig);
        // Bad signature: signed by a different keeper's key.
        address other = makeAddr("vkeeper2");
        registerKey(other);
        vm.expectRevert(PqBase.BadSignature.selector);
        registry.claimSeat{value: KEEPER_BOND}(1, keeper, _kem(1), keeper, deadline, mockSign(other, digest));
        // Happy claim, then occupied.
        registry.claimSeat{value: KEEPER_BOND}(1, keeper, _kem(1), keeper, deadline, sig);
        vm.expectRevert(KeeperRegistry.SeatOccupied.selector);
        registry.claimSeat{value: KEEPER_BOND}(1, keeper, _kem(1), keeper, deadline, sig);
    }

    function testClaimAfterFreezeActiveNextEpoch() public {
        assertEq(_freezeAsCore(0), 0);
        address keeper = _claimSeat(1);
        (,,,, uint64 from,,) = registry.seatInfo(1);
        assertEq(from, 1);
        (address k0,) = registry.keeperAt(0, 1);
        assertEq(k0, address(0));
        assertEq(registry.keeperOf(1, 1), keeper);
        assertEq(registry.occupiedCount(0), 0);
        assertEq(registry.occupiedCount(1), 1);
    }

    // ---- leave + withdrawBond ----

    function testLeaveSeatLifecycle() public {
        address keeper = _claimSeat(1);
        uint64 deadline = uint64(block.number) + 1000;
        bytes32 digest = registry.digestSeatLeave(1, keeper, deadline);
        registry.leaveSeat(1, deadline, mockSign(keeper, digest));
        (,,,,, uint64 leave,) = registry.seatInfo(1);
        assertEq(leave, 1);
        // Still active in epoch 0, inactive from epoch 1.
        assertEq(registry.keeperOf(0, 1), keeper);
        assertEq(registry.keeperOf(1, 1), address(0));
        assertEq(registry.occupiedCount(0), 1);
        assertEq(registry.occupiedCount(1), 0);
    }

    function testLeaveSeatValidations() public {
        // Empty seat.
        vm.expectRevert(KeeperRegistry.SeatEmpty.selector);
        registry.leaveSeat(1, uint64(block.number) + 1000, new bytes(0));
        address keeper = _claimSeat(1);
        // Bad seat number.
        vm.expectRevert(KeeperRegistry.BadSeat.selector);
        registry.leaveSeat(0, uint64(block.number) + 1000, new bytes(0));
        // Expired.
        vm.expectRevert(KeeperRegistry.Expired.selector);
        registry.leaveSeat(1, uint64(block.number) - 1, new bytes(0));
        // Bad signature: signed by someone else.
        address other = makeAddr("lkeeper2");
        registerKey(other);
        uint64 deadline = uint64(block.number) + 1000;
        bytes32 digest = registry.digestSeatLeave(1, keeper, deadline);
        vm.expectRevert(PqBase.BadSignature.selector);
        registry.leaveSeat(1, deadline, mockSign(other, digest));
        // Happy leave, then AlreadyLeaving.
        registry.leaveSeat(1, deadline, mockSign(keeper, digest));
        vm.expectRevert(KeeperRegistry.AlreadyLeaving.selector);
        registry.leaveSeat(1, deadline, mockSign(keeper, digest));
    }

    function testWithdrawBondLifecycle() public {
        address keeper = _claimSeat(1);
        uint64 deadline = uint64(block.number) + 1000;
        bytes32 digest = registry.digestSeatLeave(1, keeper, deadline);
        registry.leaveSeat(1, deadline, mockSign(keeper, digest));
        // TooEarly: leaveEpoch is 1, withdraw needs epoch >= 2 (block >= 601).
        vm.expectRevert(KeeperRegistry.TooEarly.selector);
        vm.prank(keeper);
        registry.withdrawBond(1);
        rollTo(600);
        vm.expectRevert(KeeperRegistry.TooEarly.selector);
        vm.prank(keeper);
        registry.withdrawBond(1);
        rollTo(601);
        vm.prank(keeper);
        registry.withdrawBond(1);
        assertEq(registry.claimable(keeper), 0.1 ether);
        // Seat cleared and re-claimable; the old (nonce-0) signature no longer works.
        (address k,,,,,,) = registry.seatInfo(1);
        assertEq(k, address(0));
        uint64 deadline2 = uint64(block.number) + 1000;
        bytes32 digest2 = registry.digestSeatClaim(1, keeper, _kem(1), keeper, deadline2);
        vm.expectRevert(PqBase.BadSignature.selector);
        registry.claimSeat{value: KEEPER_BOND}(1, keeper, _kem(1), keeper, deadline2, mockSign(keeper, digest));
        registry.claimSeat{value: KEEPER_BOND}(1, keeper, _kem(1), keeper, deadline2, mockSign(keeper, digest2));
        assertEq(registry.claimNonce(1), 2);
    }

    function testWithdrawBondOnlyKeeperOrRefundTo() public {
        address refundTo = makeAddr("refund2");
        // Seat 1: claim with a distinct refundTo, leave, try third-party withdraw.
        address k1 = makeAddr("wkeeper1");
        registerKey(k1);
        uint64 deadline = uint64(block.number) + 1000;
        bytes32 digest = registry.digestSeatClaim(1, k1, _kem(1), refundTo, deadline);
        registry.claimSeat{value: KEEPER_BOND}(1, k1, _kem(1), refundTo, deadline, mockSign(k1, digest));
        bytes32 ldigest = registry.digestSeatLeave(1, k1, deadline);
        registry.leaveSeat(1, deadline, mockSign(k1, ldigest));
        rollTo(601);
        vm.expectRevert(KeeperRegistry.NotAstragal.selector);
        vm.prank(makeAddr("stranger"));
        registry.withdrawBond(1);
        // refundTo (not the keeper) may withdraw.
        vm.prank(refundTo);
        registry.withdrawBond(1);
        assertEq(registry.claimable(refundTo), 0.1 ether);
    }

    function testWithdrawBondNotLeaving() public {
        address keeper = _claimSeat(1);
        vm.expectRevert(KeeperRegistry.NotLeaving.selector);
        vm.prank(keeper);
        registry.withdrawBond(1);
    }

    function testWithdrawPull() public {
        address keeper = _claimSeat(1);
        uint64 deadline = uint64(block.number) + 1000;
        bytes32 ldigest = registry.digestSeatLeave(1, keeper, deadline);
        registry.leaveSeat(1, deadline, mockSign(keeper, ldigest));
        rollTo(601);
        vm.prank(keeper);
        registry.withdrawBond(1);
        uint256 before = keeper.balance;
        vm.prank(keeper);
        registry.withdraw();
        assertEq(keeper.balance - before, 0.1 ether);
        assertEq(registry.claimable(keeper), 0);
        vm.expectRevert(KeeperRegistry.NothingToWithdraw.selector);
        vm.prank(keeper);
        registry.withdraw();
    }

    // ---- freeze ----

    function testFreezeOnlyCore() public {
        vm.expectRevert(KeeperRegistry.NotAstragal.selector);
        registry.freeze(0);
        vm.expectRevert(KeeperRegistry.NotAstragal.selector);
        vm.prank(makeAddr("stranger"));
        registry.freeze(0);
    }

    function testFreezeIdempotentAndSnapshot() public {
        address k1 = _claimSeat(1);
        address k2 = _claimSeat(2);
        assertEq(_freezeAsCore(0), 2);
        assertEq(_freezeAsCore(0), 2); // idempotent
        // Claim after freeze: not in the frozen snapshot, live from epoch 1.
        address k3 = _claimSeat(3);
        (address fk3,) = registry.keeperAt(0, 3);
        assertEq(fk3, address(0));
        assertEq(registry.keeperOf(1, 3), k3);
        // Leave after freeze: the frozen snapshot still shows the keeper.
        uint64 deadline = uint64(block.number) + 1000;
        bytes32 ldigest = registry.digestSeatLeave(1, k1, deadline);
        registry.leaveSeat(1, deadline, mockSign(k1, ldigest));
        assertEq(registry.keeperOf(0, 1), k1);
        assertEq(registry.keeperOf(1, 1), address(0));
        k2;
    }

    // ---- slash ----

    function testSlashHappy() public {
        address keeper = _claimSeat(1);
        address settler = makeAddr("settler");
        uint256 deadBefore = DEAD.balance;
        _slashAsCore(0, 1, 0.05 ether, settler);
        (,,, uint96 bond,,,) = registry.seatInfo(1);
        assertEq(bond, 0.05 ether);
        assertEq(registry.claimable(settler), 0.005 ether); // 10% settler share
        assertEq(DEAD.balance - deadBefore, 0.045 ether); // 90% burned
        keeper;
    }

    function testSlashCapsAtBondAndNoops() public {
        address settler = makeAddr("settler2");
        // Empty seat: no-op, no revert.
        _slashAsCore(0, 1, 0.05 ether, settler);
        assertEq(registry.claimable(settler), 0);
        address keeper = _claimSeat(1);
        // Slash more than the bond: capped at the bond.
        uint256 deadBefore = DEAD.balance;
        _slashAsCore(0, 1, 1 ether, settler);
        (,,, uint96 bond,,,) = registry.seatInfo(1);
        assertEq(bond, 0);
        assertEq(registry.claimable(settler), 0.01 ether);
        assertEq(DEAD.balance - deadBefore, 0.09 ether);
        // Drained seat: no-op, no revert.
        _slashAsCore(0, 1, 0.05 ether, settler);
        assertEq(registry.claimable(settler), 0.01 ether);
        keeper;
    }

    function testSlashValidations() public {
        _claimSeat(1);
        address settler = makeAddr("settler3");
        vm.expectRevert(KeeperRegistry.NotAstragal.selector);
        registry.slash(0, 1, 0.01 ether, settler);
        vm.expectRevert(KeeperRegistry.NotAstragal.selector);
        vm.prank(makeAddr("stranger"));
        registry.slash(0, 1, 0.01 ether, settler);
        vm.expectRevert(KeeperRegistry.BadSeat.selector);
        _slashAsCore(0, 0, 0.01 ether, settler);
        vm.expectRevert(KeeperRegistry.BadSeat.selector);
        _slashAsCore(0, 6, 0.01 ether, settler);
    }

    // ---- epoch-bound slash and refundTo (A1, A2) ----

    /// @notice Seat 1 changes hands after epoch 0 froze: returns (old, new).
    function _replaceSeat1AfterFreeze() internal returns (address oldKeeper, address newKeeper) {
        oldKeeper = _claimSeat(1);
        _freezeAsCore(0);
        uint64 deadline = uint64(block.number) + 1000;
        bytes32 leaveDigest = registry.digestSeatLeave(1, oldKeeper, deadline);
        registry.leaveSeat(1, deadline, mockSign(oldKeeper, leaveDigest));
        rollTo(601);
        vm.prank(oldKeeper);
        registry.withdrawBond(1);
        newKeeper = makeAddr("replacementKeeper");
        registerKey(newKeeper);
        uint64 deadline2 = uint64(block.number) + 1000;
        bytes32 d2 = registry.digestSeatClaim(1, newKeeper, _kem(1), newKeeper, deadline2);
        registry.claimSeat{value: KEEPER_BOND}(1, newKeeper, _kem(1), newKeeper, deadline2, mockSign(newKeeper, d2));
    }

    function testSlashSkipsKeeperThatWasNotInTheEpoch() public {
        (address oldKeeper, address newKeeper) = _replaceSeat1AfterFreeze();
        assertEq(registry.keeperOf(0, 1), oldKeeper);
        assertEq(registry.keeperOf(2, 1), newKeeper);
        address settler = makeAddr("settlerA2");
        uint256 deadBefore = DEAD.balance;
        // A slash for epoch 0 must not touch the keeper that took the seat later.
        _slashAsCore(0, 1, 0.05 ether, settler);
        (,,, uint96 bond,,,) = registry.seatInfo(1);
        assertEq(bond, KEEPER_BOND);
        assertEq(registry.claimable(settler), 0);
        assertEq(DEAD.balance, deadBefore);
        // A slash for the epoch the new keeper holds still works.
        _slashAsCore(2, 1, 0.05 ether, settler);
        (,,, uint96 bond2,,,) = registry.seatInfo(1);
        assertEq(bond2, KEEPER_BOND - 0.05 ether);
        assertEq(registry.claimable(settler), 0.005 ether);
    }

    function testRefundToAtIsBoundToTheEpochKeeper() public {
        (address oldKeeper, address newKeeper) = _replaceSeat1AfterFreeze();
        assertEq(registry.refundToAt(0, 1), oldKeeper);
        assertEq(registry.refundToAt(2, 1), newKeeper);
        assertEq(registry.seatRefundTo(1), newKeeper);
        // An empty seat has no refundTo.
        assertEq(registry.refundToAt(0, 2), address(0));
        vm.expectRevert(KeeperRegistry.BadSeat.selector);
        registry.refundToAt(0, 0);
        vm.expectRevert(KeeperRegistry.BadSeat.selector);
        registry.refundToAt(0, 6);
    }

    // ---- views ----

    function testOccupiedCountAndViews() public {
        claimSeats(3);
        assertEq(registry.occupiedCount(0), 3);
        assertEq(registry.occupiedCount(5), 3);
        assertEq(registry.keeperOf(0, 2), keepers[2]);
        (address k,) = registry.keeperAt(0, 4);
        assertEq(k, address(0));
        assertEq(registry.seatRefundTo(2), keepers[2]);
        vm.expectRevert(KeeperRegistry.BadSeat.selector);
        registry.keeperAt(0, 0);
        vm.expectRevert(KeeperRegistry.BadSeat.selector);
        registry.seatInfo(6);
        vm.expectRevert(KeeperRegistry.BadSeat.selector);
        registry.seatRefundTo(0);
    }
}
