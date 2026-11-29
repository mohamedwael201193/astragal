// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {PqLib} from "../src/libs/PqLib.sol";

/// @notice Exposes PqLib internals for the real-crypto tests.
contract PqLibHarness {
    function verify(address verifyPc, bytes memory pk, bytes memory sig, bytes memory msgBytes)
        external
        view
        returns (bool)
    {
        return PqLib.verify(verifyPc, pk, sig, msgBytes);
    }

    function keyStatus(address keysPc, address account) external view returns (PqLib.KeyStatus memory) {
        return PqLib.keyStatus(keysPc, account);
    }

    function checkKey(address keysPc, address account) external view returns (PqLib.KeyCheck, bytes memory) {
        return PqLib.checkKey(keysPc, account);
    }

    function message(bytes32 digest) external pure returns (bytes memory) {
        return PqLib.message(digest);
    }
}
