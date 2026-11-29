// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {AstragalTestBase} from "../base/AstragalTestBase.sol";
import {AstragalRouter} from "../../src/AstragalRouter.sol";
import {AstragalSponsor} from "../../src/AstragalSponsor.sol";
import {Astragal} from "../../src/Astragal.sol";
import {IAstragal} from "../../src/interfaces/IAstragal.sol";
import {KeeperRegistry} from "../../src/KeeperRegistry.sol";

/// @notice Router consumer that tries to re-enter withdraw() from receive().
contract ReentrantRouterConsumer {
    AstragalRouter internal router;
    uint256 public reenterCount;

    constructor(address router_) {
        router = AstragalRouter(router_);
    }

    function requestVia(uint32 cbGas, bytes32 tag) external payable returns (uint256 id) {
        id = router.request{value: msg.value}(cbGas, tag);
    }

    function refundVia(uint256 id) external {
        router.refund(id);
    }

    function withdrawVia() external {
        router.withdraw();
    }

    receive() external payable {
        reenterCount++;
        if (reenterCount == 1) {
            // Try to drain the same claimable twice; the result is ignored.
            (bool ok,) = address(router).call(abi.encodeWithSignature("withdraw()"));
            ok;
        }
    }

    function onRandom(uint256, bytes32) external {}
}

/// @notice Sponsor recipient that tries to re-enter drip() from receive().
///      It is itself the sponsor's OPERATOR, so the reentrancy lock is the
///      only thing stopping the second drip (the cap allows two drips).
contract ReentrantSponsorDrain {
    AstragalSponsor internal sponsor;
    uint256 public reenterCount;

    constructor() {
        sponsor = new AstragalSponsor(address(this), 0.01 ether, 0.02 ether);
    }

    function dripMe() external {
        sponsor.drip(address(this));
    }

    function sponsor_() external view returns (AstragalSponsor) {
        return sponsor;
    }

    receive() external payable {
        reenterCount++;
        if (reenterCount == 1) {
            (bool ok,) = address(sponsor).call(abi.encodeWithSignature("drip(address)", address(this)));
            ok;
        }
    }
}

/// @notice Registry creditor that tries to re-enter withdraw() from receive().
contract ReentrantRegistryCreditor {
    KeeperRegistry internal registry_;
    uint256 public reenterCount;

    constructor(address registry__) {
        registry_ = KeeperRegistry(registry__);
    }

    function withdrawVia() external {
        registry_.withdraw();
    }

    receive() external payable {
        reenterCount++;
        if (reenterCount == 1) {
            (bool ok,) = address(registry_).call(abi.encodeWithSignature("withdraw()"));
            ok;
        }
    }
}

