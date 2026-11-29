// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {AstragalTestBase} from "./base/AstragalTestBase.sol";
import {Astragal} from "../src/Astragal.sol";
import {IAstragal} from "../src/interfaces/IAstragal.sol";
import {AstragalRouter} from "../src/AstragalRouter.sol";
import {AstragalRaffle} from "../src/AstragalRaffle.sol";
import {AstragalSponsor} from "../src/AstragalSponsor.sol";
import {AstragalSettlement} from "../src/AstragalSettlement.sol";
import {KeeperRegistry} from "../src/KeeperRegistry.sol";
import {AstragalDice} from "../src/consumers/AstragalDice.sol";
import {AstragalConsumerBase} from "../src/consumers/AstragalConsumerBase.sol";
import {ExampleCoinFlip} from "../src/consumers/ExampleCoinFlip.sol";
import {Shamir} from "../src/libs/Shamir.sol";
import {PqBase} from "../src/PqBase.sol";

/// @notice Stand-in whose every call reverts: drives PqLib.checkKey to
///      KeyCheck.Unavailable (the mock precompile never fails).
contract RevertingKeys {
    fallback() external payable {
        revert("no-keys");
    }
}

interface IWithdraw {
    function withdraw() external;
}

/// @notice Claimable-balance holder for the withdraw branches.
///      reentrant=true: receive() re-enters withdraw() (trips the
///      nonReentrant guard — the inner call reverts Reentrant, so the
///      outer call sees ok=false and reverts TransferFailed).
///      reentrant=false: receive() reverts outright (trips the `!ok`
///      TransferFailed branch).
contract Claimer {
    address public target;
    bool public reentrant;

    constructor(address _target, bool _reentrant) {
        target = _target;
        reentrant = _reentrant;
    }

    receive() external payable {
        if (reentrant) {
            IWithdraw(target).withdraw();
        } else {
            revert("no-eth");
        }
    }

    function withdrawVia() external {
        IWithdraw(target).withdraw();
    }

    function fundRaffle(address rfl, uint256 id) external payable {
        AstragalRaffle(rfl).fund{value: msg.value}(id);
    }

    function fulfilVia(address rtr, uint256 id) external {
        AstragalRouter(rtr).fulfil(id);
    }
}

/// @notice Consumer whose onRandom re-enters fulfil: trips the router's
///      nonReentrant guard (inner fulfil reverts Reentrant, swallowed by
///      the low-level callback, so the outer fulfil succeeds with ok=false).
contract ReentrantConsumer {
    address public router;

    constructor(address _router) {
        router = _router;
    }

    function requestVia(uint32 callbackGas, bytes32 tag) external payable returns (uint256 id) {
        id = AstragalRouter(router).request{value: msg.value}(callbackGas, tag);
    }

    function onRandom(uint256 id, bytes32) external {
        AstragalRouter(router).fulfil(id);
    }
}

/// @notice Exposes the Settlement split helper (same pattern as
///      Settlement.t.sol's harness) for the posted-seat-no-refundTo loop.
contract BranchSettlementHarness is AstragalSettlement {
    constructor(address core_, address registry_) AstragalSettlement(core_, registry_, 3, 5, 1000, 1000) {}

    function exposedPenaltySplit(address refundTo, uint256 refunded, uint8 postedMask, uint256 penalty)
        external
        view
        returns (address[] memory accounts, uint256[] memory amounts, uint256 burnAmount)
    {
        SettleInput memory inp;
        inp.refundTo = refundTo;
        inp.postedMask = postedMask;
        return _penaltySplit(inp, refunded, penalty);
    }
}

