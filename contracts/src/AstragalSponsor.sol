// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @title AstragalSponsor
/// @notice Sponsored funding for guests: the contract holds QOR (anyone may top it up)
///      and a single immutable OPERATOR (the relayer) may drip a fixed amount per
///      account, capped per account. Sponsored guests are sybil-cheap and counted
///      separately (Spec 2.16); they carry no bias claim. No owner beyond the one
///      narrow OPERATOR immutable; no admin, no pause, no upgrade.
contract AstragalSponsor {
    /// @notice The only account that may call `drip` (the relayer).
    address public immutable OPERATOR;
    /// @notice QOR per drip (wei).
    uint256 public immutable DRIP_AMOUNT;
    /// @notice Maximum total dripped to one account (wei).
    uint256 public immutable MAX_PER_ACCOUNT;

    mapping(address => uint256) public dripped;
    bool private _locked;

    event Dripped(address indexed account, uint256 amount, uint256 totalDripped);
    event ToppedUp(address indexed from, uint256 amount);

    error NotOperator();
    error DripCapExceeded();
    error InsufficientFunds();
    error TransferFailed();
    error Reentrant();

    /// @notice Fund the sponsor by sending QOR.
    receive() external payable {
        emit ToppedUp(msg.sender, msg.value);
    }

    modifier nonReentrant() {
        if (_locked) revert Reentrant();
        _locked = true;
        _;
        _locked = false;
    }

    constructor(address operator, uint256 dripAmount, uint256 maxPerAccount) {
        if (operator == address(0)) revert NotOperator();
        if (dripAmount == 0 || maxPerAccount < dripAmount) revert DripCapExceeded();
        OPERATOR = operator;
        DRIP_AMOUNT = dripAmount;
        MAX_PER_ACCOUNT = maxPerAccount;
    }

    /// @notice Drip DRIP_AMOUNT to an account (operator only, per-account capped).
    function drip(address account) external nonReentrant {
        if (msg.sender != OPERATOR) revert NotOperator();
        if (account == address(0)) revert NotOperator();
        if (dripped[account] + DRIP_AMOUNT > MAX_PER_ACCOUNT) revert DripCapExceeded();
        if (address(this).balance < DRIP_AMOUNT) revert InsufficientFunds();
        dripped[account] += DRIP_AMOUNT;
        (bool ok,) = payable(account).call{value: DRIP_AMOUNT}("");
        if (!ok) revert TransferFailed();
        emit Dripped(account, DRIP_AMOUNT, dripped[account]);
    }
}
