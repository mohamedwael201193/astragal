// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Test} from "forge-std/Test.sol";
import {PqLib} from "../src/libs/PqLib.sol";
import {AstragalTestBase} from "./base/AstragalTestBase.sol";

/// @title PqLibTest
/// @notice Pure-function tests for PqLib (message bytes, constants).
/// @dev Precompile-path tests (verify/keyStatus/checkKey) need PrecompileMock
///      and live in test/PqLib.t.sol (Phase 3); this file covers only what
///      needs no precompile.
contract PqLibPureTest is Test {
    function testMessageIs99Bytes() public pure {
        bytes memory m = PqLib.message(bytes32(uint256(0x1234)));
        assertEq(m.length, 99, "pqMessage must be 99 bytes");
    }

    function testMessageIsZeroDigest() public pure {
        bytes memory m = PqLib.message(bytes32(0));
        bytes memory expected = bytes.concat(
            bytes("qorechain-msg-v1|qorechain-diana|0x"),
            bytes("0000000000000000000000000000000000000000000000000000000000000000")
        );
        assertEq(m.length, expected.length);
        assertEq(keccak256(m), keccak256(expected));
    }

    function testMessageLowercaseHex() public pure {
        bytes32 digest = bytes32(uint256(0xABCDEF));
        bytes memory m = PqLib.message(digest);
        // Last 64 bytes are lowercase hex of the digest: "...abcdef" at the end.
        assertEq(m[98], bytes1("f"));
        assertEq(m[97], bytes1("e"));
        assertEq(m[96], bytes1("d"));
        assertEq(m[95], bytes1("c"));
        assertEq(m[94], bytes1("b"));
        assertEq(m[93], bytes1("a"));
    }

    function testConstants() public pure {
        assertEq(PqLib.PK_LEN, 2592);
        assertEq(PqLib.SIG_LEN, 4627);
        assertEq(uint256(PqLib.ALGO_ML_DSA_87), 1);
    }
}

/// @notice Stand-in whose pqcVerify always reverts: exercises PqLib.verify's
///      `!success` branch (the mock precompile never reverts).
contract RevertingPq {
    fallback() external payable {
        revert("boom");
    }
}

/// @notice Stand-in that returns caller-chosen raw bytes from pqcKeyStatus:
///      exercises PqLib.keyStatus's malformed-data guards, which no canonical
///      ABI encoder can produce (bad offset, oversized key, unaligned tail).
contract RawPq {
    bytes internal ret;

    function setReturn(bytes calldata r) external {
        ret = r;
    }

    function pqcKeyStatus(address) external view {
        bytes memory r = ret;
        assembly ("memory-safe") {
            return(add(r, 32), mload(r))
        }
    }
}

