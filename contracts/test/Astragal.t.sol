// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {Astragal} from "../src/Astragal.sol";
import {AstragalSettlement} from "../src/AstragalSettlement.sol";
import {KeeperRegistry} from "../src/KeeperRegistry.sol";
import {PqBase} from "../src/PqBase.sol";
import {Domains} from "../src/libs/Domains.sol";
import {Shamir} from "../src/libs/Shamir.sol";
import {IAstragal} from "../src/interfaces/IAstragal.sol";
import {AstragalTestBase} from "./base/AstragalTestBase.sol";

/// @title AstragalTest
/// @notice Core round-lifecycle tests: happy path, reconstruction, fraud,
///      uncertified refund, recon-failure slashing, windows, signatures,
///      bonds and settlement accounting (Spec 2.5, 2.8, 2.9).
contract AstragalTest is AstragalTestBase {
    address internal constant DEAD = 0x000000000000000000000000000000000000dEaD;

    address internal guest;
    address internal anchor;

    function setUp() public override {
        super.setUp();
        claimSeats(4);
        guest = makeAddr("guest1");
        anchor = makeAddr("anchor1");
    }

    // ---- helpers ----

    /// @notice Open a round and drive it to ackEnd with 1 guest + 1 anchor committed.
    function _setupCommittedRound() internal returns (uint64 r, Dealing memory d, uint256 guestSecret) {
        r = openRound();
        guestSecret = 1111;
        commitGuest(r, guest, guestSecret);
        d = commitAnchor(r, anchor, 2222, keccak256("seed-1"));
        (, uint64 ce,,,) = timingOf(r);
        rollTo(ce); // commitEnd: ack window opens
        ackAll(r, 1);
    }

    /// @notice Anchor digest for a dealing + envelope root (keeps call sites small).
    function _anchorDigest(uint64 r, address a, Dealing memory d, bytes32 envRoot, uint64 deadline)
        internal
        view
        returns (bytes32)
    {
        return views.digestAnchor(r, a, d.secretCommit, d.sharesRoot, envRoot, a, deadline);
    }

    /// @notice Signature for an anchor commit with caller-supplied envelopes + root.
    function _envelopeSig(uint64 r, address a, Dealing memory d, bytes32 envRoot) internal view returns (bytes memory) {
        return mockSign(a, _anchorDigest(r, a, d, envRoot, uint64(block.number) + 1000));
    }

    /// @notice Commit an anchor with caller-supplied envelopes + root + value + sig.
    ///      The sig is passed in (not built here) so a caller can set
    ///      vm.expectRevert AFTER the digest view call and before this call.
    function _commitWithEnvelopes(
        uint64 r,
        address a,
        Dealing memory d,
        bytes[] memory envelopes,
        bytes32 envRoot,
        uint256 value,
        bytes memory sig
    ) internal {
        core.commitAnchor{value: value}(
            r, a, d.secretCommit, shareCommitsArray(d), envRoot, a, uint64(block.number) + 1000, sig, envelopes
        );
    }

    /// @notice Commit an anchor whose shares interpolate to s1 while its
    ///      secretCommit commits to s2 (inconsistent dealing, for the fraud test).
    function _commitFraudAnchor(uint64 r, address a, uint256 s1, uint256 s2, bytes32 seed)
        internal
        returns (Dealing memory d)
    {
        registerKey(a);
        d = makeDealing(r, a, s1, seed);
        d.secretCommit = keccak256(abi.encode(Domains.DOM_SECRET, block.chainid, address(core), r, a, s2));
        _commitWithEnvelopes(r, a, d, d.envelopes, d.envelopesRoot, ANCHOR_BOND, _envelopeSig(r, a, d, d.envelopesRoot));
    }

    /// @notice Assert the finalized round value equals the recomputed value
    ///      from one anchor secret + one guest secret.
    function _assertMixedValue(uint64 r, address a, uint256 aSecret, address g, uint256 gSecret) internal view {
        (bytes32 value,) = views.randomness(r);
        address[] memory aDealers = new address[](1);
        aDealers[0] = a;
        uint256[] memory aSecrets = new uint256[](1);
        aSecrets[0] = aSecret;
        address[] memory gDealers = new address[](1);
        gDealers[0] = g;
        uint256[] memory gSecrets = new uint256[](1);
        gSecrets[0] = gSecret;
        assertEq(value, expectedValueMixed(r, aDealers, aSecrets, gDealers, gSecrets));
    }

    function _postShares(uint64 r, address a, Dealing memory d, uint8[] memory seats) internal {
        bytes32[] memory sc = shareCommitsArray(d);
        for (uint256 i; i < seats.length; i++) {
            core.postShare(r, a, seats[i], d.shares[seats[i] - 1], sc);
        }
    }

    // ---- round view + open guards ----

    /// @notice Read one 32-byte word of the round() ABI return via staticcall.
    ///      A 13-value Solidity destructure overflows the legacy codegen stack
    ///      (the 13-return ABI decoder is 1 slot too deep), so the assembly
    ///      view is checked word by word instead. Words are in round() order.
    function _roundWord(uint64 r, uint256 i) internal view returns (bytes32 v) {
        (bool ok, bytes memory data) = address(views).staticcall(abi.encodeWithSelector(views.round.selector, r));
        assertTrue(ok);
        assembly {
            v := mload(add(add(data, 32), mul(i, 32)))
        }
    }

    function testRoundViewMatchesTiming() public {
        uint64 r = openRound();
        // Cross-check against timing(): openBlock must be 100 and the round Open.
        (uint64 openBlock,,,,) = views.timing(r);
        assertEq(openBlock, 100);
        assertEq(uint256(_roundWord(r, 0)), 100); // openBlock
        assertEq(uint256(_roundWord(r, 1)), 0); // epoch
        assertEq(uint256(_roundWord(r, 2)), uint8(IAstragal.Status.Open)); // status
        assertEq(uint256(_roundWord(r, 3)), 0); // anchorCount
        assertEq(uint256(_roundWord(r, 4)), 0); // guestCount
        assertEq(uint256(_roundWord(r, 5)), 0); // anchorsIncluded
        assertEq(uint256(_roundWord(r, 6)), 0); // guestsIncluded
        assertEq(uint256(_roundWord(r, 7)), 0); // unresolved
        assertEq(uint256(_roundWord(r, 8)), 0); // acksClosed
        assertEq(uint256(_roundWord(r, 9)), 0); // ackSeats
        assertEq(uint256(_roundWord(r, 10)), 0); // certifiedMask
        assertEq(_roundWord(r, 11), bytes32(0)); // acc
        assertEq(_roundWord(r, 12), bytes32(0)); // value
    }

    function testOpenRoundTooSoon() public {
        openRound();
        vm.expectRevert(Astragal.TooSoon.selector);
        core.openRound();
        rollTo(104);
        openRound();
    }

    function testOpenRoundEpochEnding() public {
        openRound(); // at 100, ends 136 <= 301
        rollTo(270); // 270 + 36 = 306 > epochEnd 301
        vm.expectRevert(Astragal.EpochEnding.selector);
        core.openRound();
    }

    function testOpenRoundCommitteeNotReady() public {
        // Fresh registry+core with no seats claimed.
        MockPqFresh memory m = _deployFresh();
        vm.expectRevert(Astragal.CommitteeNotReady.selector);
        m.core.openRound();
    }

    struct MockPqFresh {
        Astragal core;
    }

    function _deployFresh() internal returns (MockPqFresh memory m) {
        // New mocks so the fresh core is independent of the suite's committee.
        MockPq2 memory mocks = _deployMocks();
        address predicted = vm.computeCreateAddress(address(this), vm.getNonce(address(this)) + 2);
        KeeperRegistry reg = new KeeperRegistry(
            address(mocks.verify), address(mocks.keys), predicted, N, T, A, 1, 300, KEEPER_BOND, 1000
        );
        AstragalSettlement freshSettlement = new AstragalSettlement(predicted, address(reg), T, N, 1000, 1000);
        m.core = new Astragal(
            Astragal.Params({
                verifyPc: address(mocks.verify),
                keysPc: address(mocks.keys),
                registry: address(reg),
                settlement: address(freshSettlement),
                n: N,
                t: T,
                a: A,
                commitBlocks: COMMIT,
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
            })
        );
    }

    struct MockPq2 {
        address verify;
        address keys;
    }

    function _deployMocks() internal returns (MockPq2 memory mocks) {
        // Inline deployment without importing MockPq again (already imported via base).
        mocks.verify = address(new MockPqForTest());
        mocks.keys = address(new MockPqForTest());
    }

    // ---- happy path ----

    function testHappyPath() public {
        (uint64 r, Dealing memory d, uint256 guestSecret) = _setupCommittedRound();
        (,, uint64 ackEnd, uint64 revealEnd, uint64 reconEnd) = timingOf(r);
        // Guest reveals in [commitEnd, ackEnd).
        core.revealGuest(r, guest, guestSecret);
        // Anchor reveals in [ackEnd, revealEnd).
        rollTo(ackEnd);
        core.closeAcks(r);
        core.revealAnchor(r, anchor, d.secret, d.seed, shareCommitsArray(d));
        // Finalize as soon as revealEnd passes (unresolved == 0).
        rollTo(revealEnd);
        core.finalize(r);
        assertEq(uint8(views.status(r)), uint8(IAstragal.Status.Finalized));
        assertTrue(views.isStrong(r));
        (uint8 ai, uint16 gi) = views.strength(r);
        assertEq(ai, 1);
        assertEq(gi, 1);
        (, bool ready) = views.randomness(r);
        assertTrue(ready);
        _assertMixedValue(r, anchor, d.secret, guest, guestSecret);
        // derive() matches a manual computation.
        (bytes32 value,) = views.randomness(r);
        bytes32 derived = views.derive(r, address(0x1234), bytes32(uint256(7)));
        assertEq(derived, keccak256(abi.encode(Domains.DOM_DERIVE, value, address(0x1234), bytes32(uint256(7)))));
        // Settle: full bond refund, pull-withdraw works.
        rollTo(reconEnd);
        core.settleAnchor(r, anchor);
        assertEq(views.claimable(anchor), ANCHOR_BOND);
        vm.prank(anchor);
        core.withdraw();
        assertEq(anchor.balance, ANCHOR_BOND);
    }

    function testGuestOnlyRoundNotStrong() public {
        uint64 r = openRound();
        commitGuest(r, guest, 5555);
        (,, uint64 ackEnd, uint64 revealEnd,) = timingOf(r);
        rollTo(ackEnd - 1);
        core.revealGuest(r, guest, 5555);
        rollTo(revealEnd);
        core.finalize(r);
        assertEq(uint8(views.status(r)), uint8(IAstragal.Status.Finalized));
        assertFalse(views.isStrong(r));
        (uint8 ai, uint16 gi) = views.strength(r);
        assertEq(ai, 0);
        assertEq(gi, 1);
    }

    function testRoundFailsWithNoContributors() public {
        uint64 r = openRound();
        (,,,, uint64 reconEnd) = timingOf(r);
        rollTo(reconEnd);
        core.finalize(r);
        assertEq(uint8(views.status(r)), uint8(IAstragal.Status.Failed));
        (, bool ready) = views.randomness(r);
        assertFalse(ready);
        vm.expectRevert(Astragal.NotReady.selector);
        views.requireRandomness(r);
        vm.expectRevert(Astragal.NotReady.selector);
        views.derive(r, address(this), bytes32(0));
    }

    // ---- reconstruction / fraud / uncertified / slash ----

    function testAnchorAbortReconstruction() public {
        (uint64 r, Dealing memory d,) = _setupCommittedRound();
        (,, uint64 ackEnd, uint64 revealEnd, uint64 reconEnd) = timingOf(r);
        rollTo(ackEnd);
        core.closeAcks(r);
        // Anchor never reveals. Three keepers post shares in the recon window.
        rollTo(revealEnd);
        uint8[] memory seats = new uint8[](3);
        seats[0] = 1;
        seats[1] = 2;
        seats[2] = 3;
        _postShares(r, anchor, d, seats);
        core.reconstruct(r, anchor, seats, d.secret, shareCommitsArray(d));
        core.finalize(r);
        assertTrue(views.isStrong(r));
        (bytes32 value,) = views.randomness(r);
        address[] memory aDealers = new address[](1);
        aDealers[0] = anchor;
        uint256[] memory aSecrets = new uint256[](1);
        aSecrets[0] = d.secret;
        assertEq(value, expectedValue(r, aDealers, aSecrets));
        // (kept inline: only one dealer pair is live here)
        // Settle: 10% penalty split equally among the 3 posting keepers.
        rollTo(reconEnd);
        uint256 penalty = ANCHOR_BOND / 10;
        core.settleAnchor(r, anchor);
        assertEq(views.claimable(anchor), ANCHOR_BOND - penalty);
        for (uint8 seat = 1; seat <= 3; seat++) {
            assertEq(views.claimable(keepers[seat]), penalty / 3);
        }
        assertEq(views.claimable(keepers[4]), 0);
    }

    function testDealingFraudProven() public {
        uint64 r = openRound();
        // Shares from secret s1, but the secretCommit commits to s2 != s1.
        Dealing memory d = _commitFraudAnchor(r, anchor, 3333, 4444, keccak256("fraud-seed"));
        (,, uint64 ackEnd, uint64 revealEnd, uint64 reconEnd) = timingOf(r);
        (, uint64 ce,,,) = timingOf(r);
        rollTo(ce);
        ackAll(r, 1);
        rollTo(ackEnd);
        core.closeAcks(r);
        rollTo(revealEnd);
        uint8[] memory seats = new uint8[](3);
        seats[0] = 1;
        seats[1] = 2;
        seats[2] = 3;
        _postShares(r, anchor, d, seats);
        // Interpolation yields s1, which is NOT the committed secret -> Fraud.
        core.reconstruct(r, anchor, seats, 3333, shareCommitsArray(d));
        (,,,,,,, uint8 state) = views.anchorOf(r, anchor);
        assertEq(state, uint8(IAstragal.AnchorState.Fraud));
        core.finalize(r);
        assertEq(uint8(views.status(r)), uint8(IAstragal.Status.Failed));
        // Settle: full forfeit, 10% to the settler, 90% burned to DEAD.
        uint256 deadBefore = DEAD.balance;
        rollTo(reconEnd);
        core.settleAnchor(r, anchor);
        assertEq(views.claimable(address(this)), ANCHOR_BOND / 10);
        assertEq(DEAD.balance - deadBefore, ANCHOR_BOND - ANCHOR_BOND / 10);
        assertEq(views.claimable(anchor), 0);
    }

    function testUncertifiedRefund() public {
        uint64 r = openRound();
        commitGuest(r, guest, 1111);
        commitAnchor(r, anchor, 2222, keccak256("seed-1"));
        (, uint64 ce, uint64 ae,,) = timingOf(r);
        rollTo(ce);
        // Only 2 of 4 keepers ack (< A = 4): anchor stays uncertified.
        for (uint8 seat = 1; seat <= 2; seat++) {
            uint64 deadline = uint64(block.number) + 1000;
            bytes32 digest = views.digestAck(r, seat, keepers[seat], 1, deadline);
            vm.prank(keepers[seat]);
            core.ack(r, seat, 1, deadline, mockSign(keepers[seat], digest));
        }
        rollTo(ae);
        core.closeAcks(r);
        (, bytes32 sharesRoot,,,,,, uint8 state) = views.anchorOf(r, anchor);
        sharesRoot;
        assertEq(state, uint8(IAstragal.AnchorState.Uncertified));
        // Reveal is forbidden for uncertified anchors.
        vm.expectRevert(Astragal.NotCertified.selector);
        core.revealAnchor(r, anchor, 2222, keccak256("seed-1"), new bytes32[](0));
        // Guest never reveals; round finalizes with nothing included (Failed).
        // The uncertified anchor bond is refunded in full at settle.
        (,,, uint64 revealEnd, uint64 reconEnd) = timingOf(r);
        rollTo(revealEnd);
        core.finalize(r);
        rollTo(reconEnd);
        core.settleAnchor(r, anchor);
        assertEq(views.claimable(anchor), ANCHOR_BOND);
    }

    function testReconFailedSlashesWithholders() public {
        (uint64 r, Dealing memory d,) = _setupCommittedRound();
        (,, uint64 ackEnd, uint64 revealEnd, uint64 reconEnd) = timingOf(r);
        rollTo(ackEnd);
        core.closeAcks(r);
        rollTo(revealEnd);
        // Only 2 of the 4 ackers post (< T = 3): reconstruction impossible.
        uint8[] memory seats = new uint8[](2);
        seats[0] = 1;
        seats[1] = 2;
        _postShares(r, anchor, d, seats);
        rollTo(reconEnd);
        core.finalize(r);
        assertEq(uint8(views.status(r)), uint8(IAstragal.Status.Failed));
        core.settleAnchor(r, anchor);
        // Anchor forfeits everything (10% to settler, 90% burned).
        assertEq(views.claimable(address(this)), ANCHOR_BOND / 10);
        assertEq(views.claimable(anchor), 0);
        // Withholding ackers (seats 3, 4) each slashed KEEPER_SLASH.
        for (uint8 seat = 3; seat <= 4; seat++) {
            (,,, uint96 bond,,,) = registry.seatInfo(seat);
            assertEq(bond, KEEPER_BOND - KEEPER_SLASH);
        }
        // Posters (seats 1, 2) keep their full bond.
        for (uint8 seat = 1; seat <= 2; seat++) {
            (,,, uint96 bond,,,) = registry.seatInfo(seat);
            assertEq(bond, KEEPER_BOND);
        }
        // Settler also earned 10% of each slash via the registry.
        assertEq(registry.claimable(address(this)), (KEEPER_SLASH / 10) * 2);
    }

    function testReconstructFirstGuard() public {
        (uint64 r, Dealing memory d,) = _setupCommittedRound();
        (,, uint64 ackEnd, uint64 revealEnd, uint64 reconEnd) = timingOf(r);
        rollTo(ackEnd);
        core.closeAcks(r);
        rollTo(revealEnd);
        uint8[] memory seats = new uint8[](3);
        seats[0] = 1;
        seats[1] = 2;
        seats[2] = 3;
        _postShares(r, anchor, d, seats);
        rollTo(reconEnd);
        vm.expectRevert(Astragal.ReconstructFirst.selector);
        core.settleAnchor(r, anchor);
        // Finalize (round Failed: no terms included), then the LATE reconstruct
        // unblocks settle. Failed round refunds a reconstructed anchor in full
        // (SPEC 2.8: "round Failed before reveals | refund b").
        core.finalize(r);
        assertEq(uint8(views.status(r)), uint8(IAstragal.Status.Failed));
        core.reconstruct(r, anchor, seats, d.secret, shareCommitsArray(d));
        core.settleAnchor(r, anchor);
        assertEq(views.claimable(anchor), ANCHOR_BOND);
    }

    function testLateReconstructAfterFinalize() public {
        (uint64 r, Dealing memory d,) = _setupCommittedRound();
        (,, uint64 ackEnd, uint64 revealEnd, uint64 reconEnd) = timingOf(r);
        rollTo(ackEnd);
        core.closeAcks(r);
        rollTo(revealEnd);
        uint8[] memory seats = new uint8[](3);
        seats[0] = 1;
        seats[1] = 2;
        seats[2] = 3;
        _postShares(r, anchor, d, seats);
        rollTo(reconEnd);
        // Finalize with the anchor unresolved: round Failed (no included terms).
        core.finalize(r);
        assertEq(uint8(views.status(r)), uint8(IAstragal.Status.Failed));
        // Late reconstruct still resolves the anchor for settlement (no inclusion).
        // Failed round refunds it in FULL (SPEC 2.8); the 10% penalty split
        // applies to reconstructed anchors of Finalized rounds only.
        core.reconstruct(r, anchor, seats, d.secret, shareCommitsArray(d));
        core.settleAnchor(r, anchor);
        assertEq(views.claimable(anchor), ANCHOR_BOND);
    }

    // ---- windows / signatures / validation ----

    function testWindowViolations() public {
        uint64 r = openRound();
        (, uint64 ce, uint64 ae, uint64 re, uint64 rc) = timingOf(r);
        // commitGuest after commitEnd.
        rollTo(ce);
        registerKey(guest);
        bytes32 sc = keccak256(abi.encode(Domains.DOM_SECRET, block.chainid, address(core), r, guest, 999));
        vm.expectRevert(Astragal.WrongWindow.selector);
        core.commitGuest(r, guest, sc, uint64(block.number) + 100, mockSign(guest, bytes32(0)));
        // ack before commitEnd on a fresh round.
        rollTo(200);
        uint64 r2 = openRound();
        vm.expectRevert(Astragal.WrongWindow.selector);
        core.ack(r2, 1, 0, uint64(block.number) + 100, new bytes(0));
        // Commit on r2, then exercise the later windows.
        commitGuest(r2, guest, 1111);
        Dealing memory d = commitAnchor(r2, anchor, 2222, keccak256("seed-1"));
        (, uint64 ce2, uint64 ae2, uint64 re2,) = timingOf(r2);
        rollTo(ce2);
        ackAll(r2, 1);
        // revealAnchor before ackEnd.
        vm.expectRevert(Astragal.WrongWindow.selector);
        core.revealAnchor(r2, anchor, 2222, keccak256("seed-1"), new bytes32[](0));
        // postShare before revealEnd.
        vm.expectRevert(Astragal.WrongWindow.selector);
        core.postShare(r2, anchor, 1, 1, new bytes32[](0));
        // finalize before revealEnd.
        vm.expectRevert(Astragal.NotReady.selector);
        core.finalize(r2);
        // closeAcks before ackEnd.
        vm.expectRevert(Astragal.WrongWindow.selector);
        core.closeAcks(r2);
        // reconstruct before revealEnd.
        vm.expectRevert(Astragal.WrongWindow.selector);
        core.reconstruct(r2, anchor, new uint8[](0), 2222, new bytes32[](0));
        ae;
        re;
        rc;
        ae2;
        re2;
        d;
    }

    function testBadSignatureAndExpiry() public {
        uint64 r = openRound();
        registerKey(guest);
        bytes32 sc = keccak256(abi.encode(Domains.DOM_SECRET, block.chainid, address(core), r, guest, 777));
        uint64 deadline = uint64(block.number) + 1000;
        // Signature over a DIFFERENT round's digest.
        bytes32 wrongDigest = views.digestGuest(r + 1, guest, sc, deadline);
        vm.expectRevert(PqBase.BadSignature.selector);
        core.commitGuest(r, guest, sc, deadline, mockSign(guest, wrongDigest));
        // Expired deadline.
        bytes32 digest = views.digestGuest(r, guest, sc, uint64(block.number));
        rollTo(uint64(block.number) + 1);
        vm.expectRevert(Astragal.Expired.selector);
        core.commitGuest(r, guest, sc, uint64(block.number) - 1, mockSign(guest, digest));
        // Unregistered key.
        address stranger = makeAddr("stranger");
        bytes32 sc2 = keccak256(abi.encode(Domains.DOM_SECRET, block.chainid, address(core), r, stranger, 888));
        bytes32 d2 = views.digestGuest(r, stranger, sc2, uint64(block.number) + 100);
        vm.expectRevert(PqBase.NotRegistered.selector);
        core.commitGuest(r, stranger, sc2, uint64(block.number) + 100, mockSign(stranger, d2));
    }

    function testDoubleCommitAndDoubleReveal() public {
        uint64 r = openRound();
        commitGuest(r, guest, 1111);
        registerKey(guest);
        bytes32 sc = keccak256(abi.encode(Domains.DOM_SECRET, block.chainid, address(core), r, guest, 1111));
        uint64 deadline = uint64(block.number) + 1000;
        bytes32 digest = views.digestGuest(r, guest, sc, deadline);
        vm.expectRevert(Astragal.AlreadyCommitted.selector);
        core.commitGuest(r, guest, sc, deadline, mockSign(guest, digest));
        commitAnchor(r, anchor, 2222, keccak256("seed-1"));
        vm.expectRevert(Astragal.AlreadyCommitted.selector);
        core.commitAnchor{value: ANCHOR_BOND}(
            r, anchor, sc, new bytes32[](0), bytes32(0), anchor, deadline, new bytes(0), new bytes[](0)
        );
        // Second guest commits while the commit window is still open.
        address guest3 = makeAddr("guest3");
        commitGuest(r, guest3, 2222);
        (, uint64 ce, uint64 ae,,) = timingOf(r);
        rollTo(ce);
        ackAll(r, 1);
        core.revealGuest(r, guest, 1111);
        vm.expectRevert(Astragal.AlreadyRevealed.selector);
        core.revealGuest(r, guest, 1111);
        // Uncommitted guest.
        vm.expectRevert(Astragal.UnknownRound.selector);
        core.revealGuest(r, makeAddr("guest2"), 1111);
        // Wrong secret for a committed guest.
        vm.expectRevert(Astragal.BadSecret.selector);
        core.revealGuest(r, guest3, 1111);
        ae;
    }

    function testAckValidation() public {
        uint64 r = openRound();
        commitAnchor(r, anchor, 2222, keccak256("seed-1"));
        (, uint64 ce,,,) = timingOf(r);
        rollTo(ce);
        uint64 deadline = uint64(block.number) + 1000;
        // Mask bit beyond the anchor count.
        bytes32 digest = views.digestAck(r, 1, keepers[1], 2, deadline);
        vm.prank(keepers[1]);
        vm.expectRevert(Astragal.BadMask.selector);
        core.ack(r, 1, 2, deadline, mockSign(keepers[1], digest));
        // Double ack by the same seat.
        bytes32 d2 = views.digestAck(r, 1, keepers[1], 1, deadline);
        vm.prank(keepers[1]);
        core.ack(r, 1, 1, deadline, mockSign(keepers[1], d2));
        vm.prank(keepers[1]);
        vm.expectRevert(Astragal.AlreadyAcked.selector);
        core.ack(r, 1, 1, deadline, mockSign(keepers[1], d2));
        // Unknown seat (seat 5 unclaimed).
        vm.expectRevert(Astragal.UnknownSeat.selector);
        core.ack(r, 5, 0, deadline, new bytes(0));
    }

    function testRevealInconsistentDealingReverts() public {
        (uint64 r, Dealing memory d,) = _setupCommittedRound();
        (,, uint64 ackEnd,,) = timingOf(r);
        rollTo(ackEnd);
        core.closeAcks(r);
        vm.expectRevert(Astragal.InconsistentDealing.selector);
        core.revealAnchor(r, anchor, d.secret, keccak256("other-seed"), shareCommitsArray(d));
    }

    function testBondUnits() public {
        uint64 r = openRound();
        registerKey(anchor);
        Dealing memory d = makeDealing(r, anchor, 2222, keccak256("seed-1"));
        // uqor confusion: 20_000_000 wei is 0.00000002 QOR, not the 0.02 QOR bond.
        bytes memory sig = _envelopeSig(r, anchor, d, d.envelopesRoot);
        vm.expectRevert(Astragal.WrongBond.selector);
        _commitWithEnvelopes(r, anchor, d, d.envelopes, d.envelopesRoot, 20_000_000, sig);
        vm.expectRevert(Astragal.WrongBond.selector);
        _commitWithEnvelopes(r, anchor, d, d.envelopes, d.envelopesRoot, ANCHOR_BOND - 1, sig);
    }

    function testEnvelopeValidation() public {
        uint64 r = openRound();
        registerKey(anchor);
        Dealing memory d = makeDealing(r, anchor, 2222, keccak256("seed-1"));
        // Envelope over the cap on an occupied seat.
        bytes[] memory big = new bytes[](N);
        for (uint256 i; i < N; i++) {
            big[i] = d.envelopes[i];
        }
        big[0] = new bytes(4097);
        bytes32[] memory hashes = new bytes32[](N);
        for (uint256 i; i < N; i++) {
            hashes[i] = keccak256(big[i]);
        }
        bytes32 bigRoot = keccak256(abi.encodePacked(hashes));
        bytes memory sigBig = _envelopeSig(r, anchor, d, bigRoot);
        vm.expectRevert(Astragal.BadEnvelopeSize.selector);
        _commitWithEnvelopes(r, anchor, d, big, bigRoot, ANCHOR_BOND, sigBig);
        // Non-empty envelope for the empty seat 5.
        bytes[] memory wrong = new bytes[](N);
        for (uint256 i; i < N; i++) {
            wrong[i] = d.envelopes[i];
        }
        wrong[4] = new bytes(10);
        bytes32[] memory hashes2 = new bytes32[](N);
        for (uint256 i; i < N; i++) {
            hashes2[i] = keccak256(wrong[i]);
        }
        bytes32 wrongRoot = keccak256(abi.encodePacked(hashes2));
        bytes memory sigWrong = _envelopeSig(r, anchor, d, wrongRoot);
        vm.expectRevert(Astragal.BadEnvelopes.selector);
        _commitWithEnvelopes(r, anchor, d, wrong, wrongRoot, ANCHOR_BOND, sigWrong);
        // Wrong envelopesRoot.
        bytes memory sigBadRoot = _envelopeSig(r, anchor, d, bytes32(uint256(1)));
        vm.expectRevert(Astragal.BadEnvelopeRoot.selector);
        _commitWithEnvelopes(r, anchor, d, d.envelopes, bytes32(uint256(1)), ANCHOR_BOND, sigBadRoot);
    }

    // ---- settle / accounting ----

    function testSettleGuards() public {
        (uint64 r, Dealing memory d,) = _setupCommittedRound();
        (,, uint64 ackEnd, uint64 revealEnd, uint64 reconEnd) = timingOf(r);
        rollTo(ackEnd);
        core.closeAcks(r);
        core.revealAnchor(r, anchor, d.secret, d.seed, shareCommitsArray(d));
        rollTo(revealEnd);
        // Settle before reconEnd reverts (round still Open).
        vm.expectRevert(Astragal.NotReady.selector);
        core.settleAnchor(r, anchor);
        rollTo(reconEnd);
        core.settleAnchor(r, anchor);
        vm.expectRevert(Astragal.AlreadySettled.selector);
        core.settleAnchor(r, anchor);
        // Unknown anchor.
        vm.expectRevert(Astragal.UnknownRound.selector);
        core.settleAnchor(r, makeAddr("nobody"));
    }

    function testOpenRoundForAndDerive() public {
        uint64 r = openRound();
        // 12 blocks of commit lead at open; minLead 5 qualifies, 13 does not.
        assertEq(views.openRoundFor(5), r);
        assertEq(views.openRoundFor(13), 0);
        (, uint64 ce,,,) = timingOf(r);
        rollTo(ce - 5);
        assertEq(views.openRoundFor(5), r);
        assertEq(views.openRoundFor(6), 0);
        vm.expectRevert(Astragal.NotReady.selector);
        views.derive(r, address(this), bytes32(0));
    }

    function testFullAccountingDrainsToZero() public {
        (uint64 r, Dealing memory d, uint256 guestSecret) = _setupCommittedRound();
        (,, uint64 ackEnd, uint64 revealEnd, uint64 reconEnd) = timingOf(r);
        rollTo(ackEnd - 1);
        core.revealGuest(r, guest, guestSecret);
        rollTo(ackEnd);
        core.closeAcks(r);
        core.revealAnchor(r, anchor, d.secret, d.seed, shareCommitsArray(d));
        rollTo(revealEnd);
        core.finalize(r);
        rollTo(reconEnd);
        core.settleAnchor(r, anchor);
        // Anchor withdraws its full refund; nothing else is claimable.
        vm.prank(anchor);
        core.withdraw();
        assertEq(address(core).balance, 0);
    }
}

/// @notice Minimal MockPq alias so _deployFresh can deploy fresh mocks without
///      colliding with the base contract's mock instances.
contract MockPqForTest {
    mapping(address => bytes) internal _pk;

    function registerKey(address account, uint8, bytes calldata pubkey, bool) external {
        _pk[account] = pubkey;
    }

    function pqcKeyStatus(address account)
        external
        view
        returns (bool registered, uint8 algoId, bytes memory pubkey, bool possessionProven)
    {
        return (_pk[account].length > 0, 1, _pk[account], true);
    }

    function pqcVerify(bytes calldata pk, bytes calldata sig, bytes calldata msgBytes) external pure returns (bool) {
        if (pk.length != 2592 || sig.length != 4627) return false;
        bytes32 expected = keccak256(abi.encode(pk, msgBytes));
        bytes32 head;
        assembly ("memory-safe") {
            head := calldataload(sig.offset)
        }
        return head == expected;
    }
}