/// @title CoverageBranchesTest
/// @notice Closes the branch gaps the 2026-11-29 coverage run found that
///      are reachable (see docs/COVERAGE.md for the before/after table and
///      the branches classified unreachable: Astragal 721/737, Settlement
///      148-else, Registry 285/349, Shamir 90, plus the assembly
///      return-value lines lcov never attributes).
contract CoverageBranchesTest is AstragalTestBase {
    uint32 internal constant CALLBACK_GAS = 50_000;
    uint256 internal constant FEE_RATE = 1000;

    AstragalRouter internal router;
    AstragalRaffle internal raffle;
    AstragalDice internal dice;
    ExampleCoinFlip internal coinflip;
    BranchSettlementHarness internal settleHarness;

    address internal guest;
    address internal anchor;
    address internal operator;

    /// @notice Accept pull payouts / router callbacks (this contract is a consumer).
    function onRandom(uint256, bytes32) external {}

    function setUp() public override {
        super.setUp();
        guest = makeAddr("guest1");
        anchor = makeAddr("anchor1");
        operator = makeAddr("operator");
        router = new AstragalRouter(address(core), address(views), FEE_RATE, 4);
        raffle = new AstragalRaffle(address(verifyMock), address(keysMock), address(views));
        dice = new AstragalDice(address(verifyMock), address(keysMock), address(views));
        coinflip = new ExampleCoinFlip(address(views), 4);
        settleHarness = new BranchSettlementHarness(address(core), address(registry));
    }

    /// @notice Drive a round to Finalized with 1 guest + 1 anchor (reveal path).
    function _runFullRound(uint64 r) internal returns (Dealing memory d) {
        commitGuest(r, guest, 1111);
        d = commitAnchor(r, anchor, 2222, keccak256("seed-1"));
        (, uint64 ce, uint64 ae, uint64 re,) = timingOf(r);
        rollTo(ce);
        ackAll(r, 1);
        core.revealGuest(r, guest, 1111);
        rollTo(ae);
        core.closeAcks(r);
        core.revealAnchor(r, anchor, d.secret, d.seed, shareCommitsArray(d));
        rollTo(re);
        core.finalize(r);
        assertEq(uint8(views.status(r)), uint8(IAstragal.Status.Finalized));
        assertTrue(views.isStrong(r));
    }

    /// @notice Drive a round to Failed with no contributors.
    function _runFailedRound(uint64 r) internal {
        (,,, uint64 re,) = timingOf(r);
        rollTo(re);
        core.finalize(r);
        assertEq(uint8(views.status(r)), uint8(IAstragal.Status.Failed));
    }

    function _entrySig(uint256 raffleId, address entrant, uint64 deadline) internal view returns (bytes memory sig) {
        bytes32 digest = raffle.digestEntry(raffleId, entrant, deadline);
        sig = mockSign(entrant, digest);
    }

    // ---- constructor guards ----

    function testRaffleConstructorZeroViews() public {
        vm.expectRevert(AstragalRaffle.UnknownRaffle.selector);
        new AstragalRaffle(address(verifyMock), address(keysMock), address(0));
    }

    function testRouterConstructorGuards() public {
        vm.expectRevert(AstragalRouter.NotReady.selector);
        new AstragalRouter(address(0), address(views), FEE_RATE, 4);
        vm.expectRevert(AstragalRouter.BadCallbackGas.selector);
        new AstragalRouter(address(core), address(views), FEE_RATE, 0);
    }

    function testDiceConstructorZeroViews() public {
        vm.expectRevert(AstragalDice.NotReady.selector);
        new AstragalDice(address(verifyMock), address(keysMock), address(0));
    }

    function testConsumerBaseConstructorZeroViews() public {
        vm.expectRevert(AstragalConsumerBase.NotReady.selector);
        new ExampleCoinFlip(address(0), 4);
    }

    function testSponsorConstructorZeroDrip() public {
        vm.expectRevert(AstragalSponsor.DripCapExceeded.selector);
        new AstragalSponsor(operator, 0, 0.02 ether);
    }

    function testPqBaseConstructorEqualPrecompiles() public {
        vm.expectRevert(PqBase.BadPrecompile.selector);
        new AstragalDice(address(verifyMock), address(verifyMock), address(views));
    }

    function testRegistryConstructorGuards() public {
        vm.expectRevert(KeeperRegistry.NotAstragal.selector);
        new KeeperRegistry(address(verifyMock), address(keysMock), address(0), N, T, A, 1, 300, KEEPER_BOND, 1000);
        vm.expectRevert(KeeperRegistry.BadSeat.selector);
        new KeeperRegistry(address(verifyMock), address(keysMock), address(core), 0, T, A, 1, 300, KEEPER_BOND, 1000);
        vm.expectRevert(KeeperRegistry.EpochBeforeGenesis.selector);
        new KeeperRegistry(address(verifyMock), address(keysMock), address(core), N, T, A, 0, 300, KEEPER_BOND, 1000);
        vm.expectRevert(KeeperRegistry.WrongBond.selector);
        new KeeperRegistry(address(verifyMock), address(keysMock), address(core), N, T, A, 1, 300, 0, 1000);
    }

    // ---- PqBase._requireSig error branches (via raffle enterSigned) ----

    function testRequireSigUnsupportedAlgo() public {
        claimSeats(4);
        openRound();
        uint256 raffleId = raffle.createRaffle();
        address e = makeAddr("entrant-bad-algo");
        keysMock.registerKey(e, 2, mockPk(e), true);
        uint64 deadline = uint64(block.number) + 1000;
        bytes memory sig = _entrySig(raffleId, e, deadline);
        vm.expectRevert(PqBase.UnsupportedAlgo.selector);
        raffle.enterSigned(raffleId, e, deadline, sig);
    }

    function testRequireSigBadKeyLength() public {
        claimSeats(4);
        openRound();
        uint256 raffleId = raffle.createRaffle();
        address e = makeAddr("entrant-short-key");
        keysMock.registerKey(e, 1, new bytes(10), true);
        uint64 deadline = uint64(block.number) + 1000;
        bytes memory sig = _entrySig(raffleId, e, deadline);
        vm.expectRevert(PqBase.BadKeyLength.selector);
        raffle.enterSigned(raffleId, e, deadline, sig);
    }

    function testRequireSigNotProven() public {
        claimSeats(4);
        openRound();
        uint256 raffleId = raffle.createRaffle();
        address e = makeAddr("entrant-unproven");
        keysMock.registerKey(e, 1, mockPk(e), false);
        uint64 deadline = uint64(block.number) + 1000;
        bytes memory sig = _entrySig(raffleId, e, deadline);
        vm.expectRevert(PqBase.PossessionNotProven.selector);
        raffle.enterSigned(raffleId, e, deadline, sig);
    }

    function testRequireSigKeyUnavailable() public {
        claimSeats(4);
        openRound();
        RevertingKeys reverting = new RevertingKeys();
        AstragalRaffle raffle2 = new AstragalRaffle(address(verifyMock), address(reverting), address(views));
        uint256 raffleId = raffle2.createRaffle();
        address e = makeAddr("entrant-no-keys");
        uint64 deadline = uint64(block.number) + 1000;
        vm.expectRevert(PqBase.KeyUnavailable.selector);
        raffle2.enterSigned(raffleId, e, deadline, new bytes(4627));
    }

    // ---- raffle state branches ----

    function testRaffleFundWrongState() public {
        vm.expectRevert(AstragalRaffle.WrongState.selector);
        raffle.fund{value: 1 ether}(999);
    }

    function testRaffleEnterWrongState() public {
        vm.expectRevert(AstragalRaffle.WrongState.selector);
        raffle.enterSigned(999, makeAddr("nobody"), uint64(block.number) + 1000, new bytes(4627));
    }

    function testRaffleEnterAfterCommitEnd() public {
        claimSeats(4);
        uint64 r = openRound();
        uint256 raffleId = raffle.createRaffle();
        address e = makeAddr("entrant-late");
        registerKey(e);
        (, uint64 ce,,,) = timingOf(r);
        rollTo(ce);
        (uint64 deadline, bytes memory sig) =
            (uint64(block.number) + 1000, _entrySig(raffleId, e, uint64(block.number) + 1000));
        vm.expectRevert(AstragalRaffle.Expired.selector);
        raffle.enterSigned(raffleId, e, deadline, sig);
    }

    function testRaffleEnterExpiredDeadline() public {
        claimSeats(4);
        openRound();
        uint256 raffleId = raffle.createRaffle();
        address e = makeAddr("entrant-expired");
        registerKey(e);
        uint64 deadline = uint64(block.number) - 1;
        bytes memory sig = _entrySig(raffleId, e, deadline);
        vm.expectRevert(AstragalRaffle.Expired.selector);
        raffle.enterSigned(raffleId, e, deadline, sig);
    }

    function testRaffleWithdrawZero() public {
        vm.expectRevert(AstragalRaffle.NothingToWithdraw.selector);
        raffle.withdraw();
    }

    function testRaffleWithdrawRejectingFunder() public {
        claimSeats(4);
        uint64 r = openRound();
        uint256 raffleId = raffle.createRaffle();
        Claimer rejecting = new Claimer(address(raffle), false);
        vm.deal(address(rejecting), 2 ether);
        rejecting.fundRaffle{value: 1 ether}(address(raffle), raffleId);
        _runFailedRound(r);
        raffle.refund(raffleId);
        assertEq(raffle.claimable(address(rejecting)), 1 ether);
        vm.expectRevert(AstragalRaffle.TransferFailed.selector);
        rejecting.withdrawVia();
    }

    // ---- router branches ----

    function testRouterFulfilZeroExcess() public {
        claimSeats(4);
        uint256 id = router.request{value: 50_000_000}(CALLBACK_GAS, bytes32("tag"));
        (, uint64 round,,,,,,) = router.requestOf(id);
        _runFullRound(round);
        router.fulfil(id);
        (AstragalRouter.ReqStatus st, bytes32 result, bool ok) = router.resultOf(id);
        assertEq(uint8(st), uint8(AstragalRouter.ReqStatus.Fulfilled));
        assertEq(result, views.derive(round, address(this), bytes32("tag")));
        assertTrue(ok);
        // Fee only: escrow == quote, so no excess is credited.
        assertEq(router.claimable(address(this)), 50_000_000);
    }

    function testRouterWithdrawRejectingFulfiller() public {
        claimSeats(4);
        uint256 id = router.request{value: 0.01 ether}(CALLBACK_GAS, bytes32("tag"));
        (, uint64 round,,,,,,) = router.requestOf(id);
        _runFullRound(round);
        Claimer rejecting = new Claimer(address(router), false);
        rejecting.fulfilVia(address(router), id);
        assertEq(router.claimable(address(rejecting)), 50_000_000);
        vm.expectRevert(AstragalRouter.TransferFailed.selector);
        rejecting.withdrawVia();
    }

    function testRouterFulfilReentrancyGuard() public {
        claimSeats(4);
        ReentrantConsumer rc = new ReentrantConsumer(address(router));
        vm.deal(address(rc), 1 ether);
        uint256 id = rc.requestVia{value: 0.01 ether}(CALLBACK_GAS, bytes32("tag"));
        (, uint64 round,,,,,,) = router.requestOf(id);
        _runFullRound(round);
        router.fulfil(id);
        (,, bool ok) = router.resultOf(id);
        assertFalse(ok); // onRandom re-entered fulfil and reverted; outer fulfil still paid
        assertEq(router.claimable(address(this)), 50_000_000);
    }

    // ---- sponsor drip ----

    function testSponsorDripToRejecting() public {
        AstragalSponsor sponsor = new AstragalSponsor(operator, 0.01 ether, 0.02 ether);
        vm.deal(address(sponsor), 1 ether);
        Claimer rejecting = new Claimer(address(sponsor), false);
        vm.prank(operator);
        vm.expectRevert(AstragalSponsor.TransferFailed.selector);
        sponsor.drip(address(rejecting));
    }

    // ---- registry branches ----

    function testRegistryWithdrawZero() public {
        vm.expectRevert(KeeperRegistry.NothingToWithdraw.selector);
        registry.withdraw();
    }

    function testRegistryWithdrawReentrancyGuard() public {
        Claimer claimer = new Claimer(address(registry), true);
        vm.deal(address(claimer), 1 ether);
        registerKey(address(claimer));
        bytes32 kemHash = keccak256("kem-claimer");
        uint64 deadline = uint64(block.number) + 1000;
        bytes32 digest = registry.digestSeatClaim(5, address(claimer), kemHash, address(claimer), deadline);
        vm.prank(address(claimer));
        registry.claimSeat{value: KEEPER_BOND}(
            5, address(claimer), kemHash, address(claimer), deadline, mockSign(address(claimer), digest)
        );
        uint64 deadline2 = uint64(block.number) + 1000;
        bytes32 digestLeave = registry.digestSeatLeave(5, address(claimer), deadline2);
        registry.leaveSeat(5, deadline2, mockSign(address(claimer), digestLeave));
        rollTo(601); // epoch 2: leaveEpoch (1) + 1 has passed
        vm.prank(address(claimer));
        registry.withdrawBond(5);
        assertEq(registry.claimable(address(claimer)), KEEPER_BOND);
        vm.expectRevert(KeeperRegistry.TransferFailed.selector);
        claimer.withdrawVia();
    }

    function testRegistryWithdrawBondZeroAfterTwoSlashes() public {
        claimSeats(4);
        address victim = keepers[1];
        // Two rounds: seat 1 acks but never posts; seats 2 and 3 post
        // (2 < T=3), so each settle forfeits the bond and slashes the
        // withholders (seats 1 and 4) by KEEPER_SLASH (0.05) per round.
        // Seat 1's bond: 0.1 - 0.05 - 0.05 = 0.
        for (uint256 roundNo; roundNo < 2; roundNo++) {
            uint64 r = openRound();
            Dealing memory d =
                commitAnchor(r, anchor, 2222 + roundNo, keccak256(abi.encodePacked("slash-seed", roundNo)));
            commitGuest(r, guest, 1111 + roundNo);
            (, uint64 ce, uint64 ae, uint64 re, uint64 rc) = timingOf(r);
            rollTo(ce);
            ackAll(r, 1);
            core.revealGuest(r, guest, 1111 + roundNo);
            rollTo(ae);
            core.closeAcks(r);
            rollTo(re);
            bytes32[] memory sc = shareCommitsArray(d);
            core.postShare(r, anchor, 2, d.shares[1], sc);
            core.postShare(r, anchor, 3, d.shares[2], sc);
            rollTo(rc);
            core.finalize(r);
            core.settleAnchor(r, anchor);
        }
        uint64 deadline = uint64(block.number) + 1000;
        bytes32 digestLeave = registry.digestSeatLeave(1, victim, deadline);
        registry.leaveSeat(1, deadline, mockSign(victim, digestLeave));
        rollTo(601); // epoch 2: leaveEpoch (1) + 1 has passed
        vm.prank(victim);
        vm.expectRevert(KeeperRegistry.NothingToWithdraw.selector);
        registry.withdrawBond(1);
    }

    // ---- core reentrancy guard (Failed-round refund to a reentrant contract) ----

    function _commitAnchorWithRefundTo(uint64 r, address _anchor, address refundTo, uint256 secret, bytes32 seed)
        internal
        returns (Dealing memory d)
    {
        registerKey(_anchor);
        d = makeDealing(r, _anchor, secret, seed);
        uint64 deadline = uint64(block.number) + 1000;
        bytes32 digest =
            views.digestAnchor(r, _anchor, d.secretCommit, d.sharesRoot, d.envelopesRoot, refundTo, deadline);
        bytes memory sig = mockSign(_anchor, digest);
        bytes32[] memory sc = shareCommitsArray(d);
        core.commitAnchor{value: ANCHOR_BOND}(
            r, _anchor, d.secretCommit, sc, d.envelopesRoot, refundTo, deadline, sig, d.envelopes
        );
    }

    function testCoreWithdrawReentrancyGuard() public {
        claimSeats(4);
        Claimer claimer = new Claimer(address(core), true);
        uint64 r = openRound();
        _commitAnchorWithRefundTo(r, anchor, address(claimer), 2222, keccak256("seed-1"));
        _runFailedRound(r);
        core.settleAnchor(r, anchor);
        assertEq(views.claimable(address(claimer)), ANCHOR_BOND);
        vm.expectRevert(Astragal.TransferFailed.selector);
        claimer.withdrawVia();
    }

    function testRaffleWithdrawReentrancyGuard() public {
        claimSeats(4);
        uint64 r = openRound();
        uint256 raffleId = raffle.createRaffle();
        Claimer claimer = new Claimer(address(raffle), true);
        vm.deal(address(claimer), 2 ether);
        claimer.fundRaffle{value: 1 ether}(address(raffle), raffleId);
        _runFailedRound(r);
        raffle.refund(raffleId);
        assertEq(raffle.claimable(address(claimer)), 1 ether);
        vm.expectRevert(AstragalRaffle.TransferFailed.selector);
        claimer.withdrawVia();
    }

    // ---- settlement penalty-split loops (posted seat, no refundTo) ----

    function testSettlementPenaltySplitPostedSeatNoRefundTo() public view {
        (address[] memory accounts, uint256[] memory amounts, uint256 burn) =
            settleHarness.exposedPenaltySplit(address(0xabc), 100, 0x1f, 40);
        // No seats claimed in this test: every posted seat's refundTo is
        // address(0), so both loops skip every seat; only the anchor refund
        // is credited and the whole penalty burns.
        assertEq(accounts.length, 1);
        assertEq(accounts[0], address(0xabc));
        assertEq(amounts[0], 100);
        assertEq(burn, 40);
    }

    // ---- Shamir require guards ----

    function testShamirEvalAtZeroThreshold() public {
        vm.expectRevert("Shamir: t");
        Shamir.evalAt(1, bytes32(uint256(1)), 0, 1);
    }

    function testShamirEvalAtZeroX() public {
        vm.expectRevert("Shamir: x");
        Shamir.evalAt(1, bytes32(uint256(1)), 3, 0);
    }

    // ---- coinflip tails ----

    function testCoinFlipSettlesTails() public {
        claimSeats(4);
        uint64 r = openRound();
        uint256[] memory ids = new uint256[](10);
        for (uint256 i; i < 10; i++) {
            ids[i] = coinflip.openFlip(r);
        }
        _runFullRound(r);
        uint256 tails;
        for (uint256 i; i < 10; i++) {
            bool heads = coinflip.settleFlip(ids[i]);
            if (!heads) tails++;
        }
        assertGt(tails, 0); // ~10 coin tosses: at least one tails with overwhelming probability
    }
}
