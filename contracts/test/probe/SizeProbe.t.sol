// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {SizeProbe} from "../../src/probe/SizeProbe.sol";

/// @title SizeProbeTest
/// @notice Pins the P7 size probe (the only src file at 0% coverage): the
///      filler length is observable and ping() returns the marker hash.
contract SizeProbeTest is Test {
    SizeProbe internal probe;

    function setUp() public {
        probe = new SizeProbe();
    }

    function testFillerLengthPositive() public view {
        assertGt(probe.fillerLength(), 0);
    }

    function testPing() public view {
        assertEq(probe.ping(), keccak256("size-probe"));
    }
}
