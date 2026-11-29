// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {AstragalTestBase} from "./base/AstragalTestBase.sol";
import {Shamir} from "../src/libs/Shamir.sol";
import {AstragalRaffle} from "../src/AstragalRaffle.sol";
import {AstragalDice} from "../src/consumers/AstragalDice.sol";

/// @title VectorsTest
/// @notice Cross-language proof: the TypeScript reference implementation in
///      packages/proto must agree byte-for-byte with the on-chain libraries,
///      and the deployed view functions must agree with the test-side
///      formulas. Vectors are generated deterministically by
///      packages/proto/gen-vectors.mjs (fixed seed — same input, same output).
///      The test-side formulas below re-implement the abi.encode layouts
///      independently of the contracts, so a layout drift on either side
///      shows up as a mismatch here.
contract VectorsTest is AstragalTestBase {
    uint256 internal constant P = type(uint256).max - 188; // 2^256 - 189

    AstragalRaffle internal raffle;
    AstragalDice internal dice;

    // Digest-vector meta (state, not stack — helper frames stay small).
    uint256 internal vChainid;
    address internal vCore;
    address internal vReg;
    address internal vRaffle;
    address internal vDice;

    function setUp() public override {
        super.setUp();
        raffle = new AstragalRaffle(address(verifyMock), address(keysMock), address(views));
        dice = new AstragalDice(address(verifyMock), address(keysMock), address(views));
    }

    // ---- test-side digest formulas (independent re-implementation) ----

    function _fSecretCommit(uint256 chainid, address coreAddr, uint64 r, address dealer, uint256 secret)
        internal
        pure
        returns (bytes32)
    {
        return keccak256(abi.encode(keccak256("ASTRAGAL_SECRET_V1"), chainid, coreAddr, r, dealer, secret));
    }

    function _fShareCommit(uint256 chainid, address coreAddr, uint64 r, address anchor, uint8 seat, uint256 y)
        internal
        pure
        returns (bytes32)
    {
        return keccak256(abi.encode(keccak256("ASTRAGAL_SHARE_V1"), chainid, coreAddr, r, anchor, seat, y));
    }

    function _fGuestDigest(uint256 chainid, address coreAddr, uint64 r, address guest, bytes32 commit, uint64 deadline)
        internal
        pure
        returns (bytes32)
    {
        return
            keccak256(abi.encode(keccak256("ASTRAGAL_GUEST_COMMIT_V1"), chainid, coreAddr, r, guest, commit, deadline));
    }

    function _fAnchorDigest(
        uint256 chainid,
        address coreAddr,
        uint64 r,
        address anchor,
        bytes32 commit,
        bytes32 sharesRoot,
        bytes32 envelopesRoot,
        address refundTo,
        uint256 bond,
        uint64 deadline
    ) internal pure returns (bytes32) {
        return keccak256(
            abi.encode(
                keccak256("ASTRAGAL_ANCHOR_COMMIT_V1"),
                chainid,
                coreAddr,
                r,
                anchor,
                commit,
                sharesRoot,
                envelopesRoot,
                refundTo,
                bond,
                deadline
            )
        );
    }

    function _fAckDigest(
        uint256 chainid,
        address coreAddr,
        uint64 r,
        uint8 seat,
        address keeper,
        uint8 mask,
        uint64 deadline
    ) internal pure returns (bytes32) {
        return keccak256(abi.encode(keccak256("ASTRAGAL_ACK_V1"), chainid, coreAddr, r, seat, keeper, mask, deadline));
    }

    function _fSeatClaimDigest(
        uint256 chainid,
        address reg,
        uint8 seat,
        address keeper,
        bytes32 kemKeyHash,
        address refundTo,
        uint256 nonce,
        uint64 deadline
    ) internal pure returns (bytes32) {
        return keccak256(
            abi.encode(
                keccak256("ASTRAGAL_SEAT_CLAIM_V1"), chainid, reg, seat, keeper, kemKeyHash, refundTo, nonce, deadline
            )
        );
    }

    function _fSeatLeaveDigest(uint256 chainid, address reg, uint8 seat, address keeper, uint256 nonce, uint64 deadline)
        internal
        pure
        returns (bytes32)
    {
        return keccak256(abi.encode(keccak256("ASTRAGAL_SEAT_LEAVE_V1"), chainid, reg, seat, keeper, nonce, deadline));
    }

    function _fRaffleEntryDigest(
        uint256 chainid,
        address raffleAddr,
        uint256 raffleId,
        address entrant,
        uint64 deadline
    ) internal pure returns (bytes32) {
        return keccak256(
            abi.encode(keccak256("ASTRAGAL_RAFFLE_ENTRY_V1"), chainid, raffleAddr, raffleId, entrant, deadline)
        );
    }

    function _fDicePlayDigest(uint256 chainid, address diceAddr, uint64 round, address player, uint64 deadline)
        internal
        pure
        returns (bytes32)
    {
        return keccak256(abi.encode(keccak256("ASTRAGAL_DICE_PLAY_V1"), chainid, diceAddr, round, player, deadline));
    }

    function _fTerm(uint64 r, address dealer, uint256 secret) internal pure returns (bytes32) {
        return keccak256(abi.encode(keccak256("ASTRAGAL_TERM_V1"), r, dealer, secret));
    }

    function _fRoundValue(uint256 chainid, address coreAddr, uint64 r, bytes32 acc, uint256 anchors, uint256 guests)
        internal
        pure
        returns (bytes32)
    {
        return keccak256(abi.encode(keccak256("ASTRAGAL_OUT_V1"), chainid, coreAddr, r, acc, anchors, guests));
    }

    function _fDerive(bytes32 value, address consumer, bytes32 salt) internal pure returns (bytes32) {
        return keccak256(abi.encode(keccak256("ASTRAGAL_DERIVE_V1"), value, consumer, salt));
    }

    // ---- JSON helpers ----

    function _p(string memory base, string memory key) internal pure returns (string memory) {
        return string.concat(base, ".", key);
    }

    function _u(string memory json, string memory path) internal pure returns (uint256) {
        return vm.parseJsonUint(json, path);
    }

    function _a(string memory json, string memory path) internal pure returns (address) {
        return vm.parseJsonAddress(json, path);
    }

    function _b(string memory json, string memory path) internal pure returns (bytes32) {
        return vm.parseJsonBytes32(json, path);
    }

    // ---- Shamir vectors ----

    function testShamirVectors() public view {
        string memory json = vm.readFile("../packages/proto/vectors/shamir.json");
        uint256 n = _u(json, ".count");
        assertEq(n, 8, "shamir vector count");
        for (uint256 i; i < n; i++) {
            string memory base = string.concat(".cases[", vm.toString(i), "]");
            uint256 t = _u(json, _p(base, "t"));
            uint256 secret = _u(json, _p(base, "secret"));
            bytes32 seed = _b(json, _p(base, "seed"));
            uint256 ns = _u(json, _p(base, "sharesCount"));

            // Every share value must be reproduced by the on-chain polynomial.
            uint8[] memory xs = new uint8[](t);
            uint256[] memory ys = new uint256[](t);
            uint256 nrf = _u(json, _p(base, "recoverCount"));
            assertEq(nrf, t, "recoverFrom length");
            for (uint256 j; j < ns; j++) {
                string memory sb = string.concat(base, ".shares[", vm.toString(j), "]");
                uint256 x = _u(json, _p(sb, "x"));
                uint256 y = _u(json, _p(sb, "y"));
                assertEq(Shamir.evalAt(secret, seed, uint8(t), uint8(x)), y, "evalAt mismatch");
            }
            // Recovery subset: the shares named in recoverFrom.
            for (uint256 j; j < nrf; j++) {
                uint256 x = _u(json, string.concat(base, ".recoverFrom[", vm.toString(j), "]"));
                string memory sb = string.concat(base, ".shares[", vm.toString(x - 1), "]");
                xs[j] = uint8(x);
                ys[j] = _u(json, _p(sb, "y"));
            }
            assertEq(
                Shamir.checkInterpolation(xs, ys, secret), vm.parseJsonBool(json, _p(base, "checkTrue")), "checkTrue"
            );
            assertEq(
                Shamir.checkInterpolation(xs, ys, (secret + 1) % P),
                vm.parseJsonBool(json, _p(base, "checkWrongSecret")),
                "checkWrongSecret"
            );
            uint256[] memory ysBad = new uint256[](t);
            for (uint256 j; j < t; j++) {
                ysBad[j] = ys[j];
            }
            ysBad[0] = (ysBad[0] + 1) % P;
            assertEq(
                Shamir.checkInterpolation(xs, ysBad, secret),
                vm.parseJsonBool(json, _p(base, "checkTampered")),
                "checkTampered"
            );
            // The TS Lagrange recovery must equal the secret the chain checks.
            assertEq(_u(json, _p(base, "recovered")), secret, "recovered secret");
        }
    }

    // ---- digest vectors ----

    function testDigestVectors() public {
        string memory json = vm.readFile("../packages/proto/vectors/digests.json");
        vChainid = _u(json, ".meta.chainid");
        vCore = _a(json, ".meta.core");
        vReg = _a(json, ".meta.registry");
        vRaffle = _a(json, ".meta.raffle");
        vDice = _a(json, ".meta.dice");
        _checkDomainTags(json);

        uint256 n = _u(json, ".count");
        assertEq(n, 11, "digest vector count");
        for (uint256 i; i < n; i++) {
            string memory base = string.concat(".cases[", vm.toString(i), "]");
            string memory inBase = string.concat(base, ".inputs");
            string memory name = vm.parseJsonString(json, _p(base, "name"));
            bytes32 h = keccak256(bytes(name));
            if (h == keccak256("pqMessage-guestDigest")) {
                string memory value = vm.parseJsonString(json, _p(base, "value"));
                _checkPqMessage(json, inBase, value);
                continue;
            }
            bytes32 expected = _b(json, _p(base, "value"));
            if (h == keccak256("secretCommit")) {
                _checkSecretCommit(json, inBase, expected);
            } else if (h == keccak256("shareCommit-seat1")) {
                _checkShareCommit(json, inBase, expected);
            } else if (h == keccak256("guestDigest")) {
                _checkGuestDigest(json, inBase, expected);
            } else if (h == keccak256("anchorDigest")) {
                _checkAnchorDigest(json, inBase, expected);
            } else if (h == keccak256("ackDigest")) {
                _checkAckDigest(json, inBase, expected);
            } else if (h == keccak256("seatClaimDigest-nonce0") || h == keccak256("seatClaimDigest-nonce3")) {
                _checkSeatClaimDigest(json, inBase, expected);
            } else if (h == keccak256("seatLeaveDigest")) {
                _checkSeatLeaveDigest(json, inBase, expected);
            } else if (h == keccak256("raffleEntryDigest")) {
                _checkRaffleEntryDigest(json, inBase, expected);
            } else if (h == keccak256("dicePlayDigest")) {
                _checkDicePlayDigest(json, inBase, expected);
            } else {
                revert(string.concat("unknown vector case: ", name));
            }
        }
    }

    /// @notice Domain tags: TS keccak of the ASCII name must equal the on-chain tag.
    function _checkDomainTags(string memory json) internal pure {
        assertEq(_b(json, ".domains.DOM_SECRET"), keccak256("ASTRAGAL_SECRET_V1"));
        assertEq(_b(json, ".domains.DOM_SHARE"), keccak256("ASTRAGAL_SHARE_V1"));
        assertEq(_b(json, ".domains.DOM_COEF"), keccak256("ASTRAGAL_COEF_V1"));
        assertEq(_b(json, ".domains.DOM_TERM"), keccak256("ASTRAGAL_TERM_V1"));
        assertEq(_b(json, ".domains.DOM_OUT"), keccak256("ASTRAGAL_OUT_V1"));
        assertEq(_b(json, ".domains.DOM_DERIVE"), keccak256("ASTRAGAL_DERIVE_V1"));
        assertEq(_b(json, ".domains.DOM_GUEST_COMMIT"), keccak256("ASTRAGAL_GUEST_COMMIT_V1"));
        assertEq(_b(json, ".domains.DOM_ANCHOR_COMMIT"), keccak256("ASTRAGAL_ANCHOR_COMMIT_V1"));
        assertEq(_b(json, ".domains.DOM_ACK"), keccak256("ASTRAGAL_ACK_V1"));
        assertEq(_b(json, ".domains.DOM_SEAT_CLAIM"), keccak256("ASTRAGAL_SEAT_CLAIM_V1"));
        assertEq(_b(json, ".domains.DOM_SEAT_LEAVE"), keccak256("ASTRAGAL_SEAT_LEAVE_V1"));
        assertEq(_b(json, ".domains.DOM_RAFFLE_ENTRY"), keccak256("ASTRAGAL_RAFFLE_ENTRY_V1"));
        assertEq(_b(json, ".domains.DOM_DICE_PLAY"), keccak256("ASTRAGAL_DICE_PLAY_V1"));
        assertEq(_b(json, ".domains.DOM_MIX"), keccak256("ASTRAGAL_MIX_V1"));
    }

    function _checkSecretCommit(string memory json, string memory inBase, bytes32 expected) internal view {
        uint64 r = uint64(_u(json, _p(inBase, "r")));
        address dealer = _a(json, _p(inBase, "dealer"));
        uint256 secret = _u(json, _p(inBase, "secret"));
        assertEq(expected, _fSecretCommit(vChainid, vCore, r, dealer, secret), "secretCommit");
    }

    function _checkShareCommit(string memory json, string memory inBase, bytes32 expected) internal view {
        uint64 r = uint64(_u(json, _p(inBase, "r")));
        address anchor = _a(json, _p(inBase, "anchor"));
        uint8 seat = uint8(_u(json, _p(inBase, "seat")));
        uint256 y = _u(json, _p(inBase, "y"));
        assertEq(expected, _fShareCommit(vChainid, vCore, r, anchor, seat, y), "shareCommit");
    }

    function _checkGuestDigest(string memory json, string memory inBase, bytes32 expected) internal view {
        uint64 r = uint64(_u(json, _p(inBase, "r")));
        address guest = _a(json, _p(inBase, "guest"));
        bytes32 commit = _b(json, _p(inBase, "secretCommit"));
        uint64 deadline = uint64(_u(json, _p(inBase, "deadline")));
        assertEq(expected, _fGuestDigest(vChainid, vCore, r, guest, commit, deadline), "guestDigest");
    }

    struct AnchorInputs {
        uint64 r;
        address anchor;
        bytes32 secretCommit;
        bytes32 sharesRoot;
        bytes32 envelopesRoot;
        address refundTo;
        uint256 bond;
        uint64 deadline;
    }

    function _checkAnchorDigest(string memory json, string memory inBase, bytes32 expected) internal view {
        AnchorInputs memory inp;
        inp.r = uint64(_u(json, _p(inBase, "r")));
        inp.anchor = _a(json, _p(inBase, "anchor"));
        inp.secretCommit = _b(json, _p(inBase, "secretCommit"));
        inp.sharesRoot = _b(json, _p(inBase, "sharesRoot"));
        inp.envelopesRoot = _b(json, _p(inBase, "envelopesRoot"));
        inp.refundTo = _a(json, _p(inBase, "refundTo"));
        inp.bond = _u(json, _p(inBase, "anchorBond"));
        inp.deadline = uint64(_u(json, _p(inBase, "deadline")));
        bytes32 computed = _fAnchorDigest(
            vChainid,
            vCore,
            inp.r,
            inp.anchor,
            inp.secretCommit,
            inp.sharesRoot,
            inp.envelopesRoot,
            inp.refundTo,
            inp.bond,
            inp.deadline
        );
        assertEq(expected, computed, "anchorDigest");
    }

    function _checkAckDigest(string memory json, string memory inBase, bytes32 expected) internal view {
        uint64 r = uint64(_u(json, _p(inBase, "r")));
        uint8 seat = uint8(_u(json, _p(inBase, "seat")));
        address keeper = _a(json, _p(inBase, "keeper"));
        uint8 mask = uint8(_u(json, _p(inBase, "mask")));
        uint64 deadline = uint64(_u(json, _p(inBase, "deadline")));
        assertEq(expected, _fAckDigest(vChainid, vCore, r, seat, keeper, mask, deadline), "ackDigest");
    }

    struct SeatClaimInputs {
        uint8 seat;
        address keeper;
        bytes32 kemKeyHash;
        address refundTo;
        uint256 nonce;
        uint64 deadline;
    }

    function _checkSeatClaimDigest(string memory json, string memory inBase, bytes32 expected) internal view {
        SeatClaimInputs memory inp;
        inp.seat = uint8(_u(json, _p(inBase, "seat")));
        inp.keeper = _a(json, _p(inBase, "keeper"));
        inp.kemKeyHash = _b(json, _p(inBase, "kemKeyHash"));
        inp.refundTo = _a(json, _p(inBase, "refundTo"));
        inp.nonce = _u(json, _p(inBase, "nonce"));
        inp.deadline = uint64(_u(json, _p(inBase, "deadline")));
        bytes32 computed = _fSeatClaimDigest(
            vChainid, vReg, inp.seat, inp.keeper, inp.kemKeyHash, inp.refundTo, inp.nonce, inp.deadline
        );
        assertEq(expected, computed, "seatClaimDigest");
    }

    function _checkSeatLeaveDigest(string memory json, string memory inBase, bytes32 expected) internal view {
        uint8 seat = uint8(_u(json, _p(inBase, "seat")));
        address keeper = _a(json, _p(inBase, "keeper"));
        uint256 nonce = _u(json, _p(inBase, "nonce"));
        uint64 deadline = uint64(_u(json, _p(inBase, "deadline")));
        assertEq(expected, _fSeatLeaveDigest(vChainid, vReg, seat, keeper, nonce, deadline), "seatLeaveDigest");
    }

    function _checkRaffleEntryDigest(string memory json, string memory inBase, bytes32 expected) internal view {
        uint256 raffleId = _u(json, _p(inBase, "raffleId"));
        address entrant = _a(json, _p(inBase, "entrant"));
        uint64 deadline = uint64(_u(json, _p(inBase, "deadline")));
        assertEq(expected, _fRaffleEntryDigest(vChainid, vRaffle, raffleId, entrant, deadline), "raffleEntryDigest");
    }

    function _checkDicePlayDigest(string memory json, string memory inBase, bytes32 expected) internal view {
        uint64 round = uint64(_u(json, _p(inBase, "round")));
        address player = _a(json, _p(inBase, "player"));
        uint64 deadline = uint64(_u(json, _p(inBase, "deadline")));
        assertEq(expected, _fDicePlayDigest(vChainid, vDice, round, player, deadline), "dicePlayDigest");
    }

    function _checkPqMessage(string memory json, string memory inBase, string memory expected) internal pure {
        bytes32 digest = _b(json, _p(inBase, "digest"));
        string memory message = string.concat("qorechain-msg-v1|qorechain-diana|", vm.toString(digest));
        assertEq(expected, message, "pqMessage");
    }

    function _checkDerive(string memory json, string memory db, bytes32 value) internal pure {
        address consumer = _a(json, _p(db, "consumer"));
        bytes32 salt = _b(json, _p(db, "salt"));
        bytes32 expected = _b(json, _p(db, "value"));
        assertEq(_fDerive(value, consumer, salt), expected, "derive mismatch");
    }

    // ---- recompute vectors ----

    function testRecomputeVectors() public view {
        string memory json = vm.readFile("../packages/proto/vectors/recompute.json");
        uint256 n = _u(json, ".count");
        assertEq(n, 3, "recompute vector count");
        for (uint256 i; i < n; i++) {
            _checkRecomputeCase(json, i);
        }
    }

    function _checkRecomputeCase(string memory json, uint256 i) internal pure {
        uint256 chainid = _u(json, ".meta.chainid");
        address coreAddr = _a(json, ".meta.core");
        string memory base = string.concat(".cases[", vm.toString(i), "]");
        uint64 r = uint64(_u(json, _p(base, "r")));
        uint256 nt = _u(json, _p(base, "termsCount"));
        bytes32 acc = bytes32(0);
        for (uint256 j; j < nt; j++) {
            string memory tb = string.concat(base, ".terms[", vm.toString(j), "]");
            address dealer = _a(json, _p(tb, "dealer"));
            uint256 secret = _u(json, _p(tb, "secret"));
            assertEq(_fTerm(r, dealer, secret), _b(json, _p(tb, "term")), "term mismatch");
            acc = acc ^ _fTerm(r, dealer, secret);
        }
        assertEq(acc, _b(json, _p(base, "acc")), "acc mismatch");
        uint256 anchors = _u(json, _p(base, "anchorsIncluded"));
        uint256 guests = _u(json, _p(base, "guestsIncluded"));
        bytes32 expected = _b(json, _p(base, "value"));
        bytes32 computed = _fRoundValue(chainid, coreAddr, r, acc, anchors, guests);
        assertEq(computed, expected, "round value mismatch");
        bytes32 value = expected;
        _checkDerives(json, base, value);
    }

    function _checkDerives(string memory json, string memory base, bytes32 value) internal pure {
        uint256 nd = _u(json, _p(base, "derivesCount"));
        for (uint256 j; j < nd; j++) {
            string memory db = string.concat(base, ".derives[", vm.toString(j), "]");
            _checkDerive(json, db, value);
        }
    }

    // ---- deployed view functions agree with the test-side formulas ----

    function testLiveCoreDigests() public {
        address guest = makeAddr("liveGuest");
        address keeper = makeAddr("liveKeeper");
        address refundTo = makeAddr("liveRefund");
        bytes32 commit = bytes32(uint256(0x1234));
        bytes32 sharesRoot = bytes32(uint256(0x5678));
        bytes32 envelopesRoot = bytes32(uint256(0x9abc));
        uint64 r = 7;
        uint64 deadline = 1100;

        {
            bytes32 liveGuest = views.digestGuest(r, guest, commit, deadline);
            bytes32 expectGuest = _fGuestDigest(block.chainid, address(core), r, guest, commit, deadline);
            assertEq(liveGuest, expectGuest, "live digestGuest");
        }
        {
            bytes32 liveAnchor = views.digestAnchor(r, guest, commit, sharesRoot, envelopesRoot, refundTo, deadline);
            bytes32 expectAnchor = _fAnchorDigest(
                block.chainid,
                address(core),
                r,
                guest,
                commit,
                sharesRoot,
                envelopesRoot,
                refundTo,
                ANCHOR_BOND,
                deadline
            );
            assertEq(liveAnchor, expectAnchor, "live digestAnchor");
        }
        {
            bytes32 liveAck = views.digestAck(r, 1, keeper, 1, deadline);
            bytes32 expectAck = _fAckDigest(block.chainid, address(core), r, 1, keeper, 1, deadline);
            assertEq(liveAck, expectAck, "live digestAck");
        }
    }

    function testLiveRegistryConsumerDigests() public {
        address guest = makeAddr("liveGuest");
        address keeper = makeAddr("liveKeeper");
        address refundTo = makeAddr("liveRefund");
        bytes32 kemHash = keccak256("kem-live");
        uint64 r = 7;
        uint64 deadline = 1100;

        // Seat 1 is unclaimed in this test, so its claim nonce is 0.
        {
            bytes32 liveClaim = registry.digestSeatClaim(1, keeper, kemHash, refundTo, deadline);
            bytes32 expectClaim =
                _fSeatClaimDigest(block.chainid, address(registry), 1, keeper, kemHash, refundTo, 0, deadline);
            assertEq(liveClaim, expectClaim, "live digestSeatClaim");
        }
        {
            bytes32 liveLeave = registry.digestSeatLeave(1, keeper, deadline);
            bytes32 expectLeave = _fSeatLeaveDigest(block.chainid, address(registry), 1, keeper, 0, deadline);
            assertEq(liveLeave, expectLeave, "live digestSeatLeave");
        }
        {
            bytes32 liveEntry = raffle.digestEntry(1, guest, deadline);
            bytes32 expectEntry = _fRaffleEntryDigest(block.chainid, address(raffle), 1, guest, deadline);
            assertEq(liveEntry, expectEntry, "live digestEntry");
        }
        {
            bytes32 livePlay = dice.digestPlay(r, guest, deadline);
            bytes32 expectPlay = _fDicePlayDigest(block.chainid, address(dice), r, guest, deadline);
            assertEq(livePlay, expectPlay, "live digestPlay");
        }
    }
}
