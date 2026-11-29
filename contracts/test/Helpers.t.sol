// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {PqBase} from "../src/PqBase.sol";
import {AstragalConsumerBase} from "../src/consumers/AstragalConsumerBase.sol";
import {AstragalTestBase} from "./base/AstragalTestBase.sol";

/// @notice PqBase without the Astragal override: exercises the base
///      precompiles() default the live contract never calls.
contract PqBaseHarness is PqBase {
    constructor()
        PqBase(address(0x0000000000000000000000000000000000000a01), address(0x0000000000000000000000000000000000000a02))
    {}

    function exposedPrecompiles() external view returns (address, address) {
        return this.precompiles();
    }
}

/// @notice Exposes the AstragalConsumerBase R1/R3/R4 helpers no shipped
///      consumer calls (_pickRound, _requireValue, _requireNotFailed,
///      _requireStrongValue).
contract ConsumerHarness is AstragalConsumerBase {
    constructor(address beacon, uint32 minLead) AstragalConsumerBase(beacon, minLead) {}

    function pickRound() external view returns (uint64) {
        return _pickRound();
    }

    function requireValue(uint64 r) external view returns (bytes32) {
        return _requireValue(r);
    }

    function requireNotFailed(uint64 r) external view {
        _requireNotFailed(r);
    }

    function requireStrongValue(uint64 r) external view returns (bytes32) {
        return _requireStrongValue(r);
    }
}

/// @title HelpersTest
/// @notice Closes the coverage gaps for the base-class helpers
///      (PqBase.precompiles, AstragalConsumerBase _pickRound/_requireValue/
///      _requireNotFailed/_requireStrongValue) that no shipped consumer
///      exercises.
contract HelpersTest is AstragalTestBase {
    ConsumerHarness internal harness;

    function setUp() public override {
        super.setUp();
        harness = new ConsumerHarness(address(views), 1);
    }

    function testPqBaseDefaultPrecompiles() public {
        PqBaseHarness h = new PqBaseHarness();
        (address v, address k) = h.exposedPrecompiles();
        assertEq(v, address(0x0000000000000000000000000000000000000a01));
        assertEq(k, address(0x0000000000000000000000000000000000000a02));
    }

    function testPickRound() public {
        claimSeats(4);
        uint64 r = openRound();
        assertEq(harness.pickRound(), r);
        (, uint64 commitEnd,,,) = timingOf(r);
        rollTo(commitEnd);
        assertEq(harness.pickRound(), 0);
    }

    /// @notice Finalize a happy round; returns (round, value).
    function _finalizedRound() internal returns (uint64 r, bytes32 value) {
        claimSeats(4);
        address anchor = makeAddr("helperAnchor");
        address guest = makeAddr("helperGuest");
        r = openRound();
        Dealing memory d = commitAnchor(r, anchor, 2222, keccak256("helper-seed"));
        commitGuest(r, guest, 1111);
        (, uint64 commitEnd, uint64 ackEnd, uint64 revealEnd,) = timingOf(r);
        rollTo(commitEnd);
        ackAll(r, 1);
        core.revealGuest(r, guest, 1111);
        rollTo(ackEnd);
        core.closeAcks(r);
        core.revealAnchor(r, anchor, d.secret, d.seed, shareCommitsArray(d));
        rollTo(revealEnd);
        core.finalize(r);
        (value,) = views.randomness(r);
    }

    function testRequireValue() public {
        (uint64 r, bytes32 value) = _finalizedRound();
        assertEq(harness.requireValue(r), value);
        uint64 open = openRound();
        vm.expectRevert(AstragalConsumerBase.NotReady.selector);
        harness.requireValue(open);
    }

    function testRequireNotFailed() public {
        (uint64 r,) = _finalizedRound();
        harness.requireNotFailed(r);
        uint64 failed = openRound();
        (,,,, uint64 reconEnd) = timingOf(failed);
        rollTo(reconEnd);
        core.finalize(failed);
        vm.expectRevert(AstragalConsumerBase.RoundFailed.selector);
        harness.requireNotFailed(failed);
    }

    function testRequireStrongValue() public {
        (uint64 r, bytes32 value) = _finalizedRound();
        assertEq(harness.requireStrongValue(r), value);
    }

    function testRequireStrongValueNotStrong() public {
        // Guest-only finalized round: no anchor included → not strong.
        claimSeats(4);
        address guest = makeAddr("helperGuestOnly");
        uint64 r = openRound();
        commitGuest(r, guest, 1111);
        (, uint64 commitEnd, uint64 ackEnd, uint64 revealEnd,) = timingOf(r);
        rollTo(commitEnd);
        core.revealGuest(r, guest, 1111);
        rollTo(ackEnd);
        core.closeAcks(r);
        rollTo(revealEnd);
        core.finalize(r);
        vm.expectRevert(AstragalConsumerBase.NotStrong.selector);
        harness.requireStrongValue(r);
    }
}
