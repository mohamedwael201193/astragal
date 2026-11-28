// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @title PqLib
/// @notice Fail-closed wrappers around the QoreChain post-quantum precompiles.
/// @dev Derived from the Pocket Drop PqcLib reference (hand-decoded keyStatus, verify
///      with length checks, pqMessage). Difference: every function takes the precompile
///      address(es) as parameters; no precompile address constant is used by logic.
///      Both precompiles are called with raw `staticcall`. A failed call, short or
///      malformed return data, or any decode doubt yields `false` / `ok == false`.
///      Nothing here ever reverts on bad input; callers decide which custom error
///      to raise. Tuple lengths are never assumed: the key-status return data is
///      bounds-checked by hand.
///
///      - `pqcVerify(bytes pk, bytes sig, bytes msg) returns (bool)` at 0x0A01.
///      - `pqcKeyStatus(address) returns (bool registered, uint8 algoId, bytes pubkey, bool possessionProven)` at 0x0A02.
library PqLib {
    /// @dev ML-DSA-87 (FIPS 204, level 5) sizes.
    uint256 internal constant PK_LEN = 2592;
    uint256 internal constant SIG_LEN = 4627;
    /// @dev Algorithm id of ML-DSA-87 in the key registry.
    uint8 internal constant ALGO_ML_DSA_87 = 1;
    /// @dev Upper bound on a decoded public key (ML-DSA-87 keys are 2592 bytes); larger data is treated as malformed.
    uint256 internal constant MAX_PUBKEY_LEN = 8192;
    /// @dev The only key-status layout accepted: the bytes field starts right after the 4-word head.
    uint256 internal constant KEY_STATUS_BYTES_OFFSET = 0x80;
    /// @dev QoreSign message prefix: "qorechain-msg-v1|qorechain-diana|0x" + 64 lowercase hex = 99 bytes.
    string internal constant MSG_PREFIX = "qorechain-msg-v1|qorechain-diana|";

    /// @notice Decoded result of `pqcKeyStatus`.
    /// @dev `ok == false` means the precompile call failed or its data was malformed; all other fields are then zero.
    struct KeyStatus {
        bool ok;
        bool registered;
        uint8 algoId;
        bool possessionProven;
        bytes pubkey;
    }

    /// @notice Why a key check failed; `Ok` means the account has a usable, proven ML-DSA-87 key.
    enum KeyCheck {
        Ok,
        Unavailable,
        NotRegistered,
        UnsupportedAlgo,
        NotProven,
        BadKeyLength
    }

    /// @notice Verify an ML-DSA-87 signature through the precompile.
    /// @param verifyPc pqcVerify precompile address (0x...0a01 on Diana).
    /// @param pk Public key (must be 2592 bytes).
    /// @param sig Signature (must be 4627 bytes).
    /// @param msgBytes Signed message bytes.
    /// @return valid True only if sizes are exact and the precompile returned exactly one word equal to 1.
    ///         Wrong sizes return false without calling the precompile.
    function verify(address verifyPc, bytes memory pk, bytes memory sig, bytes memory msgBytes)
        internal
        view
        returns (bool valid)
    {
        if (pk.length != PK_LEN || sig.length != SIG_LEN) return false;
        (bool success, bytes memory ret) =
            verifyPc.staticcall(abi.encodeWithSignature("pqcVerify(bytes,bytes,bytes)", pk, sig, msgBytes));
        if (!success || ret.length != 32) return false;
        uint256 word;
        assembly ("memory-safe") {
            word := mload(add(ret, 32))
        }
        return word == 1;
    }

    /// @notice Read and decode an account's PQC key status.
    /// @param keysPc pqcKeyStatus precompile address (0x...0a02 on Diana).
    /// @param account Account to look up.
    /// @return st Decoded status; `st.ok` is false if anything about the call or the data is doubtful.
    function keyStatus(address keysPc, address account) internal view returns (KeyStatus memory st) {
        (bool success, bytes memory ret) = keysPc.staticcall(abi.encodeWithSignature("pqcKeyStatus(address)", account));
        if (!success) return st;
        uint256 n = ret.length;
        // 4 head words + the bytes length word.
        if (n < 160) return st;

        uint256 registered;
        uint256 algo;
        uint256 offset;
        uint256 possession;
        assembly ("memory-safe") {
            registered := mload(add(ret, 32))
            algo := mload(add(ret, 64))
            offset := mload(add(ret, 96))
            possession := mload(add(ret, 128))
        }
        if (registered > 1 || possession > 1 || algo > type(uint8).max) return st;
        // The dynamic part must start exactly after the head (canonical ABI layout, no gap, no overlap).
        if (offset != KEY_STATUS_BYTES_OFFSET) return st;

        uint256 len;
        assembly ("memory-safe") {
            len := mload(add(add(ret, 32), offset))
        }
        // The return data must be exactly head + length word + the key padded to a whole word (no trailing data).
        // Exact-length check without division: total = n - 160 must be a whole number of words, at least len,
        // and less than 32 bytes past len — which uniquely pins total == ceil(len/32)*32.
        if (len > MAX_PUBKEY_LEN) return st;
        if (n < 160 + len) return st;
        uint256 total = n - 160;
        if (total % 32 != 0) return st;
        if (total - len >= 32) return st;

        bytes memory pk = new bytes(len);
        assembly ("memory-safe") {
            let src := add(add(ret, 64), offset)
            let dst := add(pk, 32)
            for { let i := 0 } lt(i, len) { i := add(i, 32) } { mstore(add(dst, i), mload(add(src, i))) }
        }
        st.ok = true;
        st.registered = registered == 1;
        st.algoId = uint8(algo);
        st.possessionProven = possession == 1;
        st.pubkey = pk;
    }

    /// @notice The exact bytes a key signs for a protocol `digest`.
    /// @dev Layout: `qorechain-msg-v1|qorechain-diana|0x<64 lowercase hex chars>` (99 bytes).
    /// @param digest The 32-byte digest being signed.
    /// @return The message bytes passed to `pqcVerify`.
    function message(bytes32 digest) internal pure returns (bytes memory) {
        return bytes.concat(bytes(MSG_PREFIX), _hex(digest));
    }

    /// @dev `0x` + 64 lowercase hex chars of `digest`.
    function _hex(bytes32 digest) private pure returns (bytes memory out) {
        out = new bytes(66);
        out[0] = "0";
        out[1] = "x";
        bytes16 alphabet = "0123456789abcdef";
        for (uint256 i; i < 32; i++) {
            uint8 b = uint8(digest[i]);
            out[2 + 2 * i] = alphabet[b >> 4];
            out[3 + 2 * i] = alphabet[b & 0x0f];
        }
    }

    /// @notice Check that `account` has a registered, proof-of-possession ML-DSA-87 key.
    /// @param keysPc pqcKeyStatus precompile address.
    /// @param account Account whose registry entry is read.
    /// @return code `KeyCheck.Ok` or the first failing rule.
    /// @return pk The registered key when `code == Ok`, else empty.
    function checkKey(address keysPc, address account) internal view returns (KeyCheck code, bytes memory pk) {
        KeyStatus memory ks = keyStatus(keysPc, account);
        if (!ks.ok) return (KeyCheck.Unavailable, pk);
        if (!ks.registered) return (KeyCheck.NotRegistered, pk);
        if (ks.algoId != ALGO_ML_DSA_87) return (KeyCheck.UnsupportedAlgo, pk);
        if (ks.pubkey.length != PK_LEN) return (KeyCheck.BadKeyLength, pk);
        if (!ks.possessionProven) return (KeyCheck.NotProven, pk);
        return (KeyCheck.Ok, ks.pubkey);
    }
}
