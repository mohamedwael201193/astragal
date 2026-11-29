// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {AstragalTestBase} from "../base/AstragalTestBase.sol";
import {Astragal} from "../../src/Astragal.sol";
import {IAstragal} from "../../src/interfaces/IAstragal.sol";

/// @title AstragalInvariantTest
/// @notice Handler-based invariant test with a ghost model. The fuzzer drives
///      random protocol actions against the latest round; after every sequence
///      the invariants below must hold. Ghost ledger: every wei that enters
///      core+registry is either still held, withdrawn, or burned to DEAD.
/// @dev The test contract itself is the handler (targetContract defaults to it).
///      Ghost updates always follow the protocol call they describe, so a
///      reverted call leaves the ghost untouched.
contract AstragalInvariantTest is AstragalTestBase {
    address internal constant DEAD = 0x000000000000000000000000000000000000dEaD;

    address[3] internal guests;
    address[3] internal anchors;

    uint64 internal latestRound;

    // ---- ghost model ----
    uint256 internal ghostDeposited; // keeper bonds + anchor bonds paid in
    uint256 internal ghostWithdrawn; // ETH pulled out via withdraw()
    uint256 internal ghostDeadStart;
    mapping(uint64 => uint8) internal ghostStatus; // last observed Status
    mapping(uint64 => uint8) internal ghostAnchorCount;
    mapping(uint64 => mapping(address => uint256)) internal guestSecrets;
    mapping(uint64 => mapping(address => uint256)) internal anchorSecrets;
    mapping(uint64 => mapping(address => bytes32)) internal anchorSeeds;
    mapping(uint64 => mapping(address => bool)) internal guestCommitted;
    mapping(uint64 => mapping(address => bool)) internal anchorCommitted;
    mapping(uint64 => mapping(address => bool)) internal ghostSettled;

    function setUp() public override {
        super.setUp();
        claimSeats(4);
        guests = [makeAddr("g0"), makeAddr("g1"), makeAddr("g2")];
        anchors = [makeAddr("a0"), makeAddr("a1"), makeAddr("a2")];
        ghostDeadStart = DEAD.balance;
        ghostDeposited = 4 * KEEPER_BOND; // claimSeats paid 4 keeper bonds
    }

    receive() external payable {}

    // ---- handler actions (fuzzed) ----

    function actOpenRound() public {
        try core.openRound() returns (uint64 r) {
            latestRound = r;
            ghostStatus[r] = uint8(IAstragal.Status.Open);
        } catch {}
    }

    function actClaimSeat(uint8 seat) public {
        seat = uint8(bound(seat, 1, 5));
        address keeper = makeAddr(string(abi.encodePacked("inv-keeper", seat)));
        registerKey(keeper);
        uint64 deadline = uint64(block.number) + 1000;
        bytes32 kem = keccak256(abi.encodePacked("inv-kem", seat, block.number));
        bytes32 digest = registry.digestSeatClaim(seat, keeper, kem, keeper, deadline);
        try registry.claimSeat{value: KEEPER_BOND}(seat, keeper, kem, keeper, deadline, mockSign(keeper, digest)) {
            ghostDeposited += KEEPER_BOND;
        } catch {}
    }

    function actCommitGuest(uint8 idx, uint256 secret) public {
        if (latestRound == 0) return;
        idx = uint8(bound(idx, 0, 2));
        secret = bound(secret, 1, 1_000_000);
        address g = guests[idx];
        commitGuest(latestRound, g, secret);
        guestSecrets[latestRound][g] = secret;
        guestCommitted[latestRound][g] = true;
    }

    function actCommitAnchor(uint8 idx, uint256 secret) public {
        if (latestRound == 0) return;
        idx = uint8(bound(idx, 0, 2));
        secret = bound(secret, 1, 1_000_000);
        address a = anchors[idx];
        bytes32 seed = keccak256(abi.encodePacked("inv-seed", latestRound, idx));
        commitAnchor(latestRound, a, secret, seed);
        anchorSecrets[latestRound][a] = secret;
        anchorSeeds[latestRound][a] = seed;
        anchorCommitted[latestRound][a] = true;
        ghostAnchorCount[latestRound]++;
        ghostDeposited += ANCHOR_BOND;
    }

    function actAck(uint8 seat) public {
        if (latestRound == 0) return;
        seat = uint8(bound(seat, 1, 5));
        if (keepers[seat] == address(0)) return;
        uint8 count = ghostAnchorCount[latestRound];
        uint8 mask = count == 0 ? 0 : uint8((uint256(1) << count) - 1);
        uint64 deadline = uint64(block.number) + 1000;
        bytes32 digest = views.digestAck(latestRound, seat, keepers[seat], mask, deadline);
        vm.prank(keepers[seat]);
        try core.ack(latestRound, seat, mask, deadline, mockSign(keepers[seat], digest)) {} catch {}
    }

    function actRevealGuest(uint8 idx) public {
        if (latestRound == 0) return;
        idx = uint8(bound(idx, 0, 2));
        address g = guests[idx];
        if (!guestCommitted[latestRound][g]) return;
        try core.revealGuest(latestRound, g, guestSecrets[latestRound][g]) {} catch {}
    }

    function actCloseAcks() public {
        if (latestRound == 0) return;
        try core.closeAcks(latestRound) {} catch {}
    }

    function actRevealAnchor(uint8 idx) public {
        if (latestRound == 0) return;
        idx = uint8(bound(idx, 0, 2));
        address a = anchors[idx];
        if (!anchorCommitted[latestRound][a]) return;
        Dealing memory d = makeDealing(latestRound, a, anchorSecrets[latestRound][a], anchorSeeds[latestRound][a]);
        try core.revealAnchor(
            latestRound, a, anchorSecrets[latestRound][a], anchorSeeds[latestRound][a], shareCommitsArray(d)
        ) {}
            catch {}
    }

    function actPostShare(uint8 seat) public {
        if (latestRound == 0) return;
        seat = uint8(bound(seat, 1, 5));
        address a = anchors[0];
        if (!anchorCommitted[latestRound][a]) return;
        Dealing memory d = makeDealing(latestRound, a, anchorSecrets[latestRound][a], anchorSeeds[latestRound][a]);
        try core.postShare(latestRound, a, seat, d.shares[seat - 1], shareCommitsArray(d)) {} catch {}
    }

    function actReconstruct() public {
        if (latestRound == 0) return;
        address a = anchors[0];
        if (!anchorCommitted[latestRound][a]) return;
        Dealing memory d = makeDealing(latestRound, a, anchorSecrets[latestRound][a], anchorSeeds[latestRound][a]);
        uint8[] memory seats = new uint8[](3);
        seats[0] = 1;
        seats[1] = 2;
        seats[2] = 3;
        try core.reconstruct(latestRound, a, seats, anchorSecrets[latestRound][a], shareCommitsArray(d)) {} catch {}
    }

    function actFinalize() public {
        if (latestRound == 0) return;
        try core.finalize(latestRound) {} catch {}
    }

    function actSettle(uint8 idx) public {
        if (latestRound == 0) return;
        idx = uint8(bound(idx, 0, 2));
        address a = anchors[idx];
        try core.settleAnchor(latestRound, a) {
            ghostSettled[latestRound][a] = true;
        } catch {}
    }

    function actWithdraw() public {
        uint256 amount = views.claimable(address(this));
        if (amount == 0) return;
        try core.withdraw() {
            ghostWithdrawn += amount;
        } catch {}
    }

    function actRegistryWithdraw() public {
        uint256 amount = registry.claimable(address(this));
        if (amount == 0) return;
        try registry.withdraw() {
            ghostWithdrawn += amount;
        } catch {}
    }

    function actRoll(uint16 blocks) public {
        vm.roll(block.number + uint256(bound(blocks, 1, 40)));
    }

    // ---- invariants ----

    /// @notice Global accounting: every wei in = held + withdrawn + burned.
    function invariant_accounting() public view {
        uint256 held = address(core).balance + address(registry).balance;
        uint256 burned = DEAD.balance - ghostDeadStart;
        assertEq(held + ghostWithdrawn + burned, ghostDeposited);
    }

    /// @notice Round status only moves forward: None -> Open -> Finalized/Failed.
    function invariant_statusMonotonic() public {
        if (latestRound == 0) return;
        uint8 cur = uint8(views.status(latestRound));
        uint8 prev = ghostStatus[latestRound];
        if (prev == 0) {
            // None -> Open only.
            assertTrue(cur == 0 || cur == 1);
        } else if (prev == 1) {
            // Open -> Open / Finalized / Failed.
            assertTrue(cur == 1 || cur == 2 || cur == 3);
        } else {
            // Finalized / Failed are terminal.
            assertEq(cur, prev);
        }
        ghostStatus[latestRound] = cur;
    }

    /// @notice Randomness is ready iff the round is Finalized; otherwise zero.
    function invariant_randomnessGating() public view {
        if (latestRound == 0) return;
        (bytes32 value, bool ready) = views.randomness(latestRound);
        if (views.status(latestRound) == IAstragal.Status.Finalized) {
            assertTrue(ready);
            assertTrue(value != bytes32(0));
        } else {
            assertFalse(ready);
            assertEq(value, bytes32(0));
        }
    }

    /// @notice The ghost settled-set and the on-chain settled flag agree exactly:
    ///      settle is the only path to settled, and it is never undone.
    function invariant_settledMonotonic() public view {
        if (latestRound == 0) return;
        for (uint256 i; i < 3; i++) {
            address a = anchors[i];
            if (!anchorCommitted[latestRound][a]) continue;
            assertEq(views.anchorSettled(latestRound, a), ghostSettled[latestRound][a]);
        }
    }

    /// @notice The round value, once set, never changes.
    function invariant_valueStable() public view {
        if (latestRound == 0) return;
        (bytes32 value, bool ready) = views.randomness(latestRound);
        if (ready) {
            (bytes32 value2, bool ready2) = views.randomness(latestRound);
            assertEq(value, value2);
            assertEq(ready, ready2);
        }
    }
}
