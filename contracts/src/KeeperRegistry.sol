// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {PqBase} from "./PqBase.sol";
import {Domains} from "./libs/Domains.sol";

/// @title KeeperRegistry
/// @notice The keeper committee: N seats, epoch snapshots, bonds, slashing (Spec 2.5.3, 2.8).
/// @dev No owner/admin/pause/upgrade. Only narrow immutables. The Astragal core is the
///      only caller of `freeze` and `slash` (its address is an immutable set at deploy;
///      deploy order: predict the Astragal address from the deployer nonce, deploy this
///      registry first, then Astragal). Seat claims/leaves are ML-DSA-87 signed by the
///      keeper. A seat's bond is withdrawable one full epoch after leaving, so every
///      round of the leave epoch can still be settled and slashed first.
contract KeeperRegistry is PqBase {
    /// @notice Burn address for forfeited bonds (rest after the settler share).
    address public constant DEAD = 0x000000000000000000000000000000000000dEaD;

    /// @notice Number of keeper seats.
    uint8 public immutable N;
    /// @notice Shamir threshold.
    uint8 public immutable T;
    /// @notice Acks needed to certify an anchor.
    uint8 public immutable A;
    /// @notice The Astragal core contract; the only caller of freeze/slash.
    address public immutable ASTRAGAL;
    /// @notice First block of epoch 0.
    uint64 public immutable GENESIS;
    /// @notice Blocks per committee epoch.
    uint64 public immutable EPOCH_BLOCKS;
    /// @notice Bond a keeper locks per seat (wei).
    uint256 public immutable KEEPER_BOND;
    /// @notice Settler share of a slash, in basis points.
    uint16 public immutable SETTLER_BPS;

    struct Seat {
        address keeper;
        bytes32 kemKeyHash;
        address refundTo;
        uint96 bond;
        uint64 activeFromEpoch;
        uint64 leaveEpoch; // 0 = not leaving
        /// @notice Who paid the seat bond (msg.sender at claimSeat). Recorded
        ///      so the seat table shows who paid for each seat (Spec 2.16):
        ///      a TEAM address paying a bond directly would otherwise escape
        ///      the funding trace, which only sees transfers TO the keeper.
        address funder;
    }

    struct FrozenSeat {
        address keeper;
        bytes32 kemKeyHash;
        address refundTo;
    }

    mapping(uint8 => Seat) private _seats;
    mapping(uint64 => mapping(uint8 => FrozenSeat)) private _frozen;
    mapping(uint64 => bool) private _frozenFlag;
    /// @notice Per-seat claim nonce (replay protection for seat-claim signatures).
    mapping(uint8 => uint64) private _claimNonce;
    /// @notice Pull-payment balances.
    mapping(address => uint256) private _claimable;

    bool private _locked;

    event SeatClaimed(
        uint8 indexed seat, address indexed keeper, bytes32 kemKeyHash, uint64 activeFromEpoch, address funder
    );
    event SeatLeft(uint8 indexed seat, address indexed keeper, uint64 leaveEpoch);
    event KeeperSlashed(uint64 indexed epoch, uint8 indexed seat, address indexed keeper, uint256 amount);
    event BondWithdrawn(uint8 indexed seat, address indexed refundTo, uint256 amount);

    error NotAstragal();
    error BadSeat();
    error SeatOccupied();
    error SeatEmpty();
    error WrongBond();
    error Expired();
    error BadRefundTo();
    error BadKemKeyHash();
    error AlreadyLeaving();
    error NotLeaving();
    error TooEarly();
    error NothingToWithdraw();
    error InsufficientBond();
    error TransferFailed();
    error Reentrant();
    error EpochBeforeGenesis();

    modifier nonReentrant() {
        if (_locked) revert Reentrant();
        _locked = true;
        _;
        _locked = false;
    }

    constructor(
        address verifyPc,
        address keysPc,
        address astragal,
        uint8 n,
        uint8 t,
        uint8 a,
        uint64 genesis,
        uint64 epochBlocks,
        uint256 keeperBond,
        uint16 settlerBps
    ) PqBase(verifyPc, keysPc) {
        if (astragal == address(0)) revert NotAstragal();
        if (n == 0 || t == 0 || a == 0 || t > n || a < t || a > n) revert BadSeat();
        if (genesis == 0 || epochBlocks == 0) revert EpochBeforeGenesis();
        if (keeperBond == 0 || settlerBps > 10000) revert WrongBond();
        N = n;
        T = t;
        A = a;
        ASTRAGAL = astragal;
        GENESIS = genesis;
        EPOCH_BLOCKS = epochBlocks;
        KEEPER_BOND = keeperBond;
        SETTLER_BPS = settlerBps;
    }

    // ---- views ----

    /// @notice Epoch containing block `blockNo`.
    function epochOf(uint64 blockNo) public view returns (uint64) {
        if (blockNo < GENESIS) revert EpochBeforeGenesis();
        return (blockNo - GENESIS) / EPOCH_BLOCKS;
    }

    /// @notice Last block of `epoch` (exclusive end: epoch covers [start, end)).
    function epochEnd(uint64 epoch) public view returns (uint64) {
        return GENESIS + (epoch + 1) * EPOCH_BLOCKS;
    }

    /// @notice (keeper, kemKeyHash) for a seat in an epoch: frozen snapshot if frozen,
    ///      else the live seat if it is active in that epoch.
    function keeperAt(uint64 epoch, uint8 seat) external view returns (address keeper, bytes32 kemKeyHash) {
        return _keeperAt(epoch, seat);
    }

    function _keeperAt(uint64 epoch, uint8 seat) internal view returns (address keeper, bytes32 kemKeyHash) {
        if (seat < 1 || seat > N) revert BadSeat();
        if (_frozenFlag[epoch]) {
            FrozenSeat storage f = _frozen[epoch][seat];
            return (f.keeper, f.kemKeyHash);
        }
        Seat storage s = _seats[seat];
        if (_active(s, epoch)) return (s.keeper, s.kemKeyHash);
        return (address(0), bytes32(0));
    }

    /// @notice Just the keeper for a seat in an epoch (single-value view).
    function keeperOf(uint64 epoch, uint8 seat) external view returns (address keeper) {
        (keeper,) = _keeperAt(epoch, seat);
    }

    /// @notice refundTo that belongs to the keeper of `seat` in `epoch`: the
    ///      frozen snapshot if the epoch is frozen, else the live seat if it is
    ///      active in that epoch. Penalty credits for an epoch use this, so a
    ///      seat that changed hands later cannot redirect the epoch keeper's pay.
    function refundToAt(uint64 epoch, uint8 seat) external view returns (address) {
        if (seat < 1 || seat > N) revert BadSeat();
        if (_frozenFlag[epoch]) return _frozen[epoch][seat].refundTo;
        Seat storage s = _seats[seat];
        if (_active(s, epoch)) return s.refundTo;
        return address(0);
    }

    /// @notice Just the refundTo for a live seat.
    function seatRefundTo(uint8 seat) external view returns (address) {
        if (seat < 1 || seat > N) revert BadSeat();
        return _seats[seat].refundTo;
    }

    /// @notice Live seat record.
    function seatInfo(uint8 seat)
        external
        view
        returns (
            address keeper,
            bytes32 kemKeyHash,
            address refundTo,
            uint96 bond,
            uint64 activeFromEpoch,
            uint64 leaveEpoch,
            address funder
        )
    {
        if (seat < 1 || seat > N) revert BadSeat();
        Seat storage s = _seats[seat];
        return (s.keeper, s.kemKeyHash, s.refundTo, s.bond, s.activeFromEpoch, s.leaveEpoch, s.funder);
    }

    /// @notice Number of occupied seats in an epoch.
    function occupiedCount(uint64 epoch) external view returns (uint8 count) {
        for (uint8 seat = 1; seat <= N; seat++) {
            (address keeper,) = _keeperAt(epoch, seat);
            if (keeper != address(0)) count++;
        }
    }

    /// @notice Pull balance of an account.
    function claimable(address account) external view returns (uint256) {
        return _claimable[account];
    }

    /// @notice Current claim nonce for a seat (goes into the seat-claim digest).
    function claimNonce(uint8 seat) external view returns (uint64) {
        return _claimNonce[seat];
    }

    /// @notice Digest a keeper signs to claim a seat (Spec 2.4; nonce is the on-chain claim counter).
    function digestSeatClaim(uint8 seat, address keeper, bytes32 kemKeyHash, address refundTo, uint64 deadline)
        external
        view
        returns (bytes32)
    {
        return keccak256(
            abi.encode(
                Domains.DOM_SEAT_CLAIM,
                block.chainid,
                address(this),
                seat,
                keeper,
                kemKeyHash,
                refundTo,
                _claimNonce[seat],
                deadline
            )
        );
    }

    /// @notice Digest a keeper signs to leave a seat (Spec 2.4; nonce is the on-chain claim counter).
    function digestSeatLeave(uint8 seat, address keeper, uint64 deadline) external view returns (bytes32) {
        return keccak256(
            abi.encode(Domains.DOM_SEAT_LEAVE, block.chainid, address(this), seat, keeper, _claimNonce[seat], deadline)
        );
    }

    // ---- seat lifecycle ----

    /// @notice Claim an empty seat, payable KEEPER_BOND, keeper-signed.
    function claimSeat(
        uint8 seat,
        address keeper,
        bytes32 kemKeyHash,
        address refundTo,
        uint64 deadline,
        bytes calldata sig
    ) external payable nonReentrant {
        if (seat < 1 || seat > N) revert BadSeat();
        if (_seats[seat].keeper != address(0)) revert SeatOccupied();
        if (keeper == address(0)) revert BadSeat();
        if (kemKeyHash == bytes32(0)) revert BadKemKeyHash();
        if (refundTo == address(0)) revert BadRefundTo();
        if (msg.value != KEEPER_BOND) revert WrongBond();
        if (block.number > deadline) revert Expired();
        _requireSig(keeper, _seatClaimDigest(seat, keeper, kemKeyHash, refundTo, deadline), sig);
        uint64 epoch = epochOf(uint64(block.number));
        uint64 activeFrom = _frozenFlag[epoch] ? epoch + 1 : epoch;
        _claimNonce[seat]++;
        _seats[seat] = Seat({
            keeper: keeper,
            kemKeyHash: kemKeyHash,
            refundTo: refundTo,
            bond: uint96(KEEPER_BOND),
            activeFromEpoch: activeFrom,
            leaveEpoch: 0,
            funder: msg.sender
        });
        emit SeatClaimed(seat, keeper, kemKeyHash, activeFrom, msg.sender);
    }

    /// @notice Start leaving a seat; effective next epoch. Keeper-signed.
    function leaveSeat(uint8 seat, uint64 deadline, bytes calldata sig) external {
        if (seat < 1 || seat > N) revert BadSeat();
        Seat storage s = _seats[seat];
        if (s.keeper == address(0)) revert SeatEmpty();
        if (s.leaveEpoch != 0) revert AlreadyLeaving();
        if (block.number > deadline) revert Expired();
        _requireSig(s.keeper, _seatLeaveDigest(seat, s.keeper, deadline), sig);
        uint64 leaveEpoch = epochOf(uint64(block.number)) + 1;
        s.leaveEpoch = leaveEpoch;
        emit SeatLeft(seat, s.keeper, leaveEpoch);
    }

    /// @notice Withdraw a left seat's bond (pull to refundTo) from one full epoch after leaving.
    ///      Clears the seat so it can be re-claimed.
    function withdrawBond(uint8 seat) external nonReentrant {
        if (seat < 1 || seat > N) revert BadSeat();
        Seat storage s = _seats[seat];
        if (s.keeper == address(0)) revert SeatEmpty();
        if (s.leaveEpoch == 0) revert NotLeaving();
        if (epochOf(uint64(block.number)) < s.leaveEpoch + 1) revert TooEarly();
        if (msg.sender != s.keeper && msg.sender != s.refundTo) revert NotAstragal();
        uint256 amount = s.bond;
        if (amount == 0) revert NothingToWithdraw();
        address refundTo = s.refundTo;
        s.keeper = address(0);
        s.kemKeyHash = bytes32(0);
        s.refundTo = address(0);
        s.bond = 0;
        s.activeFromEpoch = 0;
        s.leaveEpoch = 0;
        _claimable[refundTo] += amount;
        emit BondWithdrawn(seat, refundTo, amount);
    }

    /// @notice Pull out a claimable balance.
    function withdraw() external nonReentrant {
        uint256 amount = _claimable[msg.sender];
        if (amount == 0) revert NothingToWithdraw();
        _claimable[msg.sender] = 0;
        (bool ok,) = payable(msg.sender).call{value: amount}("");
        if (!ok) revert TransferFailed();
    }

    // ---- Astragal-only ----

    /// @notice Snapshot an epoch's committee. Idempotent; returns occupied seats.
    /// @dev Only the Astragal core may freeze, so nobody can freeze an epoch early
    ///      with a partial committee and grief `openRound`.
    function freeze(uint64 epoch) external returns (uint8 count) {
        if (msg.sender != ASTRAGAL) revert NotAstragal();
        if (_frozenFlag[epoch]) {
            for (uint8 seat = 1; seat <= N; seat++) {
                if (_frozen[epoch][seat].keeper != address(0)) count++;
            }
            return count;
        }
        _frozenFlag[epoch] = true;
        for (uint8 seat = 1; seat <= N; seat++) {
            Seat storage s = _seats[seat];
            if (_active(s, epoch)) {
                _frozen[epoch][seat] =
                    FrozenSeat({keeper: s.keeper, kemKeyHash: s.kemKeyHash, refundTo: s.refundTo});
                count++;
            }
        }
        return count;
    }

    /// @notice Slash a seat's bond (Astragal only). Settler share to the settler's
    ///      claimable, rest burned to DEAD; the amount actually slashed is in the
    ///      KeeperSlashed event.
    /// @dev Non-reverting on an empty or already-drained seat (no-op) so one
    ///      exhausted seat can never brick `settleAnchor` for a whole round.
    function slash(uint64 epoch, uint8 seat, uint256 amount, address settler) external {
        if (msg.sender != ASTRAGAL) revert NotAstragal();
        if (seat < 1 || seat > N) revert BadSeat();
        Seat storage s = _seats[seat];
        if (s.keeper == address(0)) return;
        // Slash only the keeper that held this seat in `epoch`. If the seat
        // changed hands after the epoch froze, the live keeper is not at fault.
        (address epochKeeper,) = _keeperAt(epoch, seat);
        if (epochKeeper != s.keeper) return;
        uint256 slashed = amount > s.bond ? uint256(s.bond) : amount;
        if (slashed == 0) return;
        address keeper = s.keeper;
        s.bond = uint96(uint256(s.bond) - slashed);
        uint256 settlerShare = (slashed * SETTLER_BPS) / 10000;
        uint256 burn = slashed - settlerShare;
        if (settlerShare > 0) _claimable[settler] += settlerShare;
        if (burn > 0) {
            (bool ok,) = payable(DEAD).call{value: burn}("");
            if (!ok) revert TransferFailed();
        }
        emit KeeperSlashed(epoch, seat, keeper, slashed);
    }

    // ---- internals ----

    function _seatClaimDigest(uint8 seat, address keeper, bytes32 kemKeyHash, address refundTo, uint64 deadline)
        internal
        view
        returns (bytes32)
    {
        return keccak256(
            abi.encode(
                Domains.DOM_SEAT_CLAIM,
                block.chainid,
                address(this),
                seat,
                keeper,
                kemKeyHash,
                refundTo,
                _claimNonce[seat],
                deadline
            )
        );
    }

    function _seatLeaveDigest(uint8 seat, address keeper, uint64 deadline) internal view returns (bytes32) {
        return keccak256(
            abi.encode(Domains.DOM_SEAT_LEAVE, block.chainid, address(this), seat, keeper, _claimNonce[seat], deadline)
        );
    }

    function _active(Seat storage s, uint64 epoch) internal view returns (bool) {
        return s.keeper != address(0) && s.activeFromEpoch <= epoch && (s.leaveEpoch == 0 || epoch < s.leaveEpoch);
    }
}
