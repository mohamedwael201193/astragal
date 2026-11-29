// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {AstragalTestBase} from "../test/base/AstragalTestBase.sol";
import {Astragal} from "../src/Astragal.sol";
import {AstragalViews} from "../src/AstragalViews.sol";
import {AstragalSettlement} from "../src/AstragalSettlement.sol";
import {KeeperRegistry} from "../src/KeeperRegistry.sol";
import {Domains} from "../src/libs/Domains.sol";
import {PqBase} from "../src/PqBase.sol";
import {PqLib} from "../src/libs/PqLib.sol";
import {MockPq} from "../test/mocks/MockPq.sol";
import {RealPqMock} from "../test/mocks/RealPqMock.sol";
import {PqLibHarness} from "./PqLibHarness.sol";
import {KeyStatusMock} from "./KeyStatusMock.sol";

/// @title MldsaRealTest
/// @notice Real-ML-DSA-87 suite (FOUNDRY_PROFILE=realcrypto, ffi = true).
///      Nothing here trusts MockPq's fake signature rule:
///      - Committed fixtures are re-verified with the REAL library via FFI.
///      - The end-to-end round signs every digest with the real library via
///        FFI; the mock only admits triples the test already proved.
///      - A negative test proves an unregistered triple is rejected.
///      - Key-status vectors drive PqLib.keyStatus with raw returndata,
///        valid and malformed.
contract MldsaRealTest is AstragalTestBase {
    PqLibHarness internal harness;
    KeyStatusMock internal ksMock;

    function setUp() public override {
        vm.deal(address(this), 100 ether);
        vm.roll(100);
        // Same deploy as the base, but the verify precompile is the
        // triples-registered RealPqMock instead of MockPq.
        verifyMock = new RealPqMock();
        keysMock = new MockPq();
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
        views = new AstragalViews(address(core));
        harness = new PqLibHarness();
        ksMock = new KeyStatusMock();
    }

    // ---- FFI helpers (script/ffi/mldsa.mjs) ----

    function _ffiVerify(bytes memory pk, bytes memory msgBytes, bytes memory sig) internal returns (bool) {
        string[] memory args = new string[](6);
        args[0] = "node";
        args[1] = "script/ffi/mldsa.mjs";
        args[2] = "verify";
        args[3] = vm.toString(pk);
        args[4] = vm.toString(msgBytes);
        args[5] = vm.toString(sig);
        bytes memory out = vm.ffi(args);
        return out.length == 1 && out[0] == bytes1("1");
    }

    function _ffiSign(bytes32 seed, bytes memory msgBytes) internal returns (bytes memory pk, bytes memory sig) {
        string[] memory args = new string[](5);
        args[0] = "node";
        args[1] = "script/ffi/mldsa.mjs";
        args[2] = "sign";
        args[3] = vm.toString(seed);
        args[4] = vm.toString(msgBytes);
        bytes memory out = vm.ffi(args);
        pk = vm.parseJsonBytes(string(out), ".pk");
        sig = vm.parseJsonBytes(string(out), ".sig");
    }

    /// @notice Sign `digest` with the real library, register the key and the
    ///      proven triple, and return the signature. Deterministic: the same
    ///      (seed, digest) always yields the same pk/sig.
    function _realSign(address who, bytes32 seed, bytes32 digest) internal returns (bytes memory sig) {
        bytes memory msgB = harness.message(digest);
        (bytes memory pk, bytes memory s) = _ffiSign(seed, msgB);
        keysMock.registerKey(who, 1, pk, true);
        RealPqMock(address(verifyMock)).registerVerified(pk, msgB, s);
        return s;
    }

    function _keeperSeed(uint8 seat) internal pure returns (bytes32) {
        if (seat == 1) return keccak256("astragal-real-keeper1");
        if (seat == 2) return keccak256("astragal-real-keeper2");
        if (seat == 3) return keccak256("astragal-real-keeper3");
        return keccak256("astragal-real-keeper4");
    }

    function _claimRealSeat(uint8 seat) internal {
        address keeper = makeAddr(string(abi.encodePacked("keeper", uint8(48 + seat))));
        keepers[seat] = keeper;
        bytes32 kemKeyHash = keccak256(abi.encodePacked("kem", seat));
        uint64 deadline = uint64(block.number) + 1000;
        bytes32 digest = registry.digestSeatClaim(seat, keeper, kemKeyHash, keeper, deadline);
        bytes memory sig = _realSign(keeper, _keeperSeed(seat), digest);
        registry.claimSeat{value: KEEPER_BOND}(seat, keeper, kemKeyHash, keeper, deadline, sig);
    }

    function _commitRealGuest(uint64 r, address guest, bytes32 seed, uint256 secret)
        internal
        returns (bytes32 secretCommit)
    {
        secretCommit = keccak256(abi.encode(Domains.DOM_SECRET, block.chainid, address(core), r, guest, secret));
        uint64 deadline = uint64(block.number) + 1000;
        bytes32 digest = views.digestGuest(r, guest, secretCommit, deadline);
        bytes memory sig = _realSign(guest, seed, digest);
        core.commitGuest(r, guest, secretCommit, deadline, sig);
    }

    /// @notice Submit args packed in memory so the 9-arg commitAnchor call
    ///      stays under the legacy codegen stack limit.
    struct AnchorSubmit {
        uint64 r;
        address anchor;
        uint64 deadline;
        bytes sig;
    }

    function _commitRealAnchor(uint64 r, address anchor, bytes32 seed, uint256 secret, bytes32 dealSeed)
        internal
        returns (Dealing memory d)
    {
        d = makeDealing(r, anchor, secret, dealSeed);
        uint64 deadline = uint64(block.number) + 1000;
        bytes32 digest = views.digestAnchor(r, anchor, d.secretCommit, d.sharesRoot, d.envelopesRoot, anchor, deadline);
        bytes memory sig = _realSign(anchor, seed, digest);
        AnchorSubmit memory s;
        s.r = r;
        s.anchor = anchor;
        s.deadline = deadline;
        s.sig = sig;
        _submitAnchor(d, s);
    }

    function _submitAnchor(Dealing memory d, AnchorSubmit memory s) internal {
        bytes32[] memory sc = shareCommitsArray(d);
        core.commitAnchor{value: ANCHOR_BOND}(
            s.r, s.anchor, d.secretCommit, sc, d.envelopesRoot, s.anchor, s.deadline, s.sig, d.envelopes
        );
    }

    /// @notice Acks submitted by the test contract (msg.sender != keeper), so
    ///      the real-signature path in Astragal.ack is exercised, not the
    ///      keeper-direct shortcut.
    function _ackReal(uint64 r, uint8 anchorCount) internal {
        for (uint8 seat = 1; seat <= N; seat++) {
            if (keepers[seat] == address(0)) continue;
            uint8 mask = anchorCount == 0 ? 0 : uint8((uint256(1) << anchorCount) - 1);
            uint64 deadline = uint64(block.number) + 1000;
            bytes32 digest = views.digestAck(r, seat, keepers[seat], mask, deadline);
            bytes memory sig = _realSign(keepers[seat], _keeperSeed(seat), digest);
            core.ack(r, seat, mask, deadline, sig);
        }
    }

    // ---- fixture checks ----

    function _fixturePk(string memory json, string memory name) internal returns (bytes memory) {
        uint256 n = vm.parseJsonUint(json, ".identitiesCount");
        for (uint256 i; i < n; i++) {
            string memory base = string.concat(".identities[", vm.toString(i), "]");
            if (keccak256(bytes(vm.parseJsonString(json, string.concat(base, ".name")))) == keccak256(bytes(name))) {
                return vm.parseJsonBytes(json, string.concat(base, ".pk"));
            }
        }
        revert(string.concat("unknown fixture identity: ", name));
    }

    function testFixtureSignaturesVerifyViaFfi() public {
        string memory json = vm.readFile("test/fixtures/mldsa.json");
        uint256 n = vm.parseJsonUint(json, ".signaturesCount");
        assertEq(n, 16, "fixture signature count");
        for (uint256 i; i < n; i++) {
            string memory base = string.concat(".signatures[", vm.toString(i), "]");
            string memory name = vm.parseJsonString(json, string.concat(base, ".identity"));
            bytes memory pk = _fixturePk(json, name);
            assertEq(pk.length, 2592, "fixture pk length");
            bytes32 digest = vm.parseJsonBytes32(json, string.concat(base, ".digest"));
            bytes memory msgB = bytes(vm.parseJsonString(json, string.concat(base, ".msg")));
            assertEq(msgB.length, 99, "fixture msg length");
            // The signed bytes are exactly what the on-chain code builds.
            assertEq(msgB, harness.message(digest), "fixture msg != PqLib.message");
            bytes memory sig = vm.parseJsonBytes(json, string.concat(base, ".sig"));
            assertEq(sig.length, 4627, "fixture sig length");
            assertTrue(_ffiVerify(pk, msgB, sig), "real ML-DSA-87 verify failed");
        }
        // Negative control: the same signature over a tampered message fails.
        string memory b0 = ".signatures[0]";
        bytes memory pk0 = _fixturePk(json, vm.parseJsonString(json, string.concat(b0, ".identity")));
        bytes memory msg0 = bytes(vm.parseJsonString(json, string.concat(b0, ".msg")));
        bytes memory sig0 = vm.parseJsonBytes(json, string.concat(b0, ".sig"));
        msg0[10] = bytes1(uint8(msg0[10]) ^ 1);
        assertFalse(_ffiVerify(pk0, msg0, sig0), "tampered msg must not verify");
    }

    // ---- key-status vectors ----

    function testKeyStatusVectors() public {
        string memory json = vm.readFile("test/fixtures/keystatus.json");
        uint256 n = vm.parseJsonUint(json, ".count");
        assertEq(n, 13, "key-status vector count");
        for (uint256 i; i < n; i++) {
            string memory base = string.concat(".cases[", vm.toString(i), "]");
            string memory name = vm.parseJsonString(json, string.concat(base, ".name"));
            bytes memory ret = vm.parseJsonBytes(json, string.concat(base, ".returndata"));
            ksMock.setReturndata(ret);
            PqLib.KeyStatus memory st = harness.keyStatus(address(ksMock), address(this));
            string memory eBase = string.concat(base, ".expected");
            assertEq(st.ok, vm.parseJsonBool(json, string.concat(eBase, ".ok")), name);
            if (!st.ok) continue;
            assertEq(st.registered, vm.parseJsonBool(json, string.concat(eBase, ".registered")), name);
            assertEq(st.algoId, uint8(vm.parseJsonUint(json, string.concat(eBase, ".algoId"))), name);
            assertEq(st.possessionProven, vm.parseJsonBool(json, string.concat(eBase, ".possessionProven")), name);
            assertEq(st.pubkey, vm.parseJsonBytes(json, string.concat(eBase, ".pubkey")), name);
            // The checkKey ruling follows from the decoded fields.
            (PqLib.KeyCheck code,) = harness.checkKey(address(ksMock), address(this));
            bytes32 h = keccak256(bytes(name));
            if (h == keccak256("valid-registered-mldsa87")) {
                assertEq(uint8(code), uint8(PqLib.KeyCheck.Ok), name);
            } else if (h == keccak256("valid-unregistered")) {
                assertEq(uint8(code), uint8(PqLib.KeyCheck.NotRegistered), name);
            } else if (h == keccak256("valid-other-algo")) {
                assertEq(uint8(code), uint8(PqLib.KeyCheck.UnsupportedAlgo), name);
            } else if (h == keccak256("valid-unproven")) {
                assertEq(uint8(code), uint8(PqLib.KeyCheck.NotProven), name);
            } else if (h == keccak256("valid-short-pk")) {
                assertEq(uint8(code), uint8(PqLib.KeyCheck.BadKeyLength), name);
            }
        }
    }

    // ---- end-to-end round with real signatures ----

    function testRealRoundEndToEnd() public {
        for (uint8 seat = 1; seat <= 4; seat++) {
            _claimRealSeat(seat);
        }
        uint64 r = openRound();
        address guest = makeAddr("realGuest");
        address anchor = makeAddr("realAnchor");
        uint256 guestSecret = 1111;
        uint256 anchorSecret = 2222;
        bytes32 dealSeed = keccak256("astragal-real-deal");
        _commitRealGuest(r, guest, keccak256("astragal-real-guest"), guestSecret);
        Dealing memory d = _commitRealAnchor(r, anchor, keccak256("astragal-real-anchor"), anchorSecret, dealSeed);

        {
            (uint64 openBlock,,,,) = timingOf(r);
            assertEq(openBlock, 100, "round opens at 100");
        }
        {
            (, uint64 commitEnd,,,) = timingOf(r);
            rollTo(commitEnd);
        }
        // Guest reveal lives in the ACK window [commitEnd, ackEnd).
        core.revealGuest(r, guest, guestSecret);
        _ackReal(r, 1);
        {
            (,, uint64 ackEnd,,) = timingOf(r);
            rollTo(ackEnd);
        }
        {
            bytes32[] memory sc = shareCommitsArray(d);
            core.revealAnchor(r, anchor, anchorSecret, dealSeed, sc);
        }
        {
            (,,, uint64 revealEnd,) = timingOf(r);
            rollTo(revealEnd);
        }
        core.finalize(r);
        (bytes32 value, bool ready) = views.randomness(r);
        assertTrue(ready, "round ready");
        _checkRealRoundValue(r, anchor, anchorSecret, guest, guestSecret, value);
    }

    function _checkRealRoundValue(
        uint64 r,
        address anchor,
        uint256 anchorSecret,
        address guest,
        uint256 guestSecret,
        bytes32 value
    ) internal view {
        address[] memory aDealers = new address[](1);
        aDealers[0] = anchor;
        uint256[] memory aSecrets = new uint256[](1);
        aSecrets[0] = anchorSecret;
        address[] memory gDealers = new address[](1);
        gDealers[0] = guest;
        uint256[] memory gSecrets = new uint256[](1);
        gSecrets[0] = guestSecret;
        assertEq(value, expectedValueMixed(r, aDealers, aSecrets, gDealers, gSecrets), "real round value");
    }

    // ---- negative: the mock is not a rubber stamp ----

    function testUnregisteredTripleRejected() public {
        for (uint8 seat = 1; seat <= 4; seat++) {
            _claimRealSeat(seat);
        }
        uint64 r = openRound();
        address guest = makeAddr("realGuest");
        uint256 secret = 1111;
        bytes32 secretCommit = keccak256(abi.encode(Domains.DOM_SECRET, block.chainid, address(core), r, guest, secret));
        uint64 deadline = uint64(block.number) + 1000;
        bytes32 digest = views.digestGuest(r, guest, secretCommit, deadline);
        // Real signature, verified off-chain — but the triple is NOT
        // registered on the mock, so the contract must reject it.
        bytes memory msgB = harness.message(digest);
        (bytes memory pk, bytes memory sig) = _ffiSign(keccak256("astragal-real-guest"), msgB);
        assertTrue(_ffiVerify(pk, msgB, sig), "ffi sanity: real sig must verify");
        keysMock.registerKey(guest, 1, pk, true);
        vm.expectRevert(PqBase.BadSignature.selector);
        core.commitGuest(r, guest, secretCommit, deadline, sig);
    }
}
