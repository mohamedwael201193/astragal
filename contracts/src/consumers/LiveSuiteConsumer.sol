// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {AstragalRouter} from "../AstragalRouter.sol";

/// @title LiveSuiteConsumer
/// @notice Minimal router consumer for the Q14 live suite (`contracts/live/run.mjs`).
///      Requests randomness from the router and records the `onRandom` callback
///      on chain (request id + derived result). No money at stake beyond the
///      router fee escrow; no game logic, no owner, no admin.
contract LiveSuiteConsumer {
    event CallbackReceived(uint256 indexed id, bytes32 result);

    uint256 public lastId;
    bytes32 public lastResult;
    bool public gotCallback;

    receive() external payable {}

    /// @notice Request randomness via the router; msg.value is the fee escrow.
    function requestVia(address router, uint32 callbackGas, bytes32 tag) external payable returns (uint256 id) {
        id = AstragalRouter(router).request{value: msg.value}(callbackGas, tag);
    }

    /// @notice Router callback: records the request id and derived result.
    function onRandom(uint256 id, bytes32 result) external {
        lastId = id;
        lastResult = result;
        gotCallback = true;
        emit CallbackReceived(id, result);
    }
}