/// @title PqLibPrecompileTest
/// @notice Precompile-path tests for PqLib.verify / keyStatus / checkKey
///      against the MockPq stand-in (the real 0x0A01/0x0A02 precompiles do
///      not exist on the local EVM). Closes the PqLib branch gap (1/15):
///      every guard in verify/keyStatus/checkKey is hit from both sides.
contract PqLibPrecompileTest is AstragalTestBase {
    address internal alice = makeAddr("pqAlice");
    address internal bob = makeAddr("pqBob");

    function _msg(bytes32 digest) internal pure returns (bytes memory) {
        return PqLib.message(digest);
    }

    // ---- verify ----

    function testVerifyValid() public view {
        bytes32 digest = keccak256("pq-verify-valid");
        bytes memory pk = mockPk(alice);
        bytes memory sig = mockSign(alice, digest);
        assertTrue(PqLib.verify(address(verifyMock), pk, sig, _msg(digest)));
    }

    function testVerifyTamperedMsg() public view {
        bytes32 digest = keccak256("pq-verify-valid");
        bytes memory pk = mockPk(alice);
        bytes memory sig = mockSign(alice, digest);
        assertFalse(PqLib.verify(address(verifyMock), pk, sig, _msg(keccak256("other"))));
    }

    function testVerifyWrongSize() public view {
        bytes memory pk = mockPk(alice);
        bytes memory sig = mockSign(alice, keccak256("x"));
        assertFalse(PqLib.verify(address(verifyMock), new bytes(1), sig, _msg(keccak256("x"))));
        assertFalse(PqLib.verify(address(verifyMock), pk, new bytes(1), _msg(keccak256("x"))));
    }

    function testVerifyBogusPc() public view {
        bytes memory pk = mockPk(alice);
        bytes memory sig = mockSign(alice, keccak256("x"));
        // No code at the address: staticcall succeeds with empty returndata,
        // so ret.length != 32 → false.
        assertFalse(PqLib.verify(address(0x1234), pk, sig, _msg(keccak256("x"))));
    }

    function testVerifyRevertingPc() public {
        RevertingPq rev = new RevertingPq();
        bytes memory pk = mockPk(alice);
        bytes memory sig = mockSign(alice, keccak256("x"));
        assertFalse(PqLib.verify(address(rev), pk, sig, _msg(keccak256("x"))));
    }

    // ---- keyStatus ----

    function testKeyStatusRegistered() public {
        registerKey(alice);
        PqLib.KeyStatus memory st = PqLib.keyStatus(address(keysMock), alice);
        assertTrue(st.ok);
        assertTrue(st.registered);
        assertEq(st.algoId, 1);
        assertTrue(st.possessionProven);
        assertEq(st.pubkey, mockPk(alice));
    }

    function testKeyStatusUnregistered() public view {
        PqLib.KeyStatus memory st = PqLib.keyStatus(address(keysMock), bob);
        assertTrue(st.ok);
        assertFalse(st.registered);
        assertEq(st.algoId, 0);
        assertFalse(st.possessionProven);
        assertEq(st.pubkey.length, 0);
    }

    function testKeyStatusBogusPc() public view {
        PqLib.KeyStatus memory st = PqLib.keyStatus(address(0x1234), alice);
        assertFalse(st.ok);
    }

    function testKeyStatusRevertingPc() public {
        RevertingPq rev = new RevertingPq();
        PqLib.KeyStatus memory st = PqLib.keyStatus(address(rev), alice);
        assertFalse(st.ok);
    }

    function testKeyStatusMalformed() public {
        RawPq raw = new RawPq();
        // registered > 1.
        raw.setReturn(abi.encode(uint256(2), uint256(1), uint256(128), uint256(1), uint256(0)));
        assertFalse(PqLib.keyStatus(address(raw), alice).ok);
        // Offset != 0x80.
        raw.setReturn(abi.encode(uint256(1), uint256(1), uint256(64), uint256(1), uint256(0)));
        assertFalse(PqLib.keyStatus(address(raw), alice).ok);
        // Declared key longer than MAX_PUBKEY_LEN (8192).
        raw.setReturn(abi.encode(uint256(1), uint256(1), uint256(128), uint256(1), uint256(8193)));
        assertFalse(PqLib.keyStatus(address(raw), alice).ok);
        // Declared key longer than the returned bytes (n < 160 + len).
        raw.setReturn(abi.encode(uint256(1), uint256(1), uint256(128), uint256(1), uint256(100)));
        assertFalse(PqLib.keyStatus(address(raw), alice).ok);
        // Tail not a whole number of words (161 bytes total).
        raw.setReturn(bytes.concat(abi.encode(uint256(1), uint256(1), uint256(128), uint256(1), uint256(0)), bytes1(0)));
        assertFalse(PqLib.keyStatus(address(raw), alice).ok);
        // Tail 32 bytes past the key (192 bytes, len 0).
        raw.setReturn(bytes.concat(abi.encode(uint256(1), uint256(1), uint256(128), uint256(1), uint256(0)), new bytes(32)));
        assertFalse(PqLib.keyStatus(address(raw), alice).ok);
    }

    // ---- checkKey: every code ----

    function testCheckKeyUnavailable() public view {
        (PqLib.KeyCheck code, bytes memory pk) = PqLib.checkKey(address(0x1234), alice);
        assertEq(uint256(code), uint256(PqLib.KeyCheck.Unavailable));
        assertEq(pk.length, 0);
    }

    function testCheckKeyNotRegistered() public view {
        (PqLib.KeyCheck code,) = PqLib.checkKey(address(keysMock), bob);
        assertEq(uint256(code), uint256(PqLib.KeyCheck.NotRegistered));
    }

    function testCheckKeyUnsupportedAlgo() public {
        keysMock.registerKey(bob, 2, mockPk(bob), true);
        (PqLib.KeyCheck code,) = PqLib.checkKey(address(keysMock), bob);
        assertEq(uint256(code), uint256(PqLib.KeyCheck.UnsupportedAlgo));
    }

    function testCheckKeyBadKeyLength() public {
        keysMock.registerKey(bob, 1, new bytes(100), true);
        (PqLib.KeyCheck code,) = PqLib.checkKey(address(keysMock), bob);
        assertEq(uint256(code), uint256(PqLib.KeyCheck.BadKeyLength));
    }

    function testCheckKeyNotProven() public {
        keysMock.registerKey(bob, 1, mockPk(bob), false);
        (PqLib.KeyCheck code,) = PqLib.checkKey(address(keysMock), bob);
        assertEq(uint256(code), uint256(PqLib.KeyCheck.NotProven));
    }

    function testCheckKeyOk() public {
        registerKey(bob);
        (PqLib.KeyCheck code, bytes memory pk) = PqLib.checkKey(address(keysMock), bob);
        assertEq(uint256(code), uint256(PqLib.KeyCheck.Ok));
        assertEq(pk, mockPk(bob));
    }
}
