// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {AstragalTestBase} from "./base/AstragalTestBase.sol";
import {AstragalRouter} from "../src/AstragalRouter.sol";
import {AstragalRaffle} from "../src/AstragalRaffle.sol";
import {AstragalSponsor} from "../src/AstragalSponsor.sol";
import {AstragalDice} from "../src/consumers/AstragalDice.sol";
import {ExampleCoinFlip} from "../src/consumers/ExampleCoinFlip.sol";
import {AstragalConsumerBase} from "../src/consumers/AstragalConsumerBase.sol";
import {Astragal} from "../src/Astragal.sol";
import {IAstragal} from "../src/interfaces/IAstragal.sol";
import {PqBase} from "../src/PqBase.sol";

/// @notice Consumer whose onRandom always reverts (callbackOk=false path).
contract RevertingConsumer {
    function requestVia(address router, uint32 callbackGas, bytes32 tag) external payable returns (uint256 id) {
        id = AstragalRouter(router).request{value: msg.value}(callbackGas, tag);
    }

    function onRandom(uint256, bytes32) external pure {
        revert("nope");
    }
}

/// @notice Consumer whose onRandom needs a fixed amount of gas (QCAI audit 2, finding 4 evidence).
contract GasHungryConsumer {
    mapping(uint256 => uint256) public stored;

    function requestVia(address router, uint32 callbackGas, bytes32 tag) external payable returns (uint256 id) {
        id = AstragalRouter(router).request{value: msg.value}(callbackGas, tag);
    }

    function onRandom(uint256, bytes32 r) external {
        // twenty-four fresh storage slots, about 540k gas
        for (uint256 i; i < 24; i++) {
            stored[i] = uint256(keccak256(abi.encode(r, i)));
        }
    }
}

