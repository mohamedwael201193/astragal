// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IAstragal} from "./interfaces/IAstragal.sol";
import {IAstragalViews} from "./interfaces/IAstragalViews.sol";
import {Domains} from "./libs/Domains.sol";

/// @notice The core functions the views contract reads. `viewSlot` is the
///      core's raw storage reader (P7 split part 2); the immutable getters
///      are the core's own public getters.
interface IAstragalCoreRead {
    function viewSlot(bytes32 slot) external view returns (bytes32);
    function COMMIT_BLOCKS() external view returns (uint32);
    function ACK_BLOCKS() external view returns (uint32);
    function REVEAL_BLOCKS() external view returns (uint32);
    function RECON_BLOCKS() external view returns (uint32);
    function ANCHOR_BOND() external view returns (uint256);
}

/// @title AstragalViews
/// @notice The read-only face of Astragal (Spec 3.2, 3.6). P7 split part 2:
///      the core was 26,445 B — 1,869 B over Diana's enforced 24,576 B
///      contract-size limit — and the views were the only remaining chunk big
///      enough to move. This contract holds NO funds and NO write functions;
///      it only reads the core and formats what it finds. Every function is
///      byte-identical in behaviour to the view it replaces on the core.
/// @dev FROZEN core storage layout (Astragal.sol state-variable order;
///      immutables take no slots, PqBase has no storage):
///        slot 0  _rounds        mapping(uint64 => Round)
///        slot 1  _anchors       mapping(uint64 => mapping(address => Anchor))
///        slot 2  _anchorAtIndex mapping(uint64 => mapping(uint8 => address))
///        slot 3  _guestCommits  mapping(uint64 => mapping(address => bytes32))
///        slot 4  _guestRevealed mapping(uint64 => mapping(address => bool))
///        slot 5  _postedShares  mapping(uint64 => mapping(address => mapping(uint8 => uint256)))
///        slot 6  _claimable     mapping(address => uint256)
///        slot 7  _lastRound     uint64
///        slot 8  _lastOpen      uint64
///        slot 9  _locked        bool
///      Round packed slot (base+0): openBlock bits 0..63, epoch 64..127,
///      status 128..135, anchorCount 136..143, guestCount 144..159,
///      anchorsIncluded 160..167, guestsIncluded 168..183, unresolved
///      184..191, acksClosed bit 192, ackSeats 200..207, certifiedMask
///      208..215; base+1 acc, base+2 value.
///      Anchor slots: base+0 secretCommit, base+1 sharesRoot, base+2
///      refundTo (low 160 bits) + bond uint96 (bits 160..255), base+3 index
///      bits 0..7, ackedMask 8..15, postedMask 16..23, state 24..31,
///      settled bit 32.
///      IF THE CORE'S STATE-VARIABLE ORDER OR STRUCT FIELD ORDER CHANGES,
///      UPDATE THIS CONTRACT AND BUMP THE SPEC VERSION.
///      Digests bind the CORE address and the core's ANCHOR_BOND, never this
///      contract's address — a digest from the core and from here agree.
contract AstragalViews is IAstragalViews {
    IAstragalCoreRead public immutable CORE;

    uint256 private constant ROUNDS_SLOT = 0;
    uint256 private constant ANCHORS_SLOT = 1;
    uint256 private constant ANCHOR_AT_INDEX_SLOT = 2;
    uint256 private constant GUEST_COMMITS_SLOT = 3;
    uint256 private constant GUEST_REVEALED_SLOT = 4;
    uint256 private constant POSTED_SHARES_SLOT = 5;
    uint256 private constant CLAIMABLE_SLOT = 6;
    bytes32 private constant LAST_ROUND_SLOT = bytes32(uint256(7));

    error NotReady();

    constructor(address core) {
        if (core == address(0)) revert NotReady();
        CORE = IAstragalCoreRead(core);
    }

    // ---- slot helpers ----

    /// @notice Mapping slot: keccak256(abi.encode(key, slot)).
    function _slot(bytes32 key, uint256 slot) internal view returns (bytes32) {
        return CORE.viewSlot(keccak256(abi.encode(key, slot)));
    }

    function _roundBase(uint64 r) internal pure returns (bytes32) {
        return keccak256(abi.encode(r, ROUNDS_SLOT));
    }

    /// @notice The Round's packed first slot (11 small fields).
    function _roundPacked(uint64 r) internal view returns (uint256) {
        return uint256(CORE.viewSlot(_roundBase(r)));
    }

    function _roundValue(uint64 r) internal view returns (bytes32) {
        return CORE.viewSlot(bytes32(uint256(_roundBase(r)) + 2));
    }

    function _openBlock(uint256 packed) internal pure returns (uint64) {
        return uint64(packed & 0xffffffffffffffff);
    }

    function _statusOf(uint256 packed) internal pure returns (IAstragal.Status) {
        return IAstragal.Status(uint8((packed >> 128) & 0xff));
    }

    function _anchorBase(uint64 r, address a) internal pure returns (bytes32) {
        return keccak256(abi.encode(a, keccak256(abi.encode(r, ANCHORS_SLOT))));
    }

    // ---- IAstragalViews ----

    function roundLength() external view returns (uint32) {
        return CORE.COMMIT_BLOCKS() + CORE.ACK_BLOCKS() + CORE.REVEAL_BLOCKS() + CORE.RECON_BLOCKS();
    }

    function lastRound() external view returns (uint64) {
        return uint64(uint256(CORE.viewSlot(LAST_ROUND_SLOT)));
    }

    function status(uint64 roundId) external view returns (IAstragal.Status) {
        return _statusOf(_roundPacked(roundId));
    }

    function timing(uint64 roundId) external view returns (uint64, uint64, uint64, uint64, uint64) {
        uint256 packed = _roundPacked(roundId);
        uint64 openBlock = _openBlock(packed);
        if (openBlock == 0) return (0, 0, 0, 0, 0);
        uint32 commit = CORE.COMMIT_BLOCKS();
        uint32 ack = CORE.ACK_BLOCKS();
        uint32 reveal = CORE.REVEAL_BLOCKS();
        uint32 recon = CORE.RECON_BLOCKS();
        return (
            openBlock,
            openBlock + commit,
            openBlock + commit + ack,
            openBlock + commit + ack + reveal,
            openBlock + commit + ack + reveal + recon
        );
    }

    function commitEndOf(uint64 roundId) external view returns (uint64) {
        uint256 packed = _roundPacked(roundId);
        uint64 openBlock = _openBlock(packed);
        if (openBlock == 0) return 0;
        return openBlock + CORE.COMMIT_BLOCKS();
    }

    function randomness(uint64 roundId) external view returns (bytes32 value, bool ready) {
        uint256 packed = _roundPacked(roundId);
        return (_roundValue(roundId), _statusOf(packed) == IAstragal.Status.Finalized);
    }

    function requireRandomness(uint64 roundId) external view returns (bytes32) {
        uint256 packed = _roundPacked(roundId);
        if (_statusOf(packed) != IAstragal.Status.Finalized) revert NotReady();
        return _roundValue(roundId);
    }

    function isStrong(uint64 roundId) external view returns (bool) {
        uint256 packed = _roundPacked(roundId);
        return _statusOf(packed) == IAstragal.Status.Finalized && uint8((packed >> 160) & 0xff) >= 1;
    }

    function strength(uint64 roundId) external view returns (uint8, uint16) {
        uint256 packed = _roundPacked(roundId);
        if (_statusOf(packed) != IAstragal.Status.Finalized) return (0, 0);
        return (uint8((packed >> 160) & 0xff), uint16((packed >> 168) & 0xffff));
    }

    function derive(uint64 roundId, address consumer, bytes32 salt) external view returns (bytes32) {
        uint256 packed = _roundPacked(roundId);
        if (_statusOf(packed) != IAstragal.Status.Finalized) revert NotReady();
        return keccak256(abi.encode(Domains.DOM_DERIVE, _roundValue(roundId), consumer, salt));
    }

    /// @notice Newest Open round whose commit window still has at least `minLead` blocks left, else 0.
    function openRoundFor(uint32 minLead) external view returns (uint64) {
        uint64 r = uint64(uint256(CORE.viewSlot(LAST_ROUND_SLOT)));
        uint32 commit = CORE.COMMIT_BLOCKS();
        for (uint8 checked = 0; checked < 8 && r >= 1; checked++) {
            uint256 packed = _roundPacked(r);
            if (_statusOf(packed) == IAstragal.Status.Open) {
                uint64 commitEnd = _openBlock(packed) + commit;
                if (commitEnd > block.number && commitEnd - block.number >= minLead) return r;
            }
            if (r == 1) break;
            r--;
        }
        return 0;
    }

    function round(uint64 r)
        external
        view
        returns (
            uint64,
            uint64,
            IAstragal.Status,
            uint8,
            uint16,
            uint8,
            uint16,
            uint8,
            bool,
            uint8,
            uint8,
            bytes32,
            bytes32
        )
    {
        // Same packed layout as the core's removed `round()` (see the frozen
        // layout above); the tuple is built in memory and returned directly
        // because 13 return values cannot all be live in the legacy codegen.
        bytes32 base = _roundBase(r);
        uint256 packed = uint256(CORE.viewSlot(base));
        bytes32 acc = CORE.viewSlot(bytes32(uint256(base) + 1));
        bytes32 value = CORE.viewSlot(bytes32(uint256(base) + 2));
        assembly {
            let ptr := mload(64)
            mstore(ptr, and(packed, 0xffffffffffffffff))
            mstore(add(ptr, 32), and(shr(64, packed), 0xffffffffffffffff))
            mstore(add(ptr, 64), and(shr(128, packed), 0xff))
            mstore(add(ptr, 96), and(shr(136, packed), 0xff))
            mstore(add(ptr, 128), and(shr(144, packed), 0xffff))
            mstore(add(ptr, 160), and(shr(160, packed), 0xff))
            mstore(add(ptr, 192), and(shr(168, packed), 0xffff))
            mstore(add(ptr, 224), and(shr(184, packed), 0xff))
            mstore(add(ptr, 256), and(shr(192, packed), 0xff))
            mstore(add(ptr, 288), and(shr(200, packed), 0xff))
            mstore(add(ptr, 320), and(shr(208, packed), 0xff))
            mstore(add(ptr, 352), acc)
            mstore(add(ptr, 384), value)
            return(ptr, 416)
        }
    }

    function anchorOf(uint64 r, address a)
        external
        view
        returns (
            bytes32 secretCommit,
            bytes32 sharesRoot,
            address refundTo,
            uint96 bond,
            uint8 index,
            uint8 ackedMask,
            uint8 postedMask,
            uint8 state
        )
    {
        bytes32 base = _anchorBase(r, a);
        secretCommit = CORE.viewSlot(base);
        sharesRoot = CORE.viewSlot(bytes32(uint256(base) + 1));
        uint256 refundBond = uint256(CORE.viewSlot(bytes32(uint256(base) + 2)));
        refundTo = address(uint160(refundBond));
        bond = uint96(refundBond >> 160);
        uint256 flags = uint256(CORE.viewSlot(bytes32(uint256(base) + 3)));
        index = uint8(flags & 0xff);
        ackedMask = uint8((flags >> 8) & 0xff);
        postedMask = uint8((flags >> 16) & 0xff);
        state = uint8((flags >> 24) & 0xff);
    }

    function anchorAtIndex(uint64 r, uint8 i) external view returns (address) {
        bytes32 slot = keccak256(abi.encode(i, keccak256(abi.encode(r, ANCHOR_AT_INDEX_SLOT))));
        return address(uint160(uint256(CORE.viewSlot(slot))));
    }

    function guestCommitOf(uint64 r, address g) external view returns (bytes32) {
        bytes32 slot = keccak256(abi.encode(g, keccak256(abi.encode(r, GUEST_COMMITS_SLOT))));
        return CORE.viewSlot(slot);
    }

    function guestRevealed(uint64 r, address g) external view returns (bool) {
        bytes32 slot = keccak256(abi.encode(g, keccak256(abi.encode(r, GUEST_REVEALED_SLOT))));
        return uint256(CORE.viewSlot(slot)) != 0;
    }

    function anchorSettled(uint64 r, address a) external view returns (bool) {
        bytes32 base = _anchorBase(r, a);
        uint256 flags = uint256(CORE.viewSlot(bytes32(uint256(base) + 3)));
        return (flags & (uint256(1) << 32)) != 0;
    }

    function sharePosted(uint64 r, address a, uint8 seat) external view returns (bool posted, uint256 y) {
        bytes32 base = _anchorBase(r, a);
        uint256 flags = uint256(CORE.viewSlot(bytes32(uint256(base) + 3)));
        uint8 postedMask = uint8((flags >> 16) & 0xff);
        posted = (postedMask & (1 << (seat - 1))) != 0;
        bytes32 slot =
            keccak256(abi.encode(seat, keccak256(abi.encode(a, keccak256(abi.encode(r, POSTED_SHARES_SLOT))))));
        y = uint256(CORE.viewSlot(slot));
    }

    function claimable(address account) external view returns (uint256) {
        return uint256(_slot(bytes32(uint256(uint160(account))), CLAIMABLE_SLOT));
    }

    // ---- digests (Spec 2.4) — identical to the core's removed views ----

    function digestGuest(uint64 r, address g, bytes32 secretCommit, uint64 deadline) external view returns (bytes32) {
        return
            keccak256(abi.encode(Domains.DOM_GUEST_COMMIT, block.chainid, address(CORE), r, g, secretCommit, deadline));
    }

    function digestAnchor(
        uint64 r,
        address a,
        bytes32 secretCommit,
        bytes32 sharesRoot,
        bytes32 envelopesRoot,
        address refundTo,
        uint64 deadline
    ) external view returns (bytes32) {
        return keccak256(
            abi.encode(
                Domains.DOM_ANCHOR_COMMIT,
                block.chainid,
                address(CORE),
                r,
                a,
                secretCommit,
                sharesRoot,
                envelopesRoot,
                refundTo,
                CORE.ANCHOR_BOND(),
                deadline
            )
        );
    }

    function digestAck(uint64 r, uint8 seat, address keeper, uint8 mask, uint64 deadline)
        external
        view
        returns (bytes32)
    {
        return keccak256(abi.encode(Domains.DOM_ACK, block.chainid, address(CORE), r, seat, keeper, mask, deadline));
    }
}
