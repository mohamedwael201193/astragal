// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {Astragal} from "../src/Astragal.sol";
import {AstragalViews} from "../src/AstragalViews.sol";
import {IAstragal} from "../src/interfaces/IAstragal.sol";
import {AstragalTestBase} from "./base/AstragalTestBase.sol";

/// @title ViewsTest
/// @notice P7 split part 2: the read-only views live on `AstragalViews` and
///      read the core through `viewSlot`. These tests pin the contract to
///      the core's behaviour: the frozen storage layout, the packed
///      decoding, the digest domain (core address + ANCHOR_BOND), and every
///      edge (unknown rounds, NotReady reverts, openRoundFor scan).
/// @dev If the core's state-variable order or struct field order ever
///      changes, the layout tests here MUST fail first — that is the point.
contract ViewsTest is AstragalTestBase {
    function testViewsRejectsZeroCore() public {
        vm.expectRevert(AstragalViews.NotReady.selector);
        new AstragalViews(address(0));
    }

    function testViewSlotLayout() public {
        claimSeats(4);
        uint64 r = openRound();
        // slot 7 is _lastRound.
        assertEq(uint64(uint256(core.viewSlot(bytes32(uint256(7))))), r);
        // slot 0 base for round r: packed word holds openBlock in bits 0..63.
        bytes32 base = keccak256(abi.encode(r, uint256(0)));
        uint256 packed = uint256(core.viewSlot(base));
        assertEq(uint64(packed & 0xffffffffffffffff), 100);
        assertEq(uint8((packed >> 128) & 0xff), uint8(IAstragal.Status.Open));
        // acc is base+1, value is base+2 (both zero on a fresh round).
        assertEq(core.viewSlot(bytes32(uint256(base) + 1)), bytes32(0));
        assertEq(core.viewSlot(bytes32(uint256(base) + 2)), bytes32(0));
        // views.lastRound agrees with the raw slot.
        assertEq(views.lastRound(), r);
    }

    function testUnknownRoundViews() public {
        assertEq(uint8(views.status(99)), uint8(IAstragal.Status.None));
        (uint64 a, uint64 b, uint64 c, uint64 d, uint64 e) = views.timing(99);
        assertEq(a, 0);
        assertEq(b, 0);
        assertEq(c, 0);
        assertEq(d, 0);
        assertEq(e, 0);
        assertEq(views.commitEndOf(99), 0);
        (bytes32 v, bool ready) = views.randomness(99);
        assertEq(v, bytes32(0));
        assertFalse(ready);
        (uint8 ai, uint16 gi) = views.strength(99);
        assertEq(ai, 0);
        assertEq(gi, 0);
        assertFalse(views.isStrong(99));
        assertEq(views.openRoundFor(1), 0);
    }

    function testRequireRandomnessAndDeriveRevertWhenOpen() public {
        claimSeats(4);
        uint64 r = openRound();
        vm.expectRevert(AstragalViews.NotReady.selector);
        views.requireRandomness(r);
        vm.expectRevert(AstragalViews.NotReady.selector);
        views.derive(r, address(this), bytes32(0));
        vm.expectRevert(AstragalViews.NotReady.selector);
        views.requireRandomness(99);
    }

    function testOpenRoundForScan() public {
        claimSeats(4);
        uint64 r1 = openRound();
        // Lead 13: commit window is 12 blocks, so nothing qualifies.
        assertEq(views.openRoundFor(13), 0);
        // Lead 12: exactly the whole window left at block 100.
        assertEq(views.openRoundFor(12), r1);
        // Roll to the last commit block: 1 block of lead left.
        rollTo(111);
        assertEq(views.openRoundFor(2), 0);
        assertEq(views.openRoundFor(1), r1);
        // Past commitEnd: no open round qualifies.
        rollTo(112);
        assertEq(views.openRoundFor(1), 0);
        // A second round scans back past the first (closed) round.
        uint64 r2 = openRound();
        assertEq(views.openRoundFor(1), r2);
    }

    function testAnchorOfUnpacking() public {
        claimSeats(4);
        uint64 r = openRound();
        address anchor = makeAddr("viewsAnchor");
        Dealing memory d = commitAnchor(r, anchor, 2222, keccak256("views-seed"));
        (
            bytes32 secretCommit,
            bytes32 sharesRoot,
            address refundTo,
            uint96 bond,
            uint8 index,
            uint8 ackedMask,
            uint8 postedMask,
            uint8 state
        ) = views.anchorOf(r, anchor);
        assertEq(secretCommit, d.secretCommit);
        assertEq(sharesRoot, d.sharesRoot);
        assertEq(refundTo, anchor);
        assertEq(bond, uint96(ANCHOR_BOND));
        assertEq(index, 0);
        assertEq(ackedMask, 0);
        assertEq(postedMask, 0);
        assertEq(state, uint8(IAstragal.AnchorState.Committed));
        assertEq(views.anchorAtIndex(r, 0), anchor);
        assertEq(views.anchorAtIndex(r, 1), address(0));
        assertFalse(views.anchorSettled(r, anchor));
        // Uncommitted anchor reads as all-zero.
        (bytes32 sc2,,,,,,, uint8 st2) = views.anchorOf(r, makeAddr("nobody"));
        assertEq(sc2, bytes32(0));
        assertEq(st2, uint8(IAstragal.AnchorState.None));
    }

    function testGuestAndShareViews() public {
        claimSeats(4);
        uint64 r = openRound();
        address anchor = makeAddr("viewsAnchor2");
        address anchor2 = makeAddr("viewsAnchor2b");
        address guest = makeAddr("viewsGuest2");
        Dealing memory d = commitAnchor(r, anchor, 2222, keccak256("views-seed-2"));
        Dealing memory d2 = commitAnchor(r, anchor2, 3333, keccak256("views-seed-2b"));
        bytes32 sc = commitGuest(r, guest, 1111);
        assertEq(views.guestCommitOf(r, guest), sc);
        assertFalse(views.guestRevealed(r, guest));
        (bool posted, uint256 y) = views.sharePosted(r, anchor, 1);
        assertFalse(posted);
        assertEq(y, 0);
        // Full round: guest reveals, both anchors certified, anchor 1
        // reveals; anchor 2 does NOT reveal, so its shares post in recon.
        {
            (uint64 openBlock,,,,) = views.timing(r);
            assertEq(openBlock, 100);
        }
        rollTo(100 + COMMIT);
        ackAll(r, 2);
        core.revealGuest(r, guest, 1111);
        assertTrue(views.guestRevealed(r, guest));
        rollTo(100 + COMMIT + ACKB);
        core.closeAcks(r);
        core.revealAnchor(r, anchor, d.secret, d.seed, shareCommitsArray(d));
        rollTo(100 + COMMIT + ACKB + REVEALB);
        // postShare for the unrevealed anchor 2 (seat 1 posts its share).
        core.postShare(r, anchor2, 1, d2.shares[0], shareCommitsArray(d2));
        (posted, y) = views.sharePosted(r, anchor2, 1);
        assertTrue(posted);
        assertEq(y, d2.shares[0]);
        (posted, y) = views.sharePosted(r, anchor2, 2);
        assertFalse(posted);
        assertEq(y, 0);
        // A revealed anchor can no longer post (state is Revealed, not Certified).
        vm.expectRevert(Astragal.NotCertified.selector);
        core.postShare(r, anchor, 1, d.shares[0], shareCommitsArray(d));
        // Finalize, then claimable + settled views.
        rollTo(100 + COMMIT + ACKB + REVEALB + RECONB);
        core.finalize(r);
        (bytes32 value, bool ready) = views.randomness(r);
        assertTrue(ready);
        assertEq(value, views.requireRandomness(r));
        assertTrue(views.isStrong(r));
        (uint8 ai, uint16 gi) = views.strength(r);
        assertEq(ai, 1);
        assertEq(gi, 1);
        assertEq(views.roundLength(), COMMIT + ACKB + REVEALB + RECONB);
        core.settleAnchor(r, anchor);
        assertTrue(views.anchorSettled(r, anchor));
        assertEq(views.claimable(anchor), ANCHOR_BOND);
        assertFalse(views.anchorSettled(r, anchor2));
    }

    function testDigestsMatchCoreAcceptance() public {
        // A digest from views must be exactly what the core verifies: every
        // commit below is signed over a views digest and the core accepts it.
        // (A mismatch would revert BadSignature on the first commit.)
        claimSeats(4);
        uint64 r = openRound();
        address anchor = makeAddr("viewsAnchor3");
        address guest = makeAddr("viewsGuest3");
        Dealing memory d = commitAnchor(r, anchor, 3333, keccak256("views-seed-3"));
        commitGuest(r, guest, 4444);
        // digestAck path: ack with a views digest, submitted by the test
        // contract (not the keeper) so the signature is checked.
        (,, uint64 ackEnd,,) = views.timing(r);
        rollTo(112);
        uint64 deadline = uint64(block.number) + 1000;
        bytes32 digest = views.digestAck(r, 1, keepers[1], 1, deadline);
        core.ack(r, 1, 1, deadline, mockSign(keepers[1], digest));
        assertEq(uint8(views.status(r)), uint8(IAstragal.Status.Open));
        rollTo(ackEnd);
        core.closeAcks(r);
    }
}
