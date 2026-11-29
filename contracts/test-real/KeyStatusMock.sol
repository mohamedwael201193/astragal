// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @title KeyStatusMock
/// @notice TEST-ONLY: returns caller-supplied raw bytes from pqcKeyStatus,
///      with NO ABI encoding, so PqLib.keyStatus sees exactly the bytes the
///      test configured (a valid tuple or malformed data from the vectors).
contract KeyStatusMock {
    bytes internal ret;

    function setReturndata(bytes calldata data) external {
        ret = data;
    }

    function pqcKeyStatus(address) external view {
        bytes memory data = ret;
        assembly ("memory-safe") {
            return(add(data, 32), mload(data))
        }
    }
}
