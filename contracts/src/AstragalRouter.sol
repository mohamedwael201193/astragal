// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IAstragal} from "./interfaces/IAstragal.sol";
import {IAstragalViews} from "./interfaces/IAstragalViews.sol";

/// @title IRouterConsumer
/// @notice an earlier provider hash-chain contract-compatible callback shape: the consumer receives its request id and result.
interface IRouterConsumer {
    function onRandom(uint256 id, bytes32 result) external;
}

/// @title AstragalRouter
/// @notice Callback router: a consumer pays an escrowed fee, the router binds the request
///      to a round with enough commit lead (consumer rule R1-R4, Spec 2.13), and anyone may
///      fulfil once the round is Finalized. The fee pays the fulfiller; the excess escrow
///      returns to the consumer. If the bound round Failed, the request can be rebound to a
///      fresh round or refunded. No owner; no house.
/// @dev `fulfil` calls the consumer with a bounded gas limit; a reverting consumer only
///      sets `callbackOk = false`, it never blocks fulfilment.
contract AstragalRouter {
    /// @notice The core: only `openRound()` is called on it (state-changing).
    IAstragal public immutable CORE;
    /// @notice The views contract: all reads (`openRoundFor`, `status`, `derive`).
    IAstragalViews public immutable VIEWS;
    /// @notice Fee in wei per unit of callback gas.
    uint256 public immutable FEE_RATE;
    /// @notice Minimum commit lead (blocks) a bound round must still have at request time.
    uint32 public immutable MIN_LEAD;

    enum ReqStatus {
        None,
        Pending,
        Fulfilled,
        Refunded
    }

    struct Request {
        address consumer;
        uint64 round;
        bytes32 tag;
        uint32 callbackGas;
        uint256 escrow;
        ReqStatus status;
        bytes32 result;
        bool callbackOk;
    }

    mapping(uint256 => Request) private _requests;
    mapping(address => uint256) private _claimable;
    uint256 public nextId;
    bool private _locked;

    event Requested(uint256 indexed id, address indexed consumer, uint64 round, bytes32 indexed tag);
    event Fulfilled(uint256 indexed id, bytes32 result, bool callbackOk);
    event Rebound(uint256 indexed id, uint64 round);
    event Refunded(uint256 indexed id, address indexed consumer, uint256 amount);

    error UnknownRequest();
    error WrongState();
    error NotReady();
    error RoundFailed();
    error InsufficientFee();
    error BadCallbackGas();
    error NothingToWithdraw();
    error TransferFailed();
    error Reentrant();

    modifier nonReentrant() {
        if (_locked) revert Reentrant();
        _locked = true;
        _;
        _locked = false;
    }

    constructor(address core, address views, uint256 feeRate, uint32 minLead) {
        if (core == address(0) || views == address(0)) revert NotReady();
        if (minLead == 0) revert BadCallbackGas();
        CORE = IAstragal(core);
        VIEWS = IAstragalViews(views);
        FEE_RATE = feeRate;
        MIN_LEAD = minLead;
    }

    /// @notice Fee for a callback gas budget.
    function quote(uint32 callbackGas) public view returns (uint256) {
        return uint256(callbackGas) * FEE_RATE;
    }

    function claimable(address account) external view returns (uint256) {
        return _claimable[account];
    }

    function requestOf(uint256 id)
        external
        view
        returns (
            address consumer,
            uint64 round,
            bytes32 tag,
            uint32 callbackGas,
            uint256 escrow,
            ReqStatus status,
            bytes32 result,
            bool callbackOk
        )
    {
        Request storage r = _requests[id];
        return (r.consumer, r.round, r.tag, r.callbackGas, r.escrow, r.status, r.result, r.callbackOk);
    }

    function resultOf(uint256 id) external view returns (ReqStatus status, bytes32 result, bool callbackOk) {
        Request storage r = _requests[id];
        return (r.status, r.result, r.callbackOk);
    }

    /// @notice Bind a randomness request to a round with at least MIN_LEAD blocks of
    ///      commit window left (opening a fresh round if none qualifies). Fee escrowed.
    function request(uint32 callbackGas, bytes32 tag) external payable nonReentrant returns (uint256 id) {
        if (callbackGas == 0) revert BadCallbackGas();
        uint256 fee = quote(callbackGas);
        if (msg.value < fee) revert InsufficientFee();
        uint64 round = VIEWS.openRoundFor(MIN_LEAD);
        if (round == 0) round = CORE.openRound();
        id = ++nextId;
        _requests[id] = Request({
            consumer: msg.sender,
            round: round,
            tag: tag,
            callbackGas: callbackGas,
            escrow: msg.value,
            status: ReqStatus.Pending,
            result: bytes32(0),
            callbackOk: false
        });
        emit Requested(id, msg.sender, round, tag);
    }

    /// @notice Fulfil a request once its round is Finalized. Permissionless; the fee
    ///      goes to the fulfiller, the excess escrow back to the consumer (both pull).
    function fulfil(uint256 id) external nonReentrant {
        Request storage req = _requests[id];
        if (req.status != ReqStatus.Pending) revert WrongState();
        if (VIEWS.status(req.round) != IAstragal.Status.Finalized) revert NotReady();
        bytes32 result = VIEWS.derive(req.round, req.consumer, req.tag);
        req.status = ReqStatus.Fulfilled;
        req.result = result;
        uint256 fee = quote(req.callbackGas);
        uint256 excess = req.escrow > fee ? req.escrow - fee : 0;
        _claimable[msg.sender] += fee;
        if (excess > 0) _claimable[req.consumer] += excess;
        bool ok;
        (ok,) =
            req.consumer.call{gas: req.callbackGas}(abi.encodeWithSignature("onRandom(uint256,bytes32)", id, result));
        req.callbackOk = ok;
        emit Fulfilled(id, result, ok);
    }

    /// @notice Rebind a request whose round Failed to a fresh round with enough lead.
    function rebind(uint256 id) external {
        Request storage req = _requests[id];
        if (req.status != ReqStatus.Pending) revert WrongState();
        if (VIEWS.status(req.round) != IAstragal.Status.Failed) revert RoundFailed();
        uint64 round = VIEWS.openRoundFor(MIN_LEAD);
        if (round == 0) round = CORE.openRound();
        req.round = round;
        emit Rebound(id, round);
    }

    /// @notice Refund a request whose round Failed (full escrow, pull).
    function refund(uint256 id) external nonReentrant {
        Request storage req = _requests[id];
        if (req.status != ReqStatus.Pending) revert WrongState();
        if (VIEWS.status(req.round) != IAstragal.Status.Failed) revert RoundFailed();
        req.status = ReqStatus.Refunded;
        uint256 amount = req.escrow;
        _claimable[req.consumer] += amount;
        emit Refunded(id, req.consumer, amount);
    }

    /// @notice Pull out a claimable balance (fulfiller fees / excess escrow / refunds).
    function withdraw() external nonReentrant {
        uint256 amount = _claimable[msg.sender];
        if (amount == 0) revert NothingToWithdraw();
        _claimable[msg.sender] = 0;
        (bool ok,) = payable(msg.sender).call{value: amount}("");
        if (!ok) revert TransferFailed();
    }
}
