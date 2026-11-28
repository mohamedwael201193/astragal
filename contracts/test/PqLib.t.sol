// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Test} from "forge-std/Test.sol";
import {PqLib} from "../src/libs/PqLib.sol";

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
