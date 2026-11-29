// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {MockPq} from "./MockPq.sol";

/// @title RealPqMock
/// @notice TEST-ONLY stand-in for 0x0A01 in the real-crypto suite.
/// @dev Inherits MockPq's key-status behavior. `pqcVerify` accepts a
///      signature ONLY if the exact (pk, msg, sig) triple was registered by
///      the test AFTER the signature was verified off-chain with the real
///      ML-DSA-87 library (via FFI). The mock never decides validity itself —
///      it is a registry of already-proven triples. This lets real 4,627-byte
///      signatures flow through the real contract code paths while the
///      precompile's internal ML-DSA math is proven by the FFI step, not by
///      a fake rule. An unregistered triple is rejected (see
///      MldsaRealTest.testUnregisteredTripleRejected).
contract RealPqMock is MockPq {
    mapping(bytes32 => bool) public verified;

    function registerVerified(bytes calldata pk, bytes calldata msgBytes, bytes calldata sig) external {
        verified[keccak256(abi.encode(pk, msgBytes, sig))] = true;
    }

    function pqcVerify(bytes calldata pk, bytes calldata sig, bytes calldata msgBytes)
        external
        view
        override
        returns (bool)
    {
        if (pk.length != 2592 || sig.length != 4627) return false;
        return verified[keccak256(abi.encode(pk, msgBytes, sig))];
    }
}