/// @title AttackLabTest
/// @notice Adversarial tests: every attack is a mined tx with an explicit gas
///      limit where gas matters. Reentrancy, keeper collusion, anchor aborts,
///      reveal-window races, gas flooring, uqor/wei confusion, bond accounting.
contract AttackLabTest is AstragalTestBase {
    address internal constant DEAD = 0x000000000000000000000000000000000000dEaD;

    address internal guest;
    address internal anchor;
    address internal anchor2;
    address internal anchor3;

    AstragalRouter internal router;
    AstragalSponsor internal sponsor;

    function setUp() public override {
        super.setUp();
        claimSeats(4);
        guest = makeAddr("guest1");
        anchor = makeAddr("anchor1");
        anchor2 = makeAddr("anchor2");
        anchor3 = makeAddr("anchor3");
        router = new AstragalRouter(address(core), address(views), 1000, 4);
        sponsor = new AstragalSponsor(address(this), 0.01 ether, 0.02 ether);
    }

    // ---- drivers ----

    /// @notice Commit 1 anchor + guest, ack, close acks (anchor Certified).
    function _setupCertifiedRound() internal returns (uint64 r, Dealing memory d) {
        r = openRound();
        commitGuest(r, guest, 1111);
        d = commitAnchor(r, anchor, 2222, keccak256("seed-1"));
        (, uint64 ce, uint64 ae,,) = timingOf(r);
        rollTo(ce);
        ackAll(r, 1);
        core.revealGuest(r, guest, 1111);
        rollTo(ae);
        core.closeAcks(r);
    }

    /// @notice Commit N anchors (no guest), ack them all, close acks.
    function _setupMultiAnchorRound(uint8 n) internal returns (uint64 r, Dealing[] memory ds) {
        r = openRound();
        ds = new Dealing[](n);
        address[3] memory anchors = [anchor, anchor2, anchor3];
        for (uint256 i; i < n; i++) {
            ds[i] = commitAnchor(r, anchors[i], 2222 + i, keccak256(abi.encodePacked("seed", i)));
        }
        (, uint64 ce, uint64 ae,,) = timingOf(r);
        rollTo(ce);
        ackAll(r, n);
        rollTo(ae);
        core.closeAcks(r);
    }

    // ---- reentrancy ----

    function testReentrantRouterWithdrawPaysOnce() public {
        ReentrantRouterConsumer attacker = new ReentrantRouterConsumer(address(router));
        vm.deal(address(attacker), 1 ether);
        uint256 id = attacker.requestVia{value: 0.01 ether}(50_000, bytes32("tag"));
        (, uint64 round,,,,,,) = router.requestOf(id);
        (,,, uint64 re,) = timingOf(round);
        rollTo(re);
        core.finalize(round);
        assertEq(uint8(views.status(round)), uint8(IAstragal.Status.Failed));
        attacker.refundVia(id);
        assertEq(router.claimable(address(attacker)), 0.01 ether);
        uint256 before = address(attacker).balance;
        attacker.withdrawVia();
        assertEq(address(attacker).balance - before, 0.01 ether);
        assertEq(router.claimable(address(attacker)), 0);
        assertEq(attacker.reenterCount(), 1);
        // A second withdraw has nothing to take.
        vm.expectRevert(AstragalRouter.NothingToWithdraw.selector);
        attacker.withdrawVia();
    }

    function testReentrantSponsorDripPaysOnce() public {
        ReentrantSponsorDrain attacker = new ReentrantSponsorDrain();
        payable(address(attacker.sponsor_())).transfer(1 ether);
        attacker.dripMe();
        assertEq(attacker.sponsor_().dripped(address(attacker)), 0.01 ether);
        assertEq(address(attacker).balance, 0.01 ether);
        assertEq(attacker.reenterCount(), 1);
    }

    function testReentrantRegistryWithdrawPaysOnce() public {
        ReentrantRegistryCreditor attacker = new ReentrantRegistryCreditor(address(registry));
        // Claim seat 5 (setUp claimed 1-4) with refundTo = the attacker contract.
        address keeper = makeAddr("rkeeper5");
        registerKey(keeper);
        uint64 deadline = uint64(block.number) + 1000;
        bytes32 digest = registry.digestSeatClaim(5, keeper, keccak256("kem5"), address(attacker), deadline);
        registry.claimSeat{value: KEEPER_BOND}(
            5, keeper, keccak256("kem5"), address(attacker), deadline, mockSign(keeper, digest)
        );
        bytes32 ldigest = registry.digestSeatLeave(5, keeper, deadline);
        registry.leaveSeat(5, deadline, mockSign(keeper, ldigest));
        rollTo(601);
        vm.prank(address(attacker));
        registry.withdrawBond(5);
        assertEq(registry.claimable(address(attacker)), 0.1 ether);
        uint256 before = address(attacker).balance;
        attacker.withdrawVia();
        assertEq(address(attacker).balance - before, 0.1 ether);
        assertEq(registry.claimable(address(attacker)), 0);
        assertEq(attacker.reenterCount(), 1);
    }

    // ---- keeper collusion ----

    function testColludingKeepersWithholdShares() public {
        (uint64 r, Dealing memory d) = _setupCertifiedRound();
        (,,, uint64 re, uint64 rc) = timingOf(r);
        // Only seat 1 posts a share; seats 2-4 (who acked) withhold.
        rollTo(re);
        bytes32[] memory sc = shareCommitsArray(d);
        core.postShare(r, anchor, 1, d.shares[0], sc);
        uint8[] memory seats = new uint8[](3);
        seats[0] = 1;
        seats[1] = 2;
        seats[2] = 3;
        vm.expectRevert(Astragal.NotPosted.selector);
        core.reconstruct(r, anchor, seats, d.secret, sc);
        rollTo(rc);
        uint256 deadBefore = DEAD.balance;
        core.settleAnchor(r, anchor);
        // Bond forfeited: 10% to the settler (this contract, core claimable).
        assertEq(views.claimable(address(this)), 0.002 ether);
        // 0.018 forfeit burn + 3 x 0.045 slash burns.
        assertEq(DEAD.balance - deadBefore, 0.153 ether);
        assertEq(views.claimable(anchor), 0);
        // The 3 withholders are slashed 0.05 each: 10% to the settler
        // (registry claimable), 90% burned. The poster keeps its bond.
        assertEq(registry.claimable(address(this)), 0.015 ether);
        (,,, uint96 bond1,,,) = registry.seatInfo(1);
        (,,, uint96 bond2,,,) = registry.seatInfo(2);
        (,,, uint96 bond3,,,) = registry.seatInfo(3);
        (,,, uint96 bond4,,,) = registry.seatInfo(4);
        assertEq(bond1, 0.1 ether);
        assertEq(bond2, 0.05 ether);
        assertEq(bond3, 0.05 ether);
        assertEq(bond4, 0.05 ether);
    }

    function testKeeperDoubleAckReverts() public {
        uint64 r = openRound();
        commitGuest(r, guest, 1111);
        commitAnchor(r, anchor, 2222, keccak256("seed-1"));
        (, uint64 ce,,,) = timingOf(r);
        rollTo(ce);
        ackAll(r, 1);
        // Seat 1 acks again.
        uint64 deadline = uint64(block.number) + 1000;
        bytes32 digest = views.digestAck(r, 1, keepers[1], 1, deadline);
        vm.expectRevert(Astragal.AlreadyAcked.selector);
        vm.prank(keepers[1]);
        core.ack(r, 1, 1, deadline, mockSign(keepers[1], digest));
    }

    function testAckMaskBeyondAnchorCountReverts() public {
        uint64 r = openRound();
        commitGuest(r, guest, 1111);
        (, uint64 ce,,,) = timingOf(r);
        rollTo(ce);
        // No anchors committed: any nonzero mask is bad.
        uint64 deadline = uint64(block.number) + 1000;
        bytes32 digest = views.digestAck(r, 1, keepers[1], 1, deadline);
        vm.expectRevert(Astragal.BadMask.selector);
        vm.prank(keepers[1]);
        core.ack(r, 1, 1, deadline, mockSign(keepers[1], digest));
    }

    // ---- anchor aborts + drained-seat griefing ----

    function testAnchorAbortForfeitAndSlash() public {
        (uint64 r,) = _setupCertifiedRound();
        (,,, uint64 re, uint64 rc) = timingOf(r);
        rollTo(re);
        // No shares posted at all: reconstruct is impossible, settle forfeits
        // the bond and slashes all 4 ackers.
        rollTo(rc);
        core.settleAnchor(r, anchor);
        assertEq(views.claimable(anchor), 0);
        assertEq(views.claimable(address(this)), 0.002 ether);
        assertEq(registry.claimable(address(this)), 0.02 ether); // 4 x 0.005
        for (uint8 seat = 1; seat <= 4; seat++) {
            (,,, uint96 bond,,,) = registry.seatInfo(seat);
            assertEq(bond, 0.05 ether);
        }
    }

    function testSlashDrainedSeatDoesNotBrickSettle() public {
        (uint64 r,) = _setupMultiAnchorRound(3);
        (,,,, uint64 rc) = timingOf(r);
        rollTo(rc);
        // Settle all three aborted anchors: each slashes the same 4 seats.
        // The first two drain the seats (0.1 -> 0.05 -> 0); the third settle's
        // slashes are no-ops and must NOT revert.
        address[3] memory anchors = [anchor, anchor2, anchor3];
        for (uint256 i; i < 3; i++) {
            core.settleAnchor(r, anchors[i]);
        }
        for (uint8 seat = 1; seat <= 4; seat++) {
            (,,, uint96 bond,,,) = registry.seatInfo(seat);
            assertEq(bond, 0);
        }
        assertEq(views.claimable(address(this)), 0.006 ether); // 3 x 0.002 forfeit share
        assertTrue(views.anchorSettled(r, anchor2));
    }

    // ---- reveal-window races ----

    function testRevealAnchorLastBlock() public {
        // Round A: reveal at revealEnd - 1 succeeds.
        (uint64 rA, Dealing memory dA) = _setupCertifiedRound();
        (,, uint64 aeA, uint64 reA,) = timingOf(rA);
        aeA;
        rollTo(reA - 1);
        core.revealAnchor(rA, anchor, dA.secret, dA.seed, shareCommitsArray(dA));
        // Round B: reveal at revealEnd reverts.
        uint64 rB = openRound();
        commitGuest(rB, guest, 1111);
        Dealing memory dB = commitAnchor(rB, anchor, 2222, keccak256("seed-1"));
        (, uint64 ceB, uint64 aeB, uint64 reB,) = timingOf(rB);
        rollTo(ceB);
        ackAll(rB, 1);
        rollTo(aeB);
        core.closeAcks(rB);
        rollTo(reB);
        vm.expectRevert(Astragal.WrongWindow.selector);
        core.revealAnchor(rB, anchor, dB.secret, dB.seed, shareCommitsArray(dB));
    }

    function testGuestRevealBoundaries() public {
        uint64 r = openRound();
        commitGuest(r, guest, 1111);
        (, uint64 ce, uint64 ae,,) = timingOf(r);
        // One block before the reveal window opens.
        rollTo(ce - 1);
        vm.expectRevert(Astragal.WrongWindow.selector);
        core.revealGuest(r, guest, 1111);
        // Last block of the reveal window succeeds.
        rollTo(ae - 1);
        core.revealGuest(r, guest, 1111);
        assertTrue(views.guestRevealed(r, guest));
    }

    // ---- gas flooring: attacks are mined txs with explicit gas limits ----

    function testSettleAnchorAtomicUnderLowGas() public {
        (uint64 r,) = _setupCertifiedRound();
        (,,,, uint64 rc) = timingOf(r);
        rollTo(rc);
        // 30k gas is far too little for a settle that slashes 4 seats: it
        // must revert atomically — no partial slash, no settled flag.
        (bool ok,) = address(core).call{gas: 30_000}(abi.encodeWithSignature("settleAnchor(uint64,address)", r, anchor));
        assertFalse(ok);
        assertFalse(views.anchorSettled(r, anchor));
        (,,, uint96 bond,,,) = registry.seatInfo(1);
        assertEq(bond, 0.1 ether);
        // With a normal gas budget the same call succeeds.
        core.settleAnchor(r, anchor);
        assertTrue(views.anchorSettled(r, anchor));
    }

    function testFinalizeGasBound() public {
        uint64 r = openRound();
        (,,, uint64 re,) = timingOf(r);
        rollTo(re);
        uint256 gasBefore = gasleft();
        core.finalize(r);
        uint256 used = gasBefore - gasleft();
        assertLt(used, 200_000);
    }

    // ---- uqor / wei confusion ----

    function testUqorConfusionClaimSeat() public {
        // 100_000_000 wei looks like "0.1" if you think 1 QOR = 1e9 uqor,
        // but the bond is 0.1 ether = 1e17 wei.
        address keeper = makeAddr("uqor-keeper");
        registerKey(keeper);
        uint64 deadline = uint64(block.number) + 1000;
        bytes32 digest = registry.digestSeatClaim(5, keeper, keccak256("kem5"), keeper, deadline);
        vm.expectRevert(KeeperRegistry.WrongBond.selector);
        registry.claimSeat{value: 100_000_000}(5, keeper, keccak256("kem5"), keeper, deadline, mockSign(keeper, digest));
        vm.expectRevert(KeeperRegistry.WrongBond.selector);
        registry.claimSeat{value: 100_000_000_000}(
            5, keeper, keccak256("kem5"), keeper, deadline, mockSign(keeper, digest)
        );
    }

    function testUqorConfusionRouterFee() public {
        // Fee is 50_000_000 wei; paying 50_000 (uqor-scale) is not enough.
        vm.expectRevert(AstragalRouter.InsufficientFee.selector);
        router.request{value: 50_000}(50_000, bytes32("tag"));
    }

    // ---- bond accounting ----

    function testRegistryAccountingAfterSlash() public {
        uint256 deadBefore = DEAD.balance;
        _slashViaCore(0, 1, 0.05 ether, address(this));
        // 0.4 held - 0.045 burned = 0.355 (the 0.005 settler share stays).
        assertEq(address(registry).balance, 0.355 ether);
        uint256 bonds;
        for (uint8 seat = 1; seat <= 4; seat++) {
            (,,, uint96 bond,,,) = registry.seatInfo(seat);
            bonds += bond;
        }
        assertEq(bonds, 0.35 ether);
        assertEq(address(registry).balance, bonds + registry.claimable(address(this)));
        assertEq(registry.claimable(address(this)), 0.005 ether);
        assertEq(DEAD.balance - deadBefore, 0.045 ether);
    }

    function _slashViaCore(uint64 epoch, uint8 seat, uint256 amount, address settler) internal {
        vm.prank(address(core));
        registry.slash(epoch, seat, amount, settler);
    }
}
