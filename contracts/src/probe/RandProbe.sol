// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @title RandProbe
/// @notice Measures the on-chain entropy gap on Diana from our own mined transactions (P1).
/// @dev snap() emits blockhash(n-1), (n-2), (n-5), (n-100), prevrandao, timestamp,
///      coinbase, basefee and chainid. Only mined txs count as proof: an eth_call of
///      peek() is not proof (pitfall 20). This contract intentionally reads
///      blockhash/prevrandao/timestamp/coinbase; it is excluded from the forbidden-token
///      grep (scripts/forbidden.sh) by design.
contract RandProbe {
    event Snap(
        bytes32 indexed blockhash1,
        bytes32 blockhash2,
        bytes32 blockhash5,
        bytes32 blockhash100,
        bytes32 prevrandao,
        uint256 timestamp,
        address coinbase,
        uint256 basefee,
        uint256 chainid
    );

    /// @notice Emit the current EVM context values as an event (mined tx = proof).
    function snap() external {
        emit Snap(
            blockhash(block.number - 1),
            blockhash(block.number - 2),
            blockhash(block.number - 5),
            blockhash(block.number - 100),
            bytes32(block.prevrandao),
            block.timestamp,
            address(block.coinbase),
            block.basefee,
            block.chainid
        );
    }

    /// @notice View the same values (eth_call only; NOT proof, shown beside the mined rows with that caveat).
    function peek()
        external
        view
        returns (
            bytes32 blockhash1,
            bytes32 blockhash2,
            bytes32 blockhash5,
            bytes32 blockhash100,
            bytes32 prevrandao,
            uint256 timestamp,
            address coinbase,
            uint256 basefee,
            uint256 chainid
        )
    {
        return (
            blockhash(block.number - 1),
            blockhash(block.number - 2),
            blockhash(block.number - 5),
            blockhash(block.number - 100),
            bytes32(block.prevrandao),
            block.timestamp,
            address(block.coinbase),
            block.basefee,
            block.chainid
        );
    }
}
