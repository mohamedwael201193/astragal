// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {AstragalTestBase} from "./base/AstragalTestBase.sol";
import {Astragal} from "../src/Astragal.sol";

/// @title GuardsTest
/// @notice Pins the constructor + commit-guard reverts: every `revert` site
///      in Astragal's constructor, commitGuest and commitAnchor is hit from
///      its failing side (the passing side is exercised by every happy-path
///      test). Closes the Astragal.sol branch gap at the constructor and the
///      two commit entry points.
contract GuardsTest is AstragalTestBase {
    function _validParams() internal view returns (Astragal.Params memory p) {
        p = Astragal.Params({
            verifyPc: address(verifyMock),
            keysPc: address(keysMock),
            registry: address(registry),
            settlement: address(settlement),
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
        });
    }

    // ---- constructor ----

    function testConstructorZeroRegistry() public {
        Astragal.Params memory p = _validParams();
        p.registry = address(0);
        vm.expectRevert(Astragal.CommitteeNotReady.selector);
        new Astragal(p);
    }

    function testConstructorZeroSettlement() public {
        Astragal.Params memory p = _validParams();
        p.settlement = address(0);
        vm.expectRevert(Astragal.CommitteeNotReady.selector);
        new Astragal(p);
    }

    function testConstructorBadCommittee() public {
        Astragal.Params memory p = _validParams();
        p.t = 6; // t > n
        vm.expectRevert(Astragal.BadShareCommits.selector);
        new Astragal(p);
    }

    function testConstructorZeroWindow() public {
        Astragal.Params memory p = _validParams();
        p.commitBlocks = 0;
        vm.expectRevert(Astragal.WrongWindow.selector);
        new Astragal(p);
    }

    function testConstructorZeroBond() public {
        Astragal.Params memory p = _validParams();
        p.anchorBond = 0;
        vm.expectRevert(Astragal.WrongBond.selector);
        new Astragal(p);
    }

    function testConstructorBadPenaltyBps() public {
        Astragal.Params memory p = _validParams();
        p.reconPenaltyBps = 10001;
        vm.expectRevert(Astragal.WrongBond.selector);
        new Astragal(p);
    }

    function testConstructorTooManyAnchors() public {
        Astragal.Params memory p = _validParams();
        p.maxAnchors = 9;
        vm.expectRevert(Astragal.TooManyAnchors.selector);
        new Astragal(p);
    }

    // ---- commitGuest ----

    function testCommitGuestExpired() public {
        claimSeats(4);
        uint64 r = openRound();
        address guest = makeAddr("guardGuest");
        vm.expectRevert(Astragal.Expired.selector);
        core.commitGuest(r, guest, keccak256("commit"), uint64(block.number) - 1, "");
    }

    function testCommitGuestBadSecret() public {
        claimSeats(4);
        uint64 r = openRound();
        address guest = makeAddr("guardGuest");
        vm.expectRevert(Astragal.BadSecret.selector);
        core.commitGuest(r, guest, bytes32(0), uint64(block.number) + 1000, "");
    }

    function testCommitGuestAlreadyCommitted() public {
        claimSeats(4);
        uint64 r = openRound();
        address guest = makeAddr("guardGuest");
        commitGuest(r, guest, 1111);
        vm.expectRevert(Astragal.AlreadyCommitted.selector);
        core.commitGuest(r, guest, keccak256("again"), uint64(block.number) + 1000, "");
    }

    function testCommitGuestTooManyGuests() public {
        claimSeats(4);
        uint64 r = openRound();
        for (uint256 i; i < 16; i++) {
            address guest = address(uint160(0x1000 + i));
            commitGuest(r, guest, 1000 + i);
        }
        address extra = address(uint160(0x2000));
        registerKey(extra);
        bytes32 digest = views.digestGuest(r, extra, keccak256("extra"), uint64(block.number) + 1000);
        vm.expectRevert(Astragal.TooManyGuests.selector);
        core.commitGuest(r, extra, keccak256("extra"), uint64(block.number) + 1000, mockSign(extra, digest));
    }

    // ---- commitAnchor ----

    function _anchorArgs(uint64 r, address anchor)
        internal
        returns (bytes32 secretCommit, bytes32[] memory sc, bytes32 envelopesRoot, uint64 deadline, bytes memory sig, bytes[] memory envelopes)
    {
        Dealing memory d = makeDealing(r, anchor, 2222, keccak256("guard-seed"));
        deadline = uint64(block.number) + 1000;
        bytes32 digest = views.digestAnchor(r, anchor, d.secretCommit, d.sharesRoot, d.envelopesRoot, anchor, deadline);
        sig = mockSign(anchor, digest);
        return (d.secretCommit, shareCommitsArray(d), d.envelopesRoot, deadline, sig, d.envelopes);
    }

    function testCommitAnchorExpired() public {
        claimSeats(4);
        uint64 r = openRound();
        address anchor = makeAddr("guardAnchor");
        registerKey(anchor);
        (bytes32 sc, bytes32[] memory shareCommits, bytes32 envRoot,, bytes memory sig, bytes[] memory envs) =
            _anchorArgs(r, anchor);
        vm.expectRevert(Astragal.Expired.selector);
        core.commitAnchor{value: ANCHOR_BOND}(r, anchor, sc, shareCommits, envRoot, anchor, uint64(block.number) - 1, sig, envs);
    }

    function testCommitAnchorWrongBond() public {
        claimSeats(4);
        uint64 r = openRound();
        address anchor = makeAddr("guardAnchor");
        registerKey(anchor);
        (bytes32 sc, bytes32[] memory shareCommits, bytes32 envRoot, uint64 deadline, bytes memory sig, bytes[] memory envs) =
            _anchorArgs(r, anchor);
        vm.expectRevert(Astragal.WrongBond.selector);
        core.commitAnchor{value: 1}(r, anchor, sc, shareCommits, envRoot, anchor, deadline, sig, envs);
    }

    function testCommitAnchorBadRefundTo() public {
        claimSeats(4);
        uint64 r = openRound();
        address anchor = makeAddr("guardAnchor");
        registerKey(anchor);
        (bytes32 sc, bytes32[] memory shareCommits, bytes32 envRoot, uint64 deadline, bytes memory sig, bytes[] memory envs) =
            _anchorArgs(r, anchor);
        vm.expectRevert(Astragal.BadRefundTo.selector);
        core.commitAnchor{value: ANCHOR_BOND}(r, anchor, sc, shareCommits, envRoot, address(0), deadline, sig, envs);
    }

    function testCommitAnchorBadSecret() public {
        claimSeats(4);
        uint64 r = openRound();
        address anchor = makeAddr("guardAnchor");
        registerKey(anchor);
        (, bytes32[] memory shareCommits, bytes32 envRoot, uint64 deadline, bytes memory sig, bytes[] memory envs) =
            _anchorArgs(r, anchor);
        vm.expectRevert(Astragal.BadSecret.selector);
        core.commitAnchor{value: ANCHOR_BOND}(r, anchor, bytes32(0), shareCommits, envRoot, anchor, deadline, sig, envs);
    }

    function testCommitAnchorAlreadyCommitted() public {
        claimSeats(4);
        uint64 r = openRound();
        address anchor = makeAddr("guardAnchor");
        commitAnchor(r, anchor, 2222, keccak256("guard-seed"));
        Dealing memory d = makeDealing(r, anchor, 2222, keccak256("guard-seed"));
        uint64 deadline = uint64(block.number) + 1000;
        bytes32 digest = views.digestAnchor(r, anchor, d.secretCommit, d.sharesRoot, d.envelopesRoot, anchor, deadline);
        vm.expectRevert(Astragal.AlreadyCommitted.selector);
        core.commitAnchor{value: ANCHOR_BOND}(
            r, anchor, d.secretCommit, shareCommitsArray(d), d.envelopesRoot, anchor, deadline, mockSign(anchor, digest), d.envelopes
        );
    }

    function testCommitAnchorBadShareCommits() public {
        claimSeats(4);
        uint64 r = openRound();
        address anchor = makeAddr("guardAnchor");
        registerKey(anchor);
        (bytes32 sc,, bytes32 envRoot, uint64 deadline, bytes memory sig, bytes[] memory envs) = _anchorArgs(r, anchor);
        vm.expectRevert(Astragal.BadShareCommits.selector);
        core.commitAnchor{value: ANCHOR_BOND}(r, anchor, sc, new bytes32[](0), envRoot, anchor, deadline, sig, envs);
    }

    function testCommitAnchorBadEnvelopes() public {
        claimSeats(4);
        uint64 r = openRound();
        address anchor = makeAddr("guardAnchor");
        registerKey(anchor);
        (bytes32 sc, bytes32[] memory shareCommits, bytes32 envRoot, uint64 deadline, bytes memory sig,) = _anchorArgs(r, anchor);
        vm.expectRevert(Astragal.BadEnvelopes.selector);
        core.commitAnchor{value: ANCHOR_BOND}(r, anchor, sc, shareCommits, envRoot, anchor, deadline, sig, new bytes[](0));
    }

    function testCommitAnchorTooManyAnchors() public {
        claimSeats(4);
        uint64 r = openRound();
        for (uint256 i; i < 8; i++) {
            address anchor = address(uint160(0x3000 + i));
            commitAnchor(r, anchor, 2000 + i, keccak256(abi.encode("guard-anchor", i)));
        }
        address extra = address(uint160(0x4000));
        registerKey(extra);
        Dealing memory d = makeDealing(r, extra, 2999, keccak256("guard-extra"));
        uint64 deadline = uint64(block.number) + 1000;
        bytes32 digest = views.digestAnchor(r, extra, d.secretCommit, d.sharesRoot, d.envelopesRoot, extra, deadline);
        vm.expectRevert(Astragal.TooManyAnchors.selector);
        core.commitAnchor{value: ANCHOR_BOND}(
            r, extra, d.secretCommit, shareCommitsArray(d), d.envelopesRoot, extra, deadline, mockSign(extra, digest), d.envelopes
        );
    }
    /// QCAI audit 1, finding 4. `_closeAcks` loops over the round's anchors, and the anchor
    /// count is capped at 8 (constructor and commitAnchor), so the loop cannot grow. With the
    /// maximum of 8 certified anchors the close stays well under one block's gas.
    function testQcaiCloseAcksIsBoundedAtEightAnchors() public {
        claimSeats(4);
        uint64 r = openRound();
        for (uint256 i; i < 8; i++) {
            commitAnchor(r, address(uint160(0x3000 + i)), 2000 + i, keccak256(abi.encode("guard-anchor", i)));
        }
        (, uint64 ce, uint64 ae,,) = timingOf(r);
        rollTo(ce);
        ackAll(r, 8);
        rollTo(ae);
        vm.expectEmit(true, false, false, true);
        emit Astragal.AcksClosed(r, 0xFF, 8);
        uint256 g0 = gasleft();
        core.closeAcks(r);
        uint256 used = g0 - gasleft();
        emit log_named_uint("closeAcks gas with 8 certified anchors", used);
        assertLt(used, 1_000_000);
    }
}
