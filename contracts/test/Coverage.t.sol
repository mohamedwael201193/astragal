// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {AstragalTestBase} from "./base/AstragalTestBase.sol";
import {Astragal} from "../src/Astragal.sol";
import {IAstragal} from "../src/interfaces/IAstragal.sol";
import {Domains} from "../src/libs/Domains.sol";

/// @title CoverageTest
/// @notice Closes the line/branch gaps the coverage run found (2026-11-29):
///      views never called by other tests, the constructor window guard,
///      postShare BadShare, reconstruct WrongWindow, and the Failed-round
///      full-refund settle branch. The remaining uncovered lines are
///      documented in docs/COVERAGE.md (defensive dead code + tool artifacts).
contract CoverageTest is AstragalTestBase {
    address internal anchorX;
    address internal guestG;

    function setUp() public override {
        super.setUp();
        anchorX = makeAddr("anchorX");
        guestG = makeAddr("guestG");
    }

    function testRoundLengthAndPrecompiles() public view {
        assertEq(views.roundLength(), COMMIT + ACKB + REVEALB + RECONB);
        // precompiles() reports the canonical addresses, not the mocks the
        // constructor was given (the mocks stand in for them at those slots).
        (address v, address k) = core.precompiles();
        assertEq(v, address(0x0000000000000000000000000000000000000a01));
        assertEq(k, address(0x0000000000000000000000000000000000000a02));
    }

    /// @notice Commit anchor + guest, ack, close acks; anchor Certified.
    ///      Ends at ackEnd (before the reveal window opens).
    function _certifiedAnchor() internal returns (uint64 r, Dealing memory d) {
        claimSeats(4);
        r = openRound();
        d = commitAnchor(r, anchorX, 2222, keccak256("coverage-seed"));
        commitGuest(r, guestG, 1111);
        (, uint64 commitEnd, uint64 ackEnd,,) = timingOf(r);
        rollTo(commitEnd);
        ackAll(r, 1);
        rollTo(ackEnd);
        core.closeAcks(r);
    }

    function testViews() public {
        (uint64 r, Dealing memory d) = _certifiedAnchor();
        assertEq(views.anchorAtIndex(r, 0), anchorX);
        assertEq(
            views.guestCommitOf(r, guestG),
            keccak256(abi.encode(Domains.DOM_SECRET, block.chainid, address(core), r, guestG, 1111))
        );
        (bool postedBefore, uint256 yBefore) = views.sharePosted(r, anchorX, 1);
        assertFalse(postedBefore);
        assertEq(yBefore, 0);
        (,,, uint64 revealEnd,) = timingOf(r);
        rollTo(revealEnd);
        bytes32[] memory sc = shareCommitsArray(d);
        core.postShare(r, anchorX, 1, d.shares[0], sc);
        (bool postedAfter, uint256 yAfter) = views.sharePosted(r, anchorX, 1);
        assertTrue(postedAfter);
        assertEq(yAfter, d.shares[0]);
    }

    function testConstructorZeroWindow() public {
        Astragal.Params memory p = Astragal.Params({
            verifyPc: address(verifyMock),
            keysPc: address(keysMock),
            registry: address(registry),
            settlement: address(settlement),
            n: N,
            t: T,
            a: A,
            commitBlocks: 0,
            ackBlocks: ACKB,
            revealBlocks: REVEALB,
            reconBlocks: RECONB,
            openGap: OPEN_GAP,
            anchorBond: ANCHOR_BOND,
            keeperSlash: KEEPER_SLASH,
            reconPenaltyBps: 1000,
            settlerBps: 1000,
            maxAnchors: 8,
            maxGuests: 16,
            maxEnvelopeBytes: 4096
        });
        vm.expectRevert(Astragal.WrongWindow.selector);
        new Astragal(p);
    }

    function testPostShareBadShare() public {
        (uint64 r, Dealing memory d) = _certifiedAnchor();
        (,,, uint64 revealEnd,) = timingOf(r);
        rollTo(revealEnd);
        bytes32[] memory sc = shareCommitsArray(d);
        vm.expectRevert(Astragal.BadShare.selector);
        core.postShare(r, anchorX, 1, d.shares[0] + 1, sc);
    }

    function testReconstructWrongWindow() public {
        (uint64 r, Dealing memory d) = _certifiedAnchor();
        uint8[] memory seats = new uint8[](3);
        seats[0] = 1;
        seats[1] = 2;
        seats[2] = 3;
        vm.expectRevert(Astragal.WrongWindow.selector);
        core.reconstruct(r, anchorX, seats, d.secret, shareCommitsArray(d));
    }

    /// @notice A Failed round refunds a committed (never certified) anchor
    ///      in full — the settle branch the other tests never hit.
    function testRoundFailedRefundsAnchorInFull() public {
        claimSeats(4);
        uint64 r = openRound();
        commitAnchor(r, anchorX, 2222, keccak256("coverage-seed"));
        commitGuest(r, guestG, 1111);
        (,,,, uint64 reconEnd) = timingOf(r);
        rollTo(reconEnd);
        core.finalize(r);
        assertEq(uint8(views.status(r)), uint8(IAstragal.Status.Failed));
        core.settleAnchor(r, anchorX);
        assertEq(views.claimable(anchorX), ANCHOR_BOND);
    }

    /// @notice Reconstruct on a Finalized round BEFORE reconEnd reverts
    ///      WrongWindow (the late-reconstruct gate's early side).
    function testReconstructFinalizedTooEarly() public {
        claimSeats(4);
        uint64 r = openRound();
        Dealing memory d = commitAnchor(r, anchorX, 2222, keccak256("coverage-seed"));
        commitGuest(r, guestG, 1111);
        (, uint64 commitEnd, uint64 ackEnd, uint64 revealEnd,) = timingOf(r);
        rollTo(commitEnd);
        ackAll(r, 1);
        core.revealGuest(r, guestG, 1111);
        rollTo(ackEnd);
        core.closeAcks(r);
        core.revealAnchor(r, anchorX, d.secret, d.seed, shareCommitsArray(d));
        rollTo(revealEnd);
        core.finalize(r);
        assertEq(uint8(views.status(r)), uint8(IAstragal.Status.Finalized));
        uint8[] memory seats = new uint8[](3);
        seats[0] = 1;
        seats[1] = 2;
        seats[2] = 3;
        vm.expectRevert(Astragal.WrongWindow.selector);
        core.reconstruct(r, anchorX, seats, d.secret, shareCommitsArray(d));
    }

    /// @notice An Uncertified anchor in a FINALIZED round is refunded in
    ///      full (the settle branch the failed-round test does not hit:
    ///      the Failed branch fires first when the round itself failed).
    function testUncertifiedRefundInFinalizedRound() public {
        claimSeats(4);
        address anchorY = makeAddr("anchorY");
        uint64 r = openRound();
        commitAnchor(r, anchorX, 2222, keccak256("coverage-seed-x"));
        Dealing memory dY = commitAnchor(r, anchorY, 3333, keccak256("coverage-seed-y"));
        commitGuest(r, guestG, 1111);
        (, uint64 commitEnd, uint64 ackEnd, uint64 revealEnd,) = timingOf(r);
        rollTo(commitEnd);
        // Ack ONLY Y (anchor index 1 -> mask bit 1); X stays uncertified.
        for (uint8 seat = 1; seat <= N; seat++) {
            if (keepers[seat] == address(0)) continue;
            uint64 deadline = uint64(block.number) + 1000;
            bytes32 digest = views.digestAck(r, seat, keepers[seat], 2, deadline);
            vm.prank(keepers[seat]);
            core.ack(r, seat, 2, deadline, mockSign(keepers[seat], digest));
        }
        core.revealGuest(r, guestG, 1111);
        rollTo(ackEnd);
        core.closeAcks(r);
        core.revealAnchor(r, anchorY, dY.secret, dY.seed, shareCommitsArray(dY));
        rollTo(revealEnd);
        core.finalize(r);
        assertEq(uint8(views.status(r)), uint8(IAstragal.Status.Finalized));
        core.settleAnchor(r, anchorX);
        assertEq(views.claimable(anchorX), ANCHOR_BOND);
    }
}
