// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {PqLib} from "./libs/PqLib.sol";

/// @title PqBase
/// @notice Base contract holding the PQ precompile addresses as constructor immutables
///      and the shared ML-DSA-87 signature check (Spec 3.3).
/// @dev Precompile addresses are immutables so tests inject mocks and deployments pass
///      the lowercase literals 0x...0a01 / 0x...0a02. `precompiles()` additionally returns
///      the two lowercase literals so the compiled runtime code contains them as PUSH20.
abstract contract PqBase {
    /// @notice pqcVerify precompile (constructor arg; deploy passes 0x...0a01).
    address public immutable VERIFY_PC;
    /// @notice pqcKeyStatus precompile (constructor arg; deploy passes 0x...0a02).
    address public immutable KEYS_PC;

    error BadPrecompile();
    error KeyUnavailable();
    error NotRegistered();
    error UnsupportedAlgo();
    error PossessionNotProven();
    error BadKeyLength();
    error BadSignature();

    constructor(address verifyPc, address keysPc) {
        if (verifyPc == address(0) || keysPc == address(0) || verifyPc == keysPc) revert BadPrecompile();
        VERIFY_PC = verifyPc;
        KEYS_PC = keysPc;
    }

    /// @notice Reverts with the precise key error, or BadSignature.
    /// @dev Order: key checks first, then signature length, then verify.
    function _requireSig(address account, bytes32 digest, bytes calldata sig) internal view {
        (PqLib.KeyCheck code, bytes memory pk) = PqLib.checkKey(KEYS_PC, account);
        if (code == PqLib.KeyCheck.Unavailable) revert KeyUnavailable();
        if (code == PqLib.KeyCheck.NotRegistered) revert NotRegistered();
        if (code == PqLib.KeyCheck.UnsupportedAlgo) revert UnsupportedAlgo();
        if (code == PqLib.KeyCheck.BadKeyLength) revert BadKeyLength();
        if (code == PqLib.KeyCheck.NotProven) revert PossessionNotProven();
        if (sig.length != PqLib.SIG_LEN) revert BadSignature();
        if (!PqLib.verify(VERIFY_PC, pk, sig, PqLib.message(digest))) revert BadSignature();
    }

    /// @notice Lowercase literals so runtime code carries PUSH20 of both addresses.
    function precompiles() external pure virtual returns (address verifyPc, address keysPc) {
        return (0x0000000000000000000000000000000000000a01, 0x0000000000000000000000000000000000000a02);
    }
}
