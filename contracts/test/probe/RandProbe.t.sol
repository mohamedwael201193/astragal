// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {Vm} from "forge-std/Vm.sol";
import {RandProbe} from "../../src/probe/RandProbe.sol";

/// @title RandProbeTest
/// @notice Foundry guard for the P1 probe artifact (Judge 2 C-3 lesson: the
///      deployed contract must match the repo artifact — this test pins the
///      artifact's behavior in CI). The live proof stays the mined snaps
///      (P1 PASS, 2026-11-29); this test pins snap/peek/event layout.
contract RandProbeTest is Test {
    RandProbe internal probe;
    bytes32 internal constant SNAP_TOPIC =
        keccak256("Snap(bytes32,bytes32,bytes32,bytes32,bytes32,uint256,address,uint256,uint256)");

    function setUp() public {
        vm.roll(1000);
        probe = new RandProbe();
    }

    function testSnapAndPeek() public {
        vm.prevrandao(bytes32(type(uint256).max));
        probe.snap();
        probe.snap();
        probe.snap();
        (
            bytes32 bh1,
            bytes32 bh2,
            bytes32 bh5,
            bytes32 bh100,
            bytes32 pr,
            uint256 ts,
            address cb,
            uint256 bf,
            uint256 cid
        ) = probe.peek();
        // peek() returns the same EVM context a mined snap() records.
        assertEq(bh1, blockhash(block.number - 1));
        assertEq(bh2, blockhash(block.number - 2));
        assertEq(bh5, blockhash(block.number - 5));
        assertEq(bh100, blockhash(block.number - 100));
        assertEq(pr, bytes32(type(uint256).max));
        assertEq(ts, block.timestamp);
        assertEq(cb, block.coinbase);
        assertEq(bf, block.basefee);
        assertEq(cid, block.chainid);
    }

    function testSnapEventTopic() public {
        (bytes32 bh1,,,,,,,,) = probe.peek();
        vm.recordLogs();
        probe.snap();
        Vm.Log[] memory logs = vm.getRecordedLogs();
        assertEq(logs.length, 1);
        assertEq(logs[0].topics[0], SNAP_TOPIC);
        assertEq(logs[0].topics[1], bh1); // blockhash1 indexed, matches peek
    }
}