/// @title ConsumersTest
/// @notice Router, Raffle, Sponsor, Dice and CoinFlip end to end (Spec 3.6/3.7).
contract ConsumersTest is AstragalTestBase {
    AstragalRouter internal router;
    AstragalRaffle internal raffle;
    AstragalSponsor internal sponsor;
    AstragalDice internal dice;
    ExampleCoinFlip internal coinflip;

    address internal guest;
    address internal anchor;
    address internal operator;

    uint32 internal constant CALLBACK_GAS = 50_000;
    uint256 internal constant FEE_RATE = 1000; // wei per gas unit

    // Last router callback received by this contract (single-slot record).
    bytes32 internal lastCallbackHash;

    /// @notice Accept pull payouts (router fees / excess / refunds).
    receive() external payable {}

    function onRandom(uint256 id, bytes32 result) external {
        lastCallbackHash = keccak256(abi.encode(id, result));
    }

    function setUp() public override {
        super.setUp();
        claimSeats(4);
        guest = makeAddr("guest1");
        anchor = makeAddr("anchor1");
        operator = makeAddr("operator");
        router = new AstragalRouter(address(core), address(views), FEE_RATE, 4);
        raffle = new AstragalRaffle(address(verifyMock), address(keysMock), address(views));
        sponsor = new AstragalSponsor(operator, 0.01 ether, 0.02 ether);
        dice = new AstragalDice(address(verifyMock), address(keysMock), address(views));
        coinflip = new ExampleCoinFlip(address(views), 4);
    }

    // ---- round drivers ----

    /// @notice Open a round and drive it to Finalized with 1 guest + 1 anchor.
    ///      Reveal path: the anchor reveals, so no shares are posted and no
    ///      reconstruction runs (postShare/reconstruct are Certified-only).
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

    /// @notice Open a round and drive it to Finalized with a guest only (not strong).
    function _runGuestOnlyRound(uint64 r) internal {
        commitGuest(r, guest, 1111);
        (, uint64 ce, uint64 ae, uint64 re,) = timingOf(r);
        rollTo(ce);
        ackAll(r, 0);
        core.revealGuest(r, guest, 1111);
        rollTo(ae);
        core.closeAcks(r);
        rollTo(re);
        core.finalize(r);
        assertEq(uint8(views.status(r)), uint8(IAstragal.Status.Finalized));
        assertFalse(views.isStrong(r));
    }

    /// @notice Open a round with no contributors and finalize it Failed.
    function _runFailedRound(uint64 r) internal {
        (,,, uint64 re,) = timingOf(r);
        rollTo(re);
        core.finalize(r);
        assertEq(uint8(views.status(r)), uint8(IAstragal.Status.Failed));
    }

    // ---- router ----

    function testRouterQuoteAndRequest() public {
        assertEq(router.quote(CALLBACK_GAS), 50_000_000);
        assertEq(address(router.CORE()), address(core));
        assertEq(address(router.VIEWS()), address(views));
        assertEq(router.FEE_RATE(), FEE_RATE);
        assertEq(router.MIN_LEAD(), 4);
        uint256 id = router.request{value: 0.01 ether}(CALLBACK_GAS, bytes32("tag"));
        assertEq(id, 1);
        (address consumer, uint64 round, bytes32 tag, uint32 cbGas, uint256 escrow,,,) = router.requestOf(id);
        assertEq(consumer, address(this));
        assertEq(round, 1);
        assertEq(tag, bytes32("tag"));
        assertEq(cbGas, CALLBACK_GAS);
        assertEq(escrow, 0.01 ether);
    }

    function testRouterRequestValidations() public {
        vm.expectRevert(AstragalRouter.BadCallbackGas.selector);
        router.request{value: 1 ether}(0, bytes32("tag"));
        vm.expectRevert(AstragalRouter.InsufficientFee.selector);
        router.request{value: 49_999_999}(CALLBACK_GAS, bytes32("tag"));
        // Exact fee is enough.
        router.request{value: 50_000_000}(CALLBACK_GAS, bytes32("tag"));
    }

    function testRouterFulfilHappy() public {
        uint256 id = router.request{value: 0.01 ether}(CALLBACK_GAS, bytes32("tag"));
        (, uint64 round,,,,,,) = router.requestOf(id);
        _runFullRound(round);
        // A fresh request on an unfinished round is not ready to fulfil.
        uint256 id2 = router.request{value: 0.01 ether}(CALLBACK_GAS, bytes32("tag2"));
        vm.expectRevert(AstragalRouter.NotReady.selector);
        router.fulfil(id2);
        router.fulfil(id);
        (AstragalRouter.ReqStatus st, bytes32 result, bool ok) = router.resultOf(id);
        assertEq(uint8(st), uint8(AstragalRouter.ReqStatus.Fulfilled));
        assertEq(result, views.derive(round, address(this), bytes32("tag")));
        assertTrue(ok);
        assertEq(lastCallbackHash, keccak256(abi.encode(id, result)));
        // Fee to the fulfiller (this contract), excess escrow back to the consumer.
        assertEq(router.claimable(address(this)), 50_000_000 + (0.01 ether - 50_000_000));
        vm.expectRevert(AstragalRouter.WrongState.selector);
        router.fulfil(id);
        uint256 before = address(this).balance;
        router.withdraw();
        assertEq(address(this).balance - before, 0.01 ether);
    }

    function testRouterFulfilCallbackReverts() public {
        RevertingConsumer rc = new RevertingConsumer();
        vm.deal(address(rc), 1 ether);
        uint256 id = rc.requestVia{value: 0.01 ether}(address(router), CALLBACK_GAS, bytes32("tag"));
        (, uint64 round,,,,,,) = router.requestOf(id);
        _runFullRound(round);
        router.fulfil(id);
        (,, bool ok) = router.resultOf(id);
        assertFalse(ok); // consumer reverted, but the fulfil itself succeeded
        assertEq(router.claimable(address(this)), 50_000_000); // fulfiller fee still paid
    }

    function testRouterRefundAndRebind() public {
        uint256 id = router.request{value: 0.01 ether}(CALLBACK_GAS, bytes32("tag"));
        (, uint64 round,,,,,,) = router.requestOf(id);
        _runFailedRound(round);
        // Rebind moves the request to a fresh round; refund pays the escrow back.
        uint256 id2 = router.request{value: 0.01 ether}(CALLBACK_GAS, bytes32("tag2"));
        (, uint64 round2,,,,,,) = router.requestOf(id2);
        _runFailedRound(round2);
        router.rebind(id2);
        (, uint64 rebound,,,,,,) = router.requestOf(id2);
        assertTrue(rebound != round2);
        assertEq(uint8(views.status(rebound)), uint8(IAstragal.Status.Open));
        router.refund(id);
        (,,,,, AstragalRouter.ReqStatus st,,) = router.requestOf(id);
        assertEq(uint8(st), uint8(AstragalRouter.ReqStatus.Refunded));
        assertEq(router.claimable(address(this)), 0.01 ether);
        vm.expectRevert(AstragalRouter.WrongState.selector);
        router.refund(id);
        vm.expectRevert(AstragalRouter.WrongState.selector);
        router.rebind(id);
    }

    function testRouterRebindNeedsFailedRound() public {
        uint256 id = router.request{value: 0.01 ether}(CALLBACK_GAS, bytes32("tag"));
        vm.expectRevert(AstragalRouter.RoundFailed.selector);
        router.rebind(id); // round still Open, not Failed
        vm.expectRevert(AstragalRouter.RoundFailed.selector);
        router.refund(id);
    }

    // ---- raffle ----

    function testRaffleCreateNoRound() public {
        vm.expectRevert(AstragalRaffle.UnknownRaffle.selector);
        raffle.createRaffle();
    }

    function _entrySig(uint256 raffleId, address entrant) internal view returns (uint64 deadline, bytes memory sig) {
        deadline = uint64(block.number) + 1000;
        bytes32 digest = raffle.digestEntry(raffleId, entrant, deadline);
        sig = mockSign(entrant, digest);
    }

    function _enterRaffle(uint256 raffleId, address entrant) internal {
        registerKey(entrant);
        (uint64 deadline, bytes memory sig) = _entrySig(raffleId, entrant);
        raffle.enterSigned(raffleId, entrant, deadline, sig);
    }

    function testRaffleFundAndEnter() public {
        uint64 r = openRound();
        uint256 raffleId = raffle.createRaffle();
        (uint64 round, uint256 pot, bool drawn, bool refunded, address winner, uint256 n) = raffle.raffleOf(raffleId);
        assertEq(round, r);
        assertEq(pot, 0);
        assertFalse(drawn);
        assertFalse(refunded);
        assertEq(winner, address(0));
        assertEq(n, 0);
        // Zero-value fund reverts.
        vm.expectRevert(AstragalRaffle.NothingToWithdraw.selector);
        raffle.fund{value: 0}(raffleId);
        address funderA = makeAddr("funderA");
        address funderB = makeAddr("funderB");
        vm.deal(funderA, 2 ether);
        vm.deal(funderB, 2 ether);
        vm.prank(funderA);
        raffle.fund{value: 1 ether}(raffleId);
        vm.prank(funderB);
        raffle.fund{value: 0.5 ether}(raffleId);
        (, pot,,,,) = raffle.raffleOf(raffleId);
        assertEq(pot, 1.5 ether);
        address e1 = makeAddr("entrant1");
        address e2 = makeAddr("entrant2");
        address e3 = makeAddr("entrant3");
        _enterRaffle(raffleId, e1);
        _enterRaffle(raffleId, e2);
        _enterRaffle(raffleId, e3);
        assertTrue(raffle.isEntered(raffleId, e1));
        assertEq(raffle.entrantAt(raffleId, 1), e2);
        (uint64 deadline, bytes memory sig) = _entrySig(raffleId, e1);
        vm.expectRevert(AstragalRaffle.AlreadyEntered.selector);
        raffle.enterSigned(raffleId, e1, deadline, sig);
    }

    function testRaffleEnterValidations() public {
        uint64 r = openRound();
        uint256 raffleId = raffle.createRaffle();
        // Bad signature: signed by someone else.
        address e1 = makeAddr("entrant1");
        address e4 = makeAddr("entrant4");
        registerKey(e4);
        uint64 deadline = uint64(block.number) + 1000;
        bytes32 digest = raffle.digestEntry(raffleId, e4, deadline);
        vm.expectRevert(PqBase.BadSignature.selector);
        raffle.enterSigned(raffleId, e4, deadline, mockSign(e1, digest));
        // Entries close at commitEnd.
        (, uint64 ce,,,) = timingOf(r);
        rollTo(ce);
        (uint64 deadline2, bytes memory sig2) = _entrySig(raffleId, e4);
        vm.expectRevert(AstragalRaffle.Expired.selector);
        raffle.enterSigned(raffleId, e4, deadline2, sig2);
    }

    function testRaffleDrawHappy() public {
        uint64 r = openRound();
        uint256 raffleId = raffle.createRaffle();
        // Fund from this contract (it holds 100 ether).
        raffle.fund{value: 1.5 ether}(raffleId);
        address e1 = makeAddr("entrant1");
        address e2 = makeAddr("entrant2");
        address e3 = makeAddr("entrant3");
        _enterRaffle(raffleId, e1);
        _enterRaffle(raffleId, e2);
        _enterRaffle(raffleId, e3);
        vm.expectRevert(AstragalRaffle.NotReady.selector);
        raffle.draw(raffleId);
        _runFullRound(r);
        address winner = raffle.draw(raffleId);
        bytes32 drawValue = views.derive(r, address(raffle), bytes32(raffleId));
        address[] memory entrants = new address[](3);
        entrants[0] = e1;
        entrants[1] = e2;
        entrants[2] = e3;
        assertEq(winner, entrants[uint256(drawValue) % 3]);
        assertEq(raffle.claimable(winner), 1.5 ether);
        vm.expectRevert(AstragalRaffle.WrongState.selector);
        raffle.draw(raffleId);
        uint256 before = winner.balance;
        vm.prank(winner);
        raffle.withdraw();
        assertEq(winner.balance - before, 1.5 ether);
    }

    function testRaffleDrawNoEntrants() public {
        uint64 r = openRound();
        uint256 raffleId = raffle.createRaffle();
        raffle.fund{value: 1 ether}(raffleId);
        _runFullRound(r);
        vm.expectRevert(AstragalRaffle.NoEntrants.selector);
        raffle.draw(raffleId);
    }

    function testRaffleRefundFailed() public {
        uint64 r = openRound();
        uint256 raffleId = raffle.createRaffle();
        address funderA = makeAddr("funderA");
        address funderB = makeAddr("funderB");
        vm.deal(funderA, 2 ether);
        vm.deal(funderB, 2 ether);
        vm.prank(funderA);
        raffle.fund{value: 1 ether}(raffleId);
        vm.prank(funderB);
        raffle.fund{value: 0.25 ether}(raffleId);
        vm.expectRevert(AstragalRaffle.NotReady.selector);
        raffle.refund(raffleId); // round still Open
        _runFailedRound(r);
        raffle.refund(raffleId);
        assertEq(raffle.claimable(funderA), 1 ether);
        assertEq(raffle.claimable(funderB), 0.25 ether);
        vm.expectRevert(AstragalRaffle.WrongState.selector);
        raffle.refund(raffleId);
        vm.expectRevert(AstragalRaffle.WrongState.selector);
        raffle.draw(raffleId);
    }

    // ---- sponsor ----

    function testSponsorDripHappy() public {
        assertEq(sponsor.OPERATOR(), operator);
        assertEq(sponsor.DRIP_AMOUNT(), 0.01 ether);
        assertEq(sponsor.MAX_PER_ACCOUNT(), 0.02 ether);
        payable(address(sponsor)).transfer(1 ether);
        address alice = makeAddr("alice");
        vm.prank(operator);
        sponsor.drip(alice);
        assertEq(sponsor.dripped(alice), 0.01 ether);
        assertEq(alice.balance, 0.01 ether);
        vm.prank(operator);
        sponsor.drip(alice);
        assertEq(sponsor.dripped(alice), 0.02 ether);
        assertEq(alice.balance, 0.02 ether);
        vm.expectRevert(AstragalSponsor.DripCapExceeded.selector);
        vm.prank(operator);
        sponsor.drip(alice);
    }

    function testSponsorValidations() public {
        address alice = makeAddr("alice");
        vm.expectRevert(AstragalSponsor.NotOperator.selector);
        vm.prank(makeAddr("stranger"));
        sponsor.drip(alice);
        vm.expectRevert(AstragalSponsor.NotOperator.selector);
        vm.prank(operator);
        sponsor.drip(address(0));
        // Empty sponsor: insufficient funds.
        vm.expectRevert(AstragalSponsor.InsufficientFunds.selector);
        vm.prank(operator);
        sponsor.drip(alice);
        // Constructor guards.
        vm.expectRevert(AstragalSponsor.NotOperator.selector);
        new AstragalSponsor(address(0), 0.01 ether, 0.02 ether);
        vm.expectRevert(AstragalSponsor.DripCapExceeded.selector);
        new AstragalSponsor(operator, 0, 0.02 ether);
        vm.expectRevert(AstragalSponsor.DripCapExceeded.selector);
        new AstragalSponsor(operator, 0.03 ether, 0.02 ether);
    }

    // ---- dice ----

    function testDiceThrowOf() public view {
        uint8[4] memory t = dice.throwOf(bytes32(uint256(0)));
        for (uint256 i; i < 4; i++) {
            assertTrue(t[i] >= 1 && t[i] <= 6);
        }
        // Deterministic: same value, same throw.
        uint8[4] memory t2 = dice.throwOf(bytes32(uint256(0)));
        for (uint256 i; i < 4; i++) {
            assertEq(t[i], t2[i]);
        }
        // bytes 0..3 mod 6 + 1: first four bytes 00 01 02 03 -> dice 1,2,3,4.
        uint8[4] memory t3 = dice.throwOf(bytes32(uint256(0x00010203) << 224));
        assertEq(t3[0], 1);
        assertEq(t3[1], 2);
        assertEq(t3[2], 3);
        assertEq(t3[3], 4);
    }

    function testDicePlayHappy() public {
        uint64 r = openRound();
        address player = makeAddr("player1");
        registerKey(player);
        uint64 deadline = uint64(block.number) + 1000;
        bytes32 digest = dice.digestPlay(r, player, deadline);
        vm.expectRevert(AstragalDice.NotReady.selector);
        dice.play(r, player, deadline, mockSign(player, digest));
        _runFullRound(r);
        uint8[4] memory played = dice.play(r, player, deadline, mockSign(player, digest));
        bytes32 derived = views.derive(r, address(dice), bytes32(uint256(uint160(player))));
        uint8[4] memory expected = dice.throwOf(derived);
        for (uint256 i; i < 4; i++) {
            assertEq(played[i], expected[i]);
        }
        (bool wasPlayed, uint8[4] memory stored) = dice.throwPlayed(r, player);
        assertTrue(wasPlayed);
        for (uint256 i; i < 4; i++) {
            assertEq(stored[i], expected[i]);
        }
        vm.expectRevert(AstragalDice.AlreadyPlayed.selector);
        dice.play(r, player, deadline, mockSign(player, digest));
    }

    function testDicePlayValidations() public {
        uint64 r = openRound();
        address player = makeAddr("player1");
        registerKey(player);
        _runFullRound(r);
        // Expired deadline.
        vm.expectRevert(AstragalDice.Expired.selector);
        dice.play(r, player, uint64(block.number) - 1, new bytes(0));
        // Bad signature.
        address other = makeAddr("player2");
        registerKey(other);
        uint64 deadline = uint64(block.number) + 1000;
        bytes32 digest = dice.digestPlay(r, player, deadline);
        vm.expectRevert(PqBase.BadSignature.selector);
        dice.play(r, player, deadline, mockSign(other, digest));
    }

    // ---- coin flip ----

    function testCoinFlipHappy() public {
        uint64 r = openRound();
        uint256 flipId = coinflip.openFlip(r);
        assertEq(flipId, 1);
        (address player, uint64 round, ExampleCoinFlip.FlipStatus st) = coinflip.flipOf(flipId);
        assertEq(player, address(this));
        assertEq(round, r);
        assertEq(uint8(st), uint8(ExampleCoinFlip.FlipStatus.Pending));
        _runFullRound(r);
        bool heads = coinflip.settleFlip(flipId);
        bytes32 derived = views.derive(r, address(coinflip), bytes32(flipId));
        assertEq(heads, uint256(derived) & 1 == 1);
        (,, ExampleCoinFlip.FlipStatus st2) = coinflip.flipOf(flipId);
        assertEq(uint8(st2), heads ? uint8(ExampleCoinFlip.FlipStatus.Heads) : uint8(ExampleCoinFlip.FlipStatus.Tails));
        vm.expectRevert(ExampleCoinFlip.WrongState.selector);
        coinflip.settleFlip(flipId);
    }

    function testCoinFlipValidations() public {
        vm.expectRevert(AstragalConsumerBase.RoundNotOpen.selector);
        coinflip.openFlip(99); // no such round
        vm.expectRevert(ExampleCoinFlip.UnknownFlip.selector);
        coinflip.settleFlip(99);
        uint64 r = openRound();
        // Too late: roll to commitEnd - MIN_LEAD + 1 (lead < 4).
        (, uint64 ce,,,) = timingOf(r);
        rollTo(ce - 4 + 1);
        vm.expectRevert(AstragalConsumerBase.NotEnoughLead.selector);
        coinflip.openFlip(r);
        // Guest-only round finalizes but is not strong.
        uint64 r2 = openRound();
        uint256 flipId = coinflip.openFlip(r2);
        _runGuestOnlyRound(r2);
        vm.expectRevert(AstragalConsumerBase.NotStrong.selector);
        coinflip.settleFlip(flipId);
    }

    function testCoinFlipVoidOnFailedRound() public {
        uint64 r = openRound();
        uint256 flipId = coinflip.openFlip(r);
        _runFailedRound(r);
        bool heads = coinflip.settleFlip(flipId);
        assertFalse(heads);
        (,, ExampleCoinFlip.FlipStatus st) = coinflip.flipOf(flipId);
        assertEq(uint8(st), uint8(ExampleCoinFlip.FlipStatus.Void));
    }
    // ---- QCAI audit 2 evidence (docs/AUDIT.md) ----

    function _fundMany(uint256 raffleId, uint256 n, uint256 salt) internal {
        for (uint256 i; i < n; i++) {
            address f = address(uint160(0x90000 + salt + i));
            vm.deal(f, 1 wei);
            vm.prank(f);
            raffle.fund{value: 1}(raffleId);
        }
    }

    /// QCAI audit 2, finding 3 (LOW). The reported overflow in `draw` is not real (checked
    /// arithmetic, modulo by a non-zero length), but the adjacent loop is: `refund` walks
    /// every funder, and `fund` takes any amount from any address, so the refund of a Failed
    /// round costs gas in proportion to the number of funders. This proves the growth and
    /// that a call with a bounded gas budget cannot finish once there are enough funders.
    function testQcaiRaffleRefundGasGrowsWithFunders() public {
        uint64 r = openRound();
        uint256 a = raffle.createRaffle();
        uint256 b = raffle.createRaffle();
        uint256 c = raffle.createRaffle();
        _fundMany(a, 10, 0);
        _fundMany(b, 110, 1_000);
        _fundMany(c, 300, 5_000);
        _runFailedRound(r);
        uint256 g0 = gasleft();
        raffle.refund(a);
        uint256 gA = g0 - gasleft();
        g0 = gasleft();
        raffle.refund(b);
        uint256 gB = g0 - gasleft();
        uint256 perFunder = (gB - gA) / 100;
        emit log_named_uint("refund gas per funder", perFunder);
        emit log_named_uint("funders that fill a 30M block", 30_000_000 / perFunder);
        emit log_named_uint("funders that fill Diana's 500M block", 500_000_000 / perFunder);
        assertGt(perFunder, 15_000);
        assertLt(perFunder, 40_000);
        // 300 funders cost more than 5M gas, so a 5M budget cannot finish the refund ...
        (bool ok,) = address(raffle).call{gas: 5_000_000}(abi.encodeCall(AstragalRaffle.refund, (c)));
        assertFalse(ok);
        // ... and nothing was refunded by the failed attempt; the unlimited call does it.
        assertEq(raffle.claimable(address(uint160(0x90000 + 5_000))), 0);
        raffle.refund(c);
        assertEq(raffle.claimable(address(uint160(0x90000 + 5_000))), 1);
    }

    /// One fulfil attempt with a given transaction gas, undone afterwards.
    function _tryFulfil(uint256 id, uint256 g) internal returns (bool ok, bool callbackOk) {
        uint256 snap = vm.snapshotState();
        (ok,) = address(router).call{gas: g}(abi.encodeCall(AstragalRouter.fulfil, (id)));
        if (ok) (,, callbackOk) = router.resultOf(id);
        vm.revertToState(snap);
    }

    /// Lowest transaction gas at which `fulfil` succeeds (binary search; success is monotone in gas),
    /// and whether the consumer callback worked at that gas.
    function _lowestFulfil(uint256 id) internal returns (uint256 gas, bool callbackOk) {
        uint256 lo = 50_000;
        uint256 hi = 2_000_000;
        while (hi - lo > 200) {
            uint256 mid = (lo + hi) / 2;
            (bool ok,) = _tryFulfil(id, mid);
            if (ok) hi = mid;
            else lo = mid;
        }
        gas = hi;
        (, callbackOk) = _tryFulfil(id, hi);
    }

    /// QCAI audit 2, finding 4 (INFO): the callback result is not unchecked, it is stored as
    /// `callbackOk` and emitted. Evidence for its limit: a fulfiller picks the transaction gas.
    /// For a light callback (50k gas, like every consumer shipped here) a fulfil with too
    /// little gas REVERTS as a whole: no gas level makes it succeed with callbackOk=false,
    /// because the 1/64 of gas the router keeps after the call is not enough to finish.
    function testQcaiRouterLightCallbackCannotBeUnderGassed() public {
        uint256 id = router.request{value: 0.01 ether}(CALLBACK_GAS, bytes32("tag"));
        (, uint64 round,,,,,,) = router.requestOf(id);
        _runFullRound(round);
        (uint256 g, bool cbOk) = _lowestFulfil(id);
        emit log_named_uint("light callback: lowest gas at which fulfil succeeds", g);
        assertTrue(cbOk); // the first gas that lets fulfil finish also lets the callback finish
    }

    /// The same search for a heavy callback (about 540k gas, callbackGas 900k): the lowest gas at
    /// which `fulfil` succeeds gives the callback too little, so `fulfil` succeeds, pays the fee
    /// and records callbackOk=false, while a higher gas makes the callback work. The result is
    /// still readable (`resultOf`); only the callback is lost. It needs a callback of hundreds of thousands of gas (tested: about 540k),
    /// because the router must keep enough of its own gas to finish after the call.
    function testQcaiRouterHeavyCallbackCanBeUnderGassed() public {
        GasHungryConsumer gc = new GasHungryConsumer();
        vm.deal(address(gc), 1 ether);
        uint256 id = gc.requestVia{value: 0.5 ether}(address(router), 900_000, bytes32("tag"));
        (, uint64 round,,,,,,) = router.requestOf(id);
        _runFullRound(round);
        (uint256 g, bool cbOk) = _lowestFulfil(id);
        emit log_named_uint("heavy callback: lowest gas at which fulfil succeeds", g);
        assertFalse(cbOk);
        (bool ok2, bool cbOk2) = _tryFulfil(id, 1_500_000);
        assertTrue(ok2);
        assertTrue(cbOk2);
    }
}
