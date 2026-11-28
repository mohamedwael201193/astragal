// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Test} from "forge-std/Test.sol";
import {Shamir} from "../src/libs/Shamir.sol";

/// @title ShamirTest
/// @notice Property tests for the integer-relation interpolation check (Spec 3.4).
/// @dev No precomputed vectors here: the Horner evaluation and the no-inverse
///      interpolation relation are checked against each other. Cross-language
///      vectors (TS vs Solidity) live in test/Vectors.t.sol (Phase 1/3).
contract ShamirTest is Test {
    function testEvalAndInterpolateAllSubsets() public pure {
        uint256 s = 123456789;
        bytes32 seed = keccak256("astragal-test-seed-1");
        uint8 t = 3;
        uint256[5] memory ys;
        for (uint8 j = 1; j <= 5; j++) {
            ys[j - 1] = Shamir.evalAt(s, seed, t, j);
            assertLt(ys[j - 1], Shamir.P);
        }
        // Every 3-subset of 5 shares interpolates back to s.
        for (uint8 a = 1; a <= 3; a++) {
            for (uint8 b = a + 1; b <= 4; b++) {
                for (uint8 c = b + 1; c <= 5; c++) {
                    uint8[] memory xs = new uint8[](3);
                    xs[0] = a;
                    xs[1] = b;
                    xs[2] = c;
                    uint256[] memory ysv = new uint256[](3);
                    ysv[0] = ys[a - 1];
                    ysv[1] = ys[b - 1];
                    ysv[2] = ys[c - 1];
                    assertTrue(Shamir.checkInterpolation(xs, ysv, s), "subset must interpolate");
                }
            }
        }
    }

    function testTamperedShareFails() public pure {
        uint256 s = 987654321;
        bytes32 seed = keccak256("astragal-test-seed-2");
        uint8[] memory xs = new uint8[](3);
        xs[0] = 1;
        xs[1] = 3;
        xs[2] = 5;
        uint256[] memory ys = new uint256[](3);
        ys[0] = Shamir.evalAt(s, seed, 3, 1);
        ys[1] = Shamir.evalAt(s, seed, 3, 3);
        ys[2] = Shamir.evalAt(s, seed, 3, 5);
        assertTrue(Shamir.checkInterpolation(xs, ys, s));
        ys[1] = addmod(ys[1], 1, Shamir.P);
        assertFalse(Shamir.checkInterpolation(xs, ys, s), "tampered share must fail");
        ys[1] = Shamir.evalAt(s, seed, 3, 3);
        assertFalse(Shamir.checkInterpolation(xs, ys, s + 1), "wrong secret must fail");
    }

    function testBadInputsReturnFalse() public pure {
        uint8[] memory xs = new uint8[](3);
        xs[0] = 1;
        xs[1] = 2;
        xs[2] = 3;
        uint256[] memory ys = new uint256[](3);
        ys[0] = 11;
        ys[1] = 22;
        ys[2] = 33;
        assertFalse(Shamir.checkInterpolation(xs, ys, Shamir.P), "sClaim >= P must fail");
        ys[0] = Shamir.P;
        assertFalse(Shamir.checkInterpolation(xs, ys, 1), "y >= P must fail");
        ys[0] = 11;
        xs[1] = 1;
        assertFalse(Shamir.checkInterpolation(xs, ys, 1), "non-increasing xs must fail");
        xs[1] = 2;
        xs[0] = 0;
        assertFalse(Shamir.checkInterpolation(xs, ys, 1), "x = 0 must fail");
        uint8[] memory emptyXs = new uint8[](0);
        uint256[] memory emptyYs = new uint256[](0);
        assertFalse(Shamir.checkInterpolation(emptyXs, emptyYs, 1), "empty must fail");
        uint256[] memory shortYs = new uint256[](2);
        assertFalse(Shamir.checkInterpolation(xs, shortYs, 1), "length mismatch must fail");
    }

    function testFuzzInterpolation(uint256 sRaw, bytes32 seed) public pure {
        uint256 s = sRaw % Shamir.P;
        uint8 t = 3;
        uint256[] memory ys = new uint256[](5);
        for (uint8 j = 1; j <= 5; j++) {
            ys[j - 1] = Shamir.evalAt(s, seed, t, j);
        }
        uint8[] memory xs = new uint8[](3);
        xs[0] = 2;
        xs[1] = 4;
        xs[2] = 5;
        uint256[] memory ysv = new uint256[](3);
        ysv[0] = ys[1];
        ysv[1] = ys[3];
        ysv[2] = ys[4];
        assertTrue(Shamir.checkInterpolation(xs, ysv, s), "fuzz subset must interpolate");
        // A single altered share breaks it.
        ysv[0] = addmod(ysv[0], 7, Shamir.P);
        assertFalse(Shamir.checkInterpolation(xs, ysv, s), "fuzz tampered share must fail");
    }

    function testEvalIsDeterministic() public pure {
        bytes32 seed = keccak256("astragal-test-seed-3");
        assertEq(Shamir.evalAt(42, seed, 3, 2), Shamir.evalAt(42, seed, 3, 2));
        // A different seed gives a different polynomial.
        bytes32 seed2 = keccak256("astragal-test-seed-4");
        assertTrue(Shamir.evalAt(42, seed, 3, 2) != Shamir.evalAt(42, seed2, 3, 2));
    }
}
