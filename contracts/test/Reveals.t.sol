// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {AstragalTestBase} from "./base/AstragalTestBase.sol";
import {Astragal} from "../src/Astragal.sol";
import {IAstragal} from "../src/interfaces/IAstragal.sol";
import {Shamir} from "../src/libs/Shamir.sol";

/// @title RevealsTest
/// @notice Pins the reveal / postShare / reconstruct / settleApply /
///      withdraw guard reverts: every `revert` site on those paths is hit
///      from its failing side (the passing side is exercised by the
///      happy-path and fault-round tests in Astragal.t.sol).
contract RevealsTest is AstragalTestBase {
    address internal anchor = makeAddr("revealAnchor");
    address internal guest = makeAddr("revealGuest");

    /// @notice Round with one anchor committed + fully acked; returns
    ///      (round, dealing). Call closeAcks after rolling to ackEnd.
    function _committedRound() internal returns (uint64 r, Dealing memory d) {
        claimSeats(4);
        r = openRound();
        d = commitAnchor(r, anchor, 2222, keccak256("reveal-seed"));
    }

    function _postShares(uint64 r, address a, Dealing memory d, uint8[] memory seats) internal {
        bytes32[] memory sc = shareCommitsArray(d);
        for (uint256 i; i < seats.length; i++) {
            core.postShare(r, a, seats[i], d.shares[seats[i] - 1], sc);
        }
    }

    function _threeSeats() internal pure returns (uint8[] memory seats) {
        seats = new uint8[](3);
        seats[0] = 1;
        seats[1] = 2;
        seats[2] = 3;
    }

    // ---- ack ----

    function testAckExpired() public {
        (uint64 r,) = _committedRound();
        (, uint64 commitEnd,,,) = timingOf(r);
        rollTo(commitEnd);
        vm.prank(keepers[1]);
        vm.expectRevert(Astragal.Expired.selector);
        core.ack(r, 1, 1, uint64(block.number) - 1, "");
    }

    // ---- commitAnchor window (late commit) ----

    function testCommitAnchorWrongWindow() public {
        claimSeats(4);
        uint64 r = openRound();
        (, uint64 commitEnd,,,) = timingOf(r);
        rollTo(commitEnd);
        registerKey(anchor);
        Dealing memory d = makeDealing(r, anchor, 2222, keccak256("reveal-seed"));
        uint64 deadline = uint64(block.number) + 1000;
        bytes32 digest = views.digestAnchor(r, anchor, d.secretCommit, d.sharesRoot, d.envelopesRoot, anchor, deadline);
        vm.expectRevert(Astragal.WrongWindow.selector);
        core.commitAnchor{value: ANCHOR_BOND}(
            r, anchor, d.secretCommit, shareCommitsArray(d), d.envelopesRoot, anchor, deadline, mockSign(anchor, digest), d.envelopes
        );
    }

    // ---- revealGuest ----

    function testRevealGuestBadSecret() public {
        claimSeats(4);
        uint64 r = openRound();
        commitGuest(r, guest, 1111);
        (, uint64 commitEnd,,,) = timingOf(r);
        rollTo(commitEnd);
        vm.expectRevert(Astragal.BadSecret.selector);
        core.revealGuest(r, guest, Shamir.P);
    }

    // ---- revealAnchor ----

    function testRevealAnchorNotCertified() public {
        (uint64 r, Dealing memory d) = _committedRound();
        // Only one ack (A=4): the anchor ends Uncertified.
        (, uint64 commitEnd, uint64 ackEnd, uint64 revealEnd,) = timingOf(r);
        rollTo(commitEnd);
        vm.prank(keepers[1]);
        core.ack(r, 1, 1, uint64(block.number) + 1000, "");
        rollTo(ackEnd);
        core.closeAcks(r);
        rollTo(revealEnd - 1);
        vm.expectRevert(Astragal.NotCertified.selector);
        core.revealAnchor(r, anchor, d.secret, d.seed, shareCommitsArray(d));
    }

    function testRevealAnchorBadSecret() public {
        (uint64 r, Dealing memory d) = _committedRound();
        _ackAllAndClose(r);
        (,,, uint64 revealEnd,) = timingOf(r);
        rollTo(revealEnd - 1);
        vm.expectRevert(Astragal.BadSecret.selector);
        core.revealAnchor(r, anchor, Shamir.P, d.seed, shareCommitsArray(d));
    }

    function testRevealAnchorBadShareCommitsLength() public {
        (uint64 r, Dealing memory d) = _committedRound();
        _ackAllAndClose(r);
        (,,, uint64 revealEnd,) = timingOf(r);
        rollTo(revealEnd - 1);
        vm.expectRevert(Astragal.BadShareCommits.selector);
        core.revealAnchor(r, anchor, d.secret, d.seed, new bytes32[](0));
    }

    function testRevealAnchorBadShareCommitsRoot() public {
        (uint64 r, Dealing memory d) = _committedRound();
        _ackAllAndClose(r);
        (,,, uint64 revealEnd,) = timingOf(r);
        rollTo(revealEnd - 1);
        bytes32[] memory wrong = new bytes32[](N);
        vm.expectRevert(Astragal.BadShareCommits.selector);
        core.revealAnchor(r, anchor, d.secret, d.seed, wrong);
    }

    /// @notice Ack all seats in the ack window, then close acks (anchor
    ///      becomes Certified). Leaves the chain at ackEnd.
    function _ackAllAndClose(uint64 r) internal {
        (, uint64 commitEnd, uint64 ackEnd,,) = timingOf(r);
        rollTo(commitEnd);
        ackAll(r, 1);
        rollTo(ackEnd);
        core.closeAcks(r);
    }

    // ---- postShare ----

    function testPostShareWrongWindow() public {
        (uint64 r, Dealing memory d) = _committedRound();
        // Still in the commit window: the recon window has not opened.
        vm.expectRevert(Astragal.WrongWindow.selector);
        core.postShare(r, anchor, 1, d.shares[0], shareCommitsArray(d));
    }

    function testPostShareNotCertified() public {
        (uint64 r, Dealing memory d) = _committedRound();
        (, uint64 commitEnd, uint64 ackEnd, uint64 revealEnd,) = timingOf(r);
        rollTo(commitEnd);
        vm.prank(keepers[1]);
        core.ack(r, 1, 1, uint64(block.number) + 1000, "");
        rollTo(ackEnd);
        core.closeAcks(r);
        rollTo(revealEnd);
        vm.expectRevert(Astragal.NotCertified.selector);
        core.postShare(r, anchor, 1, d.shares[0], shareCommitsArray(d));
    }

    /// @notice Ack all seats in the ack window, close acks, and roll to
    ///      the recon window (postShare/reconstruct territory).
    function _certifiedAtRecon(uint64 r) internal {
        _ackAllAndClose(r);
        (,,, uint64 revealEnd,) = timingOf(r);
        rollTo(revealEnd);
    }

    function testPostShareUnknownSeat() public {
        (uint64 r, Dealing memory d) = _committedRound();
        _certifiedAtRecon(r);
        vm.expectRevert(Astragal.UnknownSeat.selector);
        core.postShare(r, anchor, 0, d.shares[0], shareCommitsArray(d));
    }

    function testPostShareBadShare() public {
        (uint64 r, Dealing memory d) = _committedRound();
        _certifiedAtRecon(r);
        vm.expectRevert(Astragal.BadShare.selector);
        core.postShare(r, anchor, 1, Shamir.P, shareCommitsArray(d));
    }

    function testPostShareBadShareCommitsLength() public {
        (uint64 r, Dealing memory d) = _committedRound();
        _certifiedAtRecon(r);
        vm.expectRevert(Astragal.BadShareCommits.selector);
        core.postShare(r, anchor, 1, d.shares[0], new bytes32[](0));
    }

    function testPostShareBadShareCommitsRoot() public {
        (uint64 r, Dealing memory d) = _committedRound();
        _certifiedAtRecon(r);
        vm.expectRevert(Astragal.BadShareCommits.selector);
        core.postShare(r, anchor, 1, d.shares[0], new bytes32[](N));
    }

    // ---- reconstruct ----

    function _postedThreeShares(uint64 r, Dealing memory d) internal {
        _ackAllAndClose(r);
        (,,, uint64 revealEnd,) = timingOf(r);
        rollTo(revealEnd);
        _postShares(r, anchor, d, _threeSeats());
    }

    function testReconstructUnknownSeat() public {
        (uint64 r, Dealing memory d) = _committedRound();
        _postedThreeShares(r, d);
        uint8[] memory bad = new uint8[](3);
        bad[0] = 1;
        bad[1] = 2;
        bad[2] = 6; // N = 5
        vm.expectRevert(Astragal.UnknownSeat.selector);
        core.reconstruct(r, anchor, bad, d.secret, shareCommitsArray(d));
    }

    function testReconstructNotPosted() public {
        (uint64 r, Dealing memory d) = _committedRound();
        _postedThreeShares(r, d);
        uint8[] memory unposted = new uint8[](3);
        unposted[0] = 1;
        unposted[1] = 2;
        unposted[2] = 4; // seats 1-3 posted; 4 not posted
        vm.expectRevert(Astragal.NotPosted.selector);
        core.reconstruct(r, anchor, unposted, d.secret, shareCommitsArray(d));
    }

    // ---- settleApply / withdraw ----

    function testSettleApplyNotSettlement() public {
        (uint64 r,) = _committedRound();
        vm.expectRevert(Astragal.NotSettlement.selector);
        core.settleApply(r, anchor, address(this), new address[](0), new uint256[](0), 0, 0, 0);
    }

    function testSettleApplyBadApply() public {
        (uint64 r,) = _committedRound();
        address[] memory accounts = new address[](1);
        accounts[0] = address(0xabc);
        uint256[] memory amounts = new uint256[](2);
        vm.prank(address(settlement));
        vm.expectRevert(Astragal.BadApply.selector);
        core.settleApply(r, anchor, address(this), accounts, amounts, 0, 0, 0);
    }

    function testWithdrawNothingToWithdraw() public {
        vm.expectRevert(Astragal.NothingToWithdraw.selector);
        core.withdraw();
    }

    // ---- revealAnchor: wrong secret (valid dealing, wrong preimage) ----

    function testRevealAnchorWrongSecret() public {
        (uint64 r, Dealing memory d) = _committedRound();
        _ackAllAndClose(r);
        (,,, uint64 revealEnd,) = timingOf(r);
        rollTo(revealEnd - 1);
        vm.expectRevert(Astragal.BadSecret.selector);
        core.revealAnchor(r, anchor, 3333, d.seed, shareCommitsArray(d));
    }

    // ---- postShare: same seat twice ----

    function testPostShareAlreadyCommitted() public {
        (uint64 r, Dealing memory d) = _committedRound();
        _certifiedAtRecon(r);
        _postShares(r, anchor, d, _threeSeats());
        vm.expectRevert(Astragal.AlreadyCommitted.selector);
        core.postShare(r, anchor, 1, d.shares[0], shareCommitsArray(d));
    }

    // ---- reconstruct: seat-count / share-commit guards ----

    function testReconstructBadSeats() public {
        (uint64 r, Dealing memory d) = _committedRound();
        _postedThreeShares(r, d);
        uint8[] memory one = new uint8[](1);
        one[0] = 1;
        vm.expectRevert(Astragal.BadSeats.selector);
        core.reconstruct(r, anchor, one, d.secret, shareCommitsArray(d));
    }

    function testReconstructBadShareCommitsLength() public {
        (uint64 r, Dealing memory d) = _committedRound();
        _postedThreeShares(r, d);
        vm.expectRevert(Astragal.BadShareCommits.selector);
        core.reconstruct(r, anchor, _threeSeats(), d.secret, new bytes32[](0));
    }

    function testReconstructBadShareCommitsRoot() public {
        (uint64 r, Dealing memory d) = _committedRound();
        _postedThreeShares(r, d);
        vm.expectRevert(Astragal.BadShareCommits.selector);
        core.reconstruct(r, anchor, _threeSeats(), d.secret, new bytes32[](N));
    }

    // ---- reconstruct: late paths (closed round) ----

    function testReconstructLateWrongWindow() public {
        // Anchor never acked → Uncertified → unresolved == 0 → the round
        // finalizes EARLY at revealEnd; reconstruct before reconEnd is too
        // early for a closed round.
        (uint64 r,) = _committedRound();
        (,,, uint64 revealEnd, uint64 reconEnd) = timingOf(r);
        rollTo(revealEnd);
        core.finalize(r);
        assertEq(uint8(views.status(r)), uint8(IAstragal.Status.Failed));
        assertLt(block.number, reconEnd);
        vm.expectRevert(Astragal.WrongWindow.selector);
        core.reconstruct(r, anchor, _threeSeats(), 2222, new bytes32[](N));
    }

    function testReconstructLate() public {
        // Certified anchor, shares posted, round finalized late (Failed, no
        // inclusions); reconstruct at reconEnd succeeds without touching the
        // (already fixed) round value.
        (uint64 r, Dealing memory d) = _committedRound();
        _postedThreeShares(r, d);
        (,,,, uint64 reconEnd) = timingOf(r);
        rollTo(reconEnd);
        core.finalize(r);
        assertEq(uint8(views.status(r)), uint8(IAstragal.Status.Failed));
        core.reconstruct(r, anchor, _threeSeats(), d.secret, shareCommitsArray(d));
        (,,,,,,, uint8 state) = views.anchorOf(r, anchor);
        assertEq(state, uint8(IAstragal.AnchorState.Reconstructed));
    }

    function testReconstructNotCertified() public {
        // Anchor never acked: _closeAcksLazy (inside reconstruct's window
        // gate) marks it Uncertified, so the state check fires.
        (uint64 r, Dealing memory d) = _committedRound();
        (,,, uint64 revealEnd,) = timingOf(r);
        rollTo(revealEnd);
        vm.expectRevert(Astragal.NotCertified.selector);
        core.reconstruct(r, anchor, _threeSeats(), d.secret, shareCommitsArray(d));
    }

    function testReconstructInconsistentDealing() public {
        // Posted shares interpolate to the true secret (2222); claiming
        // 9999 fails the interpolation check.
        (uint64 r, Dealing memory d) = _committedRound();
        _postedThreeShares(r, d);
        vm.expectRevert(Astragal.InconsistentDealing.selector);
        core.reconstruct(r, anchor, _threeSeats(), 9999, shareCommitsArray(d));
    }

    // ---- settleApply: second apply ----

    function testSettleApplyAlreadySettled() public {
        (uint64 r,) = _committedRound();
        address[] memory accounts = new address[](0);
        uint256[] memory amounts = new uint256[](0);
        vm.prank(address(settlement));
        core.settleApply(r, anchor, address(this), accounts, amounts, 0, 0, 5);
        vm.prank(address(settlement));
        vm.expectRevert(Astragal.AlreadySettled.selector);
        core.settleApply(r, anchor, address(this), accounts, amounts, 0, 0, 5);
    }

    // ---- withdraw: payout to a reverting receiver ----

    function testWithdrawTransferFailed() public {
        (uint64 r,) = _committedRound();
        RevertingReceiver recv = new RevertingReceiver(address(core));
        address[] memory accounts = new address[](1);
        accounts[0] = address(recv);
        uint256[] memory amounts = new uint256[](1);
        amounts[0] = 0.01 ether;
        vm.prank(address(settlement));
        core.settleApply(r, anchor, address(this), accounts, amounts, 0, 0, 5);
        vm.expectRevert(Astragal.TransferFailed.selector);
        recv.go();
    }

    // ---- withdraw: reentrant receiver hits the nonReentrant guard ----

    function testWithdrawReentrant() public {
        // The receiver reenters withdraw() from its receive(); the inner
        // call must hit the nonReentrant guard (Reentrant). The receiver
        // records the inner revert selector and returns normally, so the
        // legitimate outer payout still succeeds — the guard blocks the
        // reentrancy, not the payout. (A revert at the end of receive()
        // would roll the recording back, so the proof is the recorded
        // selector + the completed payout, not a TransferFailed.)
        (uint64 r,) = _committedRound();
        ReenteringReceiver recv = new ReenteringReceiver(address(core));
        address[] memory accounts = new address[](1);
        accounts[0] = address(recv);
        uint256[] memory amounts = new uint256[](1);
        amounts[0] = 0.01 ether;
        vm.prank(address(settlement));
        core.settleApply(r, anchor, address(this), accounts, amounts, 0, 0, 5);
        uint256 before = address(recv).balance;
        recv.go();
        assertEq(recv.innerRevert(), Astragal.Reentrant.selector);
        assertEq(address(recv).balance - before, 0.01 ether);
    }

    // ---- closeAcks: second call is a no-op ----

    function testCloseAcksTwice() public {
        (uint64 r,) = _committedRound();
        (, uint64 commitEnd, uint64 ackEnd,,) = timingOf(r);
        rollTo(commitEnd);
        ackAll(r, 1);
        rollTo(ackEnd);
        core.closeAcks(r);
        core.closeAcks(r); // early return, no revert
        (,,,,,,, uint8 state) = views.anchorOf(r, anchor);
        assertEq(state, uint8(IAstragal.AnchorState.Certified));
    }
}

/// @notice A withdraw caller whose receive() always reverts: the core's
///      payout call fails, so withdraw() must revert TransferFailed.
contract RevertingReceiver {
    Astragal internal immutable core;

    constructor(address coreAddr) {
        core = Astragal(coreAddr);
    }

    receive() external payable {
        revert("nope");
    }

    function go() external {
        core.withdraw();
    }
}

/// @notice A withdraw caller that reenters withdraw() from its receive():
///      the inner call must hit the nonReentrant guard. Records the inner
///      revert selector so the test can prove the guard (not a later check)
///      fired.
contract ReenteringReceiver {
    Astragal internal immutable core;
    bytes4 public innerRevert;

    constructor(address coreAddr) {
        core = Astragal(coreAddr);
    }

    receive() external payable {
        try core.withdraw() {} catch (bytes memory reason) {
            bytes4 sel;
            assembly ("memory-safe") {
                sel := mload(add(reason, 32))
            }
            innerRevert = sel;
        }
        // Return normally: the reentrant attempt was blocked by the guard,
        // the legitimate payout completes.
    }

    function go() external {
        core.withdraw();
    }
}
