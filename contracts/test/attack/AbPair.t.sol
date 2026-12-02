// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Vm} from "forge-std/Vm.sol";
import {AstragalTestBase} from "../base/AstragalTestBase.sol";
import {Astragal} from "../../src/Astragal.sol";
import {IAstragal} from "../../src/interfaces/IAstragal.sol";

/// @title AbPairTest
/// @notice The DOCK-1 A/B fault pair as on-chain tests (Spec 2.17): a fault round F
///      and an independent control round C run back-to-back with the same
///      keeper committee and the same anchor X. F includes X's term via
///      reconstruction (10% penalty paid); C includes X's term via reveal.
///      Both rounds' values equal the independent recomputation
///      (treatment == recompute != drop). The LAB-only variant reuses the
///      SAME secret in both rounds and checks byte equality of the
///      reconstructed secret (read from the AnchorReconstructed event) and
///      the revealed secret (read from the AnchorRevealed event) — from the
///      logs, never from the test's own locals.
contract AbPairTest is AstragalTestBase {
    address internal anchorX;
    address internal guestG;
    bytes32 internal constant SEED_F = keccak256("ab-fault-seed");
    bytes32 internal constant SEED_C = keccak256("ab-control-seed");

    bytes32 internal constant RECONSTRUCTED_TOPIC = keccak256("AnchorReconstructed(uint64,address,uint256)");
    bytes32 internal constant REVEALED_TOPIC = keccak256("AnchorRevealed(uint64,address,uint256)");

    function setUp() public override {
        super.setUp();
        anchorX = makeAddr("anchorX");
        guestG = makeAddr("guestG");
        registerKey(anchorX);
        registerKey(guestG);
        claimSeats(4);
    }

    // ---- shared steps ----

    /// @notice Commit guest (1111) + anchor X (xSecret, seed) and ack; guest
    ///      reveals in [commitEnd, ackEnd). Returns the dealing.
    function _commitBoth(uint64 r, uint256 xSecret, bytes32 seed) internal returns (Dealing memory d) {
        d = commitAnchor(r, anchorX, xSecret, seed);
        commitGuest(r, guestG, 1111);
        (, uint64 commitEnd,,,) = timingOf(r);
        rollTo(commitEnd);
        ackAll(r, 1);
        core.revealGuest(r, guestG, 1111);
    }

    /// @notice Read a secret from the event logs emitted since recordLogs().
    function _secretFromLogs(bytes32 topic0) internal view returns (uint256 secret) {
        Vm.Log[] memory logs = vm.getRecordedLogs();
        for (uint256 i; i < logs.length; i++) {
            if (logs[i].topics[0] == topic0) return abi.decode(logs[i].data, (uint256));
        }
        revert("event not found in logs");
    }

    /// @notice Fault arm: X never reveals; three keepers post shares,
    ///      reconstruct runs, finalize + settle with the 10% penalty.
    /// @return value The finalized round value.
    /// @return reconstructed X's secret as emitted by AnchorReconstructed.
    function _runFault(uint64 r, Dealing memory d) internal returns (bytes32 value, uint256 reconstructed) {
        (,, uint64 ackEnd, uint64 revealEnd, uint64 reconEnd) = timingOf(r);
        rollTo(ackEnd);
        core.closeAcks(r);
        rollTo(revealEnd);
        uint8[] memory seats = new uint8[](3);
        seats[0] = 1;
        seats[1] = 2;
        seats[2] = 3;
        bytes32[] memory sc = shareCommitsArray(d);
        for (uint256 i; i < seats.length; i++) {
            core.postShare(r, anchorX, seats[i], d.shares[seats[i] - 1], sc);
        }
        vm.recordLogs();
        core.reconstruct(r, anchorX, seats, d.secret, sc);
        reconstructed = _secretFromLogs(RECONSTRUCTED_TOPIC);
        core.finalize(r);
        (value,) = views.randomness(r);
        rollTo(reconEnd);
        core.settleAnchor(r, anchorX);
    }

    /// @notice Control arm: X reveals normally.
    /// @return value The finalized round value.
    /// @return revealed X's secret as emitted by AnchorRevealed.
    function _runControl(uint64 r, Dealing memory d) internal returns (bytes32 value, uint256 revealed) {
        (,, uint64 ackEnd, uint64 revealEnd, uint64 reconEnd) = timingOf(r);
        rollTo(ackEnd);
        core.closeAcks(r);
        vm.recordLogs();
        core.revealAnchor(r, anchorX, d.secret, d.seed, shareCommitsArray(d));
        revealed = _secretFromLogs(REVEALED_TOPIC);
        rollTo(revealEnd);
        core.finalize(r);
        (value,) = views.randomness(r);
        rollTo(reconEnd);
        core.settleAnchor(r, anchorX);
    }

    /// @notice Independent recomputation of the round value from the
    ///      included (dealer, secret) pairs (the "recompute" arm).
    function _mixedValue(uint64 r, uint256 xSecret) internal view returns (bytes32) {
        address[] memory aDealers = new address[](1);
        aDealers[0] = anchorX;
        uint256[] memory aSecrets = new uint256[](1);
        aSecrets[0] = xSecret;
        address[] memory gDealers = new address[](1);
        gDealers[0] = guestG;
        uint256[] memory gSecrets = new uint256[](1);
        gSecrets[0] = 1111;
        return expectedValueMixed(r, aDealers, aSecrets, gDealers, gSecrets);
    }

    /// @notice The "drop" arm: what a scheme without reconstruction produces
    ///      (X excluded).
    function _dropValue(uint64 r) internal view returns (bytes32) {
        address[] memory gDealers = new address[](1);
        gDealers[0] = guestG;
        uint256[] memory gSecrets = new uint256[](1);
        gSecrets[0] = 1111;
        return expectedValueMixed(r, new address[](0), new uint256[](0), gDealers, gSecrets);
    }

    // ---- the pair ----

    function testAbPairLive() public {
        // Fault round F: X aborts, keepers reconstruct, penalty paid.
        uint64 rF = openRound();
        Dealing memory dF = _commitBoth(rF, 2222, SEED_F);
        (bytes32 valueF, uint256 reconstructed) = _runFault(rF, dF);
        assertEq(reconstructed, 2222, "F: reconstructed secret is X's secret");
        assertEq(valueF, _mixedValue(rF, 2222), "F: treatment == recompute");
        assertTrue(valueF != _dropValue(rF), "F: treatment != drop");
        assertTrue(views.isStrong(rF));
        uint256 penalty = ANCHOR_BOND / 10;
        assertEq(views.claimable(anchorX), ANCHOR_BOND - penalty, "F: X pays the 10% penalty");
        for (uint8 seat = 1; seat <= 3; seat++) {
            assertEq(views.claimable(keepers[seat]), penalty / 3, "F: posting keepers split the penalty");
        }

        // Control round C: the SAME anchor X cooperates and reveals.
        uint64 rC = openRound();
        Dealing memory dC = _commitBoth(rC, 3333, SEED_C);
        (bytes32 valueC, uint256 revealed) = _runControl(rC, dC);
        assertEq(revealed, 3333, "C: revealed secret is X's secret");
        assertEq(valueC, _mixedValue(rC, 3333), "C: treatment == recompute");
        assertTrue(valueC != _dropValue(rC), "C: treatment != drop");
        assertTrue(views.isStrong(rC));
        assertEq(views.claimable(anchorX), (ANCHOR_BOND - penalty) + ANCHOR_BOND, "C: X refunded in full");

        // The pair claim: X's term included in both arms, values differ
        // because each round draws fresh secrets.
        assertTrue(valueF != valueC, "pair: values differ (fresh secrets)");
    }

    /// @notice LAB-only secret-reuse byte check (Spec 2.17): the pair
    ///      deliberately reuses the SAME secret in both rounds, so the
    ///      reconstructed secret (F) must equal the revealed secret (C)
    ///      byte for byte. Demo-only — never on LIVE.
    function testAbPairLabSecretReuse() public {
        uint64 rF = openRound();
        Dealing memory dF = _commitBoth(rF, 2222, SEED_F);
        (, uint256 reconstructed) = _runFault(rF, dF);
        uint64 rC = openRound();
        Dealing memory dC = _commitBoth(rC, 2222, SEED_F);
        (, uint256 revealed) = _runControl(rC, dC);
        assertEq(reconstructed, revealed, "LAB: reconstructed == revealed secret");
        assertEq(reconstructed, 2222);
    }
}
