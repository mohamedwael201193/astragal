// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {Astragal} from "../../src/Astragal.sol";
import {AstragalViews} from "../../src/AstragalViews.sol";
import {AstragalSettlement} from "../../src/AstragalSettlement.sol";
import {KeeperRegistry} from "../../src/KeeperRegistry.sol";
import {Domains} from "../../src/libs/Domains.sol";
import {Shamir} from "../../src/libs/Shamir.sol";
import {IAstragal} from "../../src/interfaces/IAstragal.sol";
import {MockPq} from "../mocks/MockPq.sol";

/// @title AstragalTestBase
/// @notice Shared deployment + signing + dealing helpers for the Astragal test suite.
/// @dev LAB parameters (small windows, cheap bonds) so full rounds run in tens of
///      blocks. The mock precompiles stand in for 0x0A01/0x0A02: keys are registered
///      on MockPq and signatures are built to its rule (first 32 bytes of the
///      4,627-byte sig equal keccak256(abi.encode(pk, msg))).
abstract contract AstragalTestBase is Test {
    // LAB parameters (Spec 2.3, LAB column).
    uint8 internal constant N = 5;
    uint8 internal constant T = 3;
    uint8 internal constant A = 4;
    uint32 internal constant COMMIT = 12;
    uint32 internal constant ACKB = 8;
    uint32 internal constant REVEALB = 8;
    uint32 internal constant RECONB = 8;
    uint32 internal constant OPEN_GAP = 4;
    uint256 internal constant ANCHOR_BOND = 0.02 ether;
    uint256 internal constant KEEPER_BOND = 0.1 ether;
    uint256 internal constant KEEPER_SLASH = 0.05 ether;

    MockPq internal verifyMock;
    MockPq internal keysMock;
    KeeperRegistry internal registry;
    AstragalSettlement internal settlement;
    Astragal internal core;
    AstragalViews internal views;

    // keeper addresses by seat (1..N), 0 if unclaimed.
    address[6] internal keepers;

    function setUp() public virtual {
        vm.deal(address(this), 100 ether);
        vm.roll(100);
        verifyMock = new MockPq();
        keysMock = new MockPq();
        // Predict the Astragal address (deployer nonce + 2: registry then
        // settlement deploy first, core third).
        address predicted = vm.computeCreateAddress(address(this), vm.getNonce(address(this)) + 2);
        registry = new KeeperRegistry(
            address(verifyMock),
            address(keysMock),
            predicted,
            N,
            T,
            A,
            1, // GENESIS
            300, // EPOCH_BLOCKS
            KEEPER_BOND,
            1000 // SETTLER_BPS
        );
        settlement = new AstragalSettlement(predicted, address(registry), T, N, 1000, 1000);
        core = new Astragal(
            Astragal.Params({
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
            })
        );
        assertEq(address(core), predicted, "astragal address prediction");
        assertEq(address(core.SETTLEMENT()), address(settlement), "settlement wiring");
        views = new AstragalViews(address(core));
        assertEq(address(views.CORE()), address(core), "views wiring");
    }

    // ---- keys + mock signatures ----

    /// @notice Deterministic 2,592-byte mock ML-DSA-87 public key for an account.
    function mockPk(address who) internal pure returns (bytes memory pk) {
        pk = new bytes(2592);
        for (uint256 i; i < 81; i++) {
            bytes32 w = keccak256(abi.encode(who, i));
            assembly ("memory-safe") {
                mstore(add(add(pk, 32), mul(i, 32)), w)
            }
        }
    }

    function registerKey(address who) internal {
        keysMock.registerKey(who, 1, mockPk(who), true);
    }

    /// @notice The 99-byte pqMessage for a digest, built locally (no library
    ///      call). `PqLib.message` is an external library function since the
    ///      P7 split, so calling it inside `mockSign` would emit a DELEGATECALL
    ///      that consumes a pending `vm.expectRevert` when the signature is
    ///      built inline in a guarded call. Format (Spec 3.4 / PqLib):
    ///      "qorechain-msg-v1|qorechain-diana|0x" + 64 lowercase hex chars.
    ///      `PqLib.t.sol` covers `PqLib.message` itself; the happy-path tests
    ///      cover this copy (a wrong byte here fails every mock signature).
    function _pqMessage(bytes32 digest) internal pure returns (bytes memory out) {
        bytes memory prefix = bytes("qorechain-msg-v1|qorechain-diana|");
        out = new bytes(99);
        for (uint256 i; i < 33; i++) {
            out[i] = prefix[i];
        }
        out[33] = "0";
        out[34] = "x";
        bytes16 alphabet = "0123456789abcdef";
        for (uint256 i; i < 32; i++) {
            uint8 b = uint8(digest[i]);
            out[35 + 2 * i] = alphabet[b >> 4];
            out[36 + 2 * i] = alphabet[b & 0x0f];
        }
    }

    /// @notice Build a mock 4,627-byte signature over a protocol digest for `who`.
    function mockSign(address who, bytes32 digest) internal pure returns (bytes memory sig) {
        bytes memory pk = mockPk(who);
        bytes memory msgB = _pqMessage(digest);
        bytes32 h = keccak256(abi.encode(pk, msgB));
        sig = new bytes(4627);
        assembly ("memory-safe") {
            mstore(add(sig, 32), h)
        }
    }

    // ---- committee ----

    /// @notice Claim seats 1..count for fresh keeper EOAs; returns nothing, fills `keepers`.
    function claimSeats(uint8 count) internal {
        for (uint8 seat = 1; seat <= count; seat++) {
            address keeper = makeAddr(string(abi.encodePacked("keeper", uint8(48 + seat))));
            registerKey(keeper);
            keepers[seat] = keeper;
            bytes32 kemKeyHash = keccak256(abi.encodePacked("kem", seat));
            uint64 deadline = uint64(block.number) + 1000;
            bytes32 digest = registry.digestSeatClaim(seat, keeper, kemKeyHash, keeper, deadline);
            registry.claimSeat{value: KEEPER_BOND}(seat, keeper, kemKeyHash, keeper, deadline, mockSign(keeper, digest));
        }
    }

    // ---- rounds ----

    function openRound() internal returns (uint64 r) {
        r = core.openRound();
    }

    function rollTo(uint64 blockNo) internal {
        vm.roll(blockNo);
    }

    /// @notice (openBlock, commitEnd, ackEnd, revealEnd, reconEnd) for a round.
    function timingOf(uint64 r) internal view returns (uint64, uint64, uint64, uint64, uint64) {
        return views.timing(r);
    }

    // ---- dealing ----

    struct Dealing {
        uint256 secret;
        bytes32 seed;
        uint256[5] shares;
        bytes32[5] shareCommits;
        bytes32 secretCommit;
        bytes32 sharesRoot;
        bytes32 envelopesRoot;
        bytes[] envelopes;
    }

    /// @notice Build a consistent dealing for an anchor in a round.
    function makeDealing(uint64 r, address anchor, uint256 secret, bytes32 seed)
        internal
        view
        returns (Dealing memory d)
    {
        d.secret = secret;
        d.seed = seed;
        bytes32[] memory commits = new bytes32[](N);
        bytes32[] memory envHashes = new bytes32[](N);
        d.envelopes = new bytes[](N);
        (uint64 openBlock,,,,) = views.timing(r);
        uint64 epoch = registry.epochOf(openBlock);
        for (uint8 j = 1; j <= N; j++) {
            uint256 y = Shamir.evalAt(secret, seed, T, j);
            d.shares[j - 1] = y;
            bytes32 sc = keccak256(abi.encode(Domains.DOM_SHARE, block.chainid, address(core), r, anchor, j, y));
            d.shareCommits[j - 1] = sc;
            commits[j - 1] = sc;
            (address keeper,) = registry.keeperAt(epoch, j);
            if (keeper != address(0)) {
                d.envelopes[j - 1] = new bytes(1848);
                d.envelopes[j - 1][0] = bytes1(j);
            } else {
                d.envelopes[j - 1] = new bytes(0);
            }
            envHashes[j - 1] = keccak256(d.envelopes[j - 1]);
        }
        d.secretCommit = keccak256(abi.encode(Domains.DOM_SECRET, block.chainid, address(core), r, anchor, secret));
        d.sharesRoot = keccak256(abi.encodePacked(commits));
        d.envelopesRoot = keccak256(abi.encodePacked(envHashes));
    }

    function shareCommitsArray(Dealing memory d) internal pure returns (bytes32[] memory out) {
        out = new bytes32[](N);
        for (uint256 i; i < N; i++) {
            out[i] = d.shareCommits[i];
        }
    }

    /// @notice Commit an anchor with a consistent dealing (pays the bond).
    function commitAnchor(uint64 r, address anchor, uint256 secret, bytes32 seed) internal returns (Dealing memory d) {
        registerKey(anchor);
        d = makeDealing(r, anchor, secret, seed);
        uint64 deadline = uint64(block.number) + 1000;
        bytes32 digest = views.digestAnchor(r, anchor, d.secretCommit, d.sharesRoot, d.envelopesRoot, anchor, deadline);
        bytes memory sig = mockSign(anchor, digest);
        bytes32[] memory sc = shareCommitsArray(d);
        core.commitAnchor{value: ANCHOR_BOND}(
            r, anchor, d.secretCommit, sc, d.envelopesRoot, anchor, deadline, sig, d.envelopes
        );
    }

    /// @notice Commit a guest (registers its key first).
    function commitGuest(uint64 r, address guest, uint256 secret) internal returns (bytes32 secretCommit) {
        registerKey(guest);
        secretCommit = keccak256(abi.encode(Domains.DOM_SECRET, block.chainid, address(core), r, guest, secret));
        uint64 deadline = uint64(block.number) + 1000;
        bytes32 digest = views.digestGuest(r, guest, secretCommit, deadline);
        core.commitGuest(r, guest, secretCommit, deadline, mockSign(guest, digest));
    }

    /// @notice Every claimed seat acks every anchor (mask all ones over anchorCount).
    function ackAll(uint64 r, uint8 anchorCount) internal {
        for (uint8 seat = 1; seat <= N; seat++) {
            if (keepers[seat] == address(0)) continue;
            uint8 mask = anchorCount == 0 ? 0 : uint8((uint256(1) << anchorCount) - 1);
            uint64 deadline = uint64(block.number) + 1000;
            bytes32 digest = views.digestAck(r, seat, keepers[seat], mask, deadline);
            // Keeper submits directly (msg.sender == keeper, no sig needed).
            vm.prank(keepers[seat]);
            core.ack(r, seat, mask, deadline, mockSign(keepers[seat], digest));
        }
    }

    /// @notice Expected round value from included (dealer, secret) pairs.
    function expectedValue(uint64 r, address[] memory dealers, uint256[] memory secrets)
        internal
        view
        returns (bytes32)
    {
        bytes32 acc;
        for (uint256 i; i < dealers.length; i++) {
            acc ^= keccak256(abi.encode(Domains.DOM_TERM, r, dealers[i], secrets[i]));
        }
        return
            keccak256(
                abi.encode(Domains.DOM_OUT, block.chainid, address(core), r, acc, uint8(dealers.length), uint16(0))
            );
    }

    /// @notice Expected value with guest counts (anchors + guests included).
    function expectedValueMixed(
        uint64 r,
        address[] memory anchorDealers,
        uint256[] memory anchorSecrets,
        address[] memory guestDealers,
        uint256[] memory guestSecrets
    ) internal view returns (bytes32) {
        bytes32 acc;
        for (uint256 i; i < anchorDealers.length; i++) {
            acc ^= keccak256(abi.encode(Domains.DOM_TERM, r, anchorDealers[i], anchorSecrets[i]));
        }
        for (uint256 i; i < guestDealers.length; i++) {
            acc ^= keccak256(abi.encode(Domains.DOM_TERM, r, guestDealers[i], guestSecrets[i]));
        }
        return keccak256(
            abi.encode(
                Domains.DOM_OUT,
                block.chainid,
                address(core),
                r,
                acc,
                uint8(anchorDealers.length),
                uint16(guestDealers.length)
            )
        );
    }
}
