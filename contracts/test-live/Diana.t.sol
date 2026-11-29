// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";

/// @title DianaLiveTest
/// @notice Live proof suite (FOUNDRY_PROFILE=live forge test): raw eth_call
///      via vm.rpc against the Diana RPC — no fork, no spend. Reaches the
///      REAL precompiles 0x0A01 (pqcVerify) and 0x0A02 (pqcKeyStatus).
///      - pqcKeyStatus for the main test wallet (registered ML-DSA-87, pk
///        2,592 B) and for an unregistered address (P20 vectors).
///      - pqcVerify of a real noble-generated ML-DSA-87 fixture signature
///        against the LIVE precompile (true), and a tampered message (false).
///      These tests need network access to https://evm-testnet.qore.host;
///      they are NOT part of the default suite (offline CI must stay green).
contract DianaLiveTest is Test {
    string internal constant RPC = "diana";
    address internal constant VERIFY_PC = address(0x0000000000000000000000000000000000000a01);
    address internal constant KEYS_PC = address(0x0000000000000000000000000000000000000a02);
    address internal constant MAIN_WALLET = 0x8ab5CE4fcd45cC69FEe31Ea6E9e6222C1e18bBDd;

    function _toHex(bytes memory data) internal pure returns (string memory) {
        bytes memory hexChars = "0123456789abcdef";
        bytes memory out = new bytes(2 + data.length * 2);
        out[0] = "0";
        out[1] = "x";
        for (uint256 i; i < data.length; i++) {
            out[2 + i * 2] = hexChars[uint8(data[i]) >> 4];
            out[3 + i * 2] = hexChars[uint8(data[i]) & 0x0f];
        }
        return string(out);
    }

    function _ethCall(address to, bytes memory data) internal returns (bytes memory) {
        string memory params =
            string.concat('[{"to":"', _toHex(abi.encodePacked(to)), '","data":"', _toHex(data), '"},"latest"]');
        return vm.rpc(RPC, "eth_call", params);
    }

    function _parseHexUint(string memory s) internal pure returns (uint256 v) {
        bytes memory b = bytes(s);
        uint256 i = 0;
        if (b.length >= 2 && b[0] == '"') i = 1; // rpcJson quotes the result
        if (b.length >= i + 2 && b[i] == "0" && b[i + 1] == "x") i += 2;
        for (; i < b.length; i++) {
            if (b[i] == '"') break;
            uint8 c = uint8(b[i]);
            uint8 d = c >= 48 && c <= 57 ? c - 48 : c >= 97 && c <= 102 ? c - 87 : c - 55;
            v = v * 16 + d;
        }
    }

    function testLiveChainIsDiana() public {
        string memory result = vm.rpcJson(RPC, "eth_chainId", "[]");
        assertEq(_parseHexUint(result), 9800);
    }

    function testLiveKeyStatusMainWallet() public {
        bytes memory ret = _ethCall(KEYS_PC, abi.encodeWithSignature("pqcKeyStatus(address)", MAIN_WALLET));
        (bool ok, uint8 algoId, bytes memory pk, bool possessionProven) = abi.decode(ret, (bool, uint8, bytes, bool));
        assertTrue(ok, "main wallet key must be registered");
        assertEq(algoId, 1, "algo 1 = ML-DSA-87");
        assertEq(pk.length, 2592, "ML-DSA-87 pk is 2,592 B");
        emit log_named_string("possessionProven (live state, not asserted)", possessionProven ? "true" : "false");
    }

    function testLiveKeyStatusUnregistered() public {
        address fresh = makeAddr("never-registered");
        bytes memory ret = _ethCall(KEYS_PC, abi.encodeWithSignature("pqcKeyStatus(address)", fresh));
        (bool ok,,,) = abi.decode(ret, (bool, uint8, bytes, bool));
        assertFalse(ok, "unregistered address must report ok=false");
    }

    function testLiveVerifyFixture() public {
        string memory json = vm.readFile("./test/fixtures/mldsa.json");
        bytes memory pk = vm.parseJsonBytes(json, ".identities[0].pk");
        string memory msgStr = vm.parseJsonString(json, ".signatures[0].msg");
        bytes memory sig = vm.parseJsonBytes(json, ".signatures[0].sig");
        bytes memory msgBytes = bytes(msgStr);
        assertEq(msgBytes.length, 99, "pqMessage is 99 bytes");
        assertEq(pk.length, 2592);
        assertEq(sig.length, 4627);

        bytes memory ret =
            _ethCall(VERIFY_PC, abi.encodeWithSignature("pqcVerify(bytes,bytes,bytes)", pk, sig, msgBytes));
        assertTrue(abi.decode(ret, (bool)), "live precompile must accept the real fixture signature");

        // Tampered message must fail.
        bytes memory badMsg = bytes(msgStr);
        badMsg[badMsg.length - 1] = badMsg[badMsg.length - 1] == bytes1("0") ? bytes1("1") : bytes1("0");
        bytes memory retBad =
            _ethCall(VERIFY_PC, abi.encodeWithSignature("pqcVerify(bytes,bytes,bytes)", pk, sig, badMsg));
        assertFalse(abi.decode(retBad, (bool)), "live precompile must reject a tampered message");
    }
}
