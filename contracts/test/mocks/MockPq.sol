// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @title MockPq
/// @notice TEST-ONLY stand-in for the QoreChain PQ precompiles 0x0A01 / 0x0A02.
/// @dev `pqcKeyStatus` returns whatever the test registered for the account.
///      `pqcVerify` accepts a signature iff its first 32 bytes equal
///      keccak256(abi.encode(pk, msg)) — the test helper builds such signatures.
///      This mock NEVER ships: deployments pass the real precompile addresses.
contract MockPq {
    struct Key {
        bool registered;
        uint8 algoId;
        bytes pubkey;
        bool proven;
    }

    mapping(address => Key) public keys;

    function registerKey(address account, uint8 algoId, bytes calldata pubkey, bool proven) external {
        keys[account] = Key({registered: true, algoId: algoId, pubkey: pubkey, proven: proven});
    }

    function unregisterKey(address account) external {
        delete keys[account];
    }

    function pqcKeyStatus(address account)
        external
        view
        returns (bool registered, uint8 algoId, bytes memory pubkey, bool possessionProven)
    {
        Key storage k = keys[account];
        return (k.registered, k.algoId, k.pubkey, k.proven);
    }

    function pqcVerify(bytes calldata pk, bytes calldata sig, bytes calldata msgBytes)
        external
        view
        virtual
        returns (bool)
    {
        if (pk.length != 2592 || sig.length != 4627) return false;
        bytes32 expected = keccak256(abi.encode(pk, msgBytes));
        bytes32 head;
        assembly ("memory-safe") {
            head := calldataload(sig.offset)
        }
        return head == expected;
    }
}
