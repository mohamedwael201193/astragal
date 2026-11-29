// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {PqBase} from "./PqBase.sol";
import {KeeperRegistry} from "./KeeperRegistry.sol";
import {Domains} from "./libs/Domains.sol";
import {Shamir} from "./libs/Shamir.sol";
import {IAstragal} from "./interfaces/IAstragal.sol";

/// @title Astragal
/// @notice Bonded commit-reveal randomness with a threshold keeper fallback (Spec 2.5, 2.8, 2.9).
/// @dev No owner/admin/pause/upgrade. Only narrow immutables. All windows are block numbers;
///      block.timestamp is never read here. Payouts are pull (`claimable` + `withdraw`);
///      state is written before any external call and every payable/external-call function
///      carries a reentrancy lock. Guests reveal before anchors (ordering is the anti-bias
///      device, Spec 2.5.1). Uncertified anchors cannot reveal and are refunded; an
///      inconsistent dealer can never reveal (reveal recomputes the whole dealing) and
///      reconstruction proves fraud on chain. Each adversarial bias bit costs one anchor
///      bond (plus keeper bonds in the colluding-keeper case) — priced, not eliminated.
contract Astragal is PqBase, IAstragal {
    /// @notice Burn address for forfeited bonds (rest after the settler share).
    address public constant DEAD = 0x000000000000000000000000000000000000dEaD;

    KeeperRegistry public immutable REGISTRY;
    uint8 public immutable N;
    uint8 public immutable T;
    uint8 public immutable A;
    uint32 public immutable COMMIT_BLOCKS;
    uint32 public immutable ACK_BLOCKS;
    uint32 public immutable REVEAL_BLOCKS;
    uint32 public immutable RECON_BLOCKS;
    uint32 public immutable OPEN_GAP;
    uint256 public immutable ANCHOR_BOND;
    uint256 public immutable KEEPER_SLASH;
    uint16 public immutable RECON_PENALTY_BPS;
    uint16 public immutable SETTLER_BPS;
    uint8 public immutable MAX_ANCHORS;
    uint16 public immutable MAX_GUESTS;
    uint256 public immutable MAX_ENVELOPE_BYTES;

    enum AnchorState {
        None,
        Committed,
        Certified,
        Uncertified,
        Revealed,
        Reconstructed,
        Fraud,
        Excluded
    }

    struct Round {
        uint64 openBlock;
        uint64 epoch;
        Status status;
        uint8 anchorCount;
        uint16 guestCount;
        uint8 anchorsIncluded;
        uint16 guestsIncluded;
        uint8 unresolved;
        bool acksClosed;
        uint8 ackSeats;
        uint8 certifiedMask;
        bytes32 acc;
        bytes32 value;
    }

    struct Anchor {
        bytes32 secretCommit;
        bytes32 sharesRoot;
        address refundTo;
        uint96 bond;
        uint8 index;
        uint8 ackedMask;
        uint8 postedMask;
        AnchorState state;
        bool settled;
    }

    mapping(uint64 => Round) private _rounds;
    mapping(uint64 => mapping(address => Anchor)) private _anchors;
    mapping(uint64 => mapping(uint8 => address)) private _anchorAtIndex;
    mapping(uint64 => mapping(address => bytes32)) private _guestCommits;
    mapping(uint64 => mapping(address => bool)) private _guestRevealed;
    mapping(uint64 => mapping(address => mapping(uint8 => uint256))) private _postedShares;
    mapping(address => uint256) private _claimable;

    uint64 private _lastRound;
    uint64 private _lastOpen;
    bool private _locked;

    event GuestCommitted(uint64 indexed r, address indexed guest, bytes32 secretCommit);
    event AnchorCommitted(
        uint64 indexed r,
        address indexed anchor,
        uint8 index,
        bytes32 secretCommit,
        bytes32 sharesRoot,
        bytes32 envelopesRoot,
        address refundTo,
        bytes32[] shareCommits
    );
    event EnvelopeSealed(uint64 indexed r, address indexed anchor, uint8 indexed seat, bytes envelope);
    event Acked(uint64 indexed r, uint8 indexed seat, address keeper, uint8 anchorMask);
    event AcksClosed(uint64 indexed r, uint8 certifiedMask, uint8 unresolved);
    event GuestRevealed(uint64 indexed r, address indexed guest, uint256 secret);
    event AnchorRevealed(uint64 indexed r, address indexed anchor, uint256 secret);
    event SharePosted(uint64 indexed r, address indexed anchor, uint8 indexed seat, uint256 y);
    event AnchorReconstructed(uint64 indexed r, address indexed anchor, uint256 secret);
    event DealingFraudProven(uint64 indexed r, address indexed anchor, uint256 interpolated);
    event BondSettled(uint64 indexed r, address indexed anchor, uint8 finalState, uint256 refunded, uint256 forfeited);

    error TooSoon();
    error EpochEnding();
    error CommitteeNotReady();
    error UnknownRound();
    error WrongWindow();
    error Expired();
    error AlreadyCommitted();
    error TooManyGuests();
    error TooManyAnchors();
    error WrongBond();
    error BadShareCommits();
    error BadEnvelopes();
    error BadEnvelopeRoot();
    error BadEnvelopeSize();
    error AlreadyAcked();
    error BadMask();
    error UnknownSeat();
    error NotCertified();
    error AlreadyRevealed();
    error InconsistentDealing();
    error NotReady();
    error AlreadySettled();
    error BadSecret();
    error BadShare();
    error NotPosted();
    error BadSeats();
    error BadRefundTo();
    error NothingToWithdraw();
    error TransferFailed();
    error Reentrant();
    error ReconstructFirst();

    modifier nonReentrant() {
        if (_locked) revert Reentrant();
        _locked = true;
        _;
        _locked = false;
    }

    /// @notice Constructor parameters, grouped so the constructor stays under the
    ///      stack limit (19 separate parameters overflow it).
    struct Params {
        address verifyPc;
        address keysPc;
        address registry;
        uint8 n;
        uint8 t;
        uint8 a;
        uint32 commitBlocks;
        uint32 ackBlocks;
        uint32 revealBlocks;
        uint32 reconBlocks;
        uint32 openGap;
        uint256 anchorBond;
        uint256 keeperSlash;
        uint16 reconPenaltyBps;
        uint16 settlerBps;
        uint8 maxAnchors;
        uint16 maxGuests;
        uint256 maxEnvelopeBytes;
    }

    constructor(Params memory p) PqBase(p.verifyPc, p.keysPc) {
        if (p.registry == address(0)) revert CommitteeNotReady();
        if (p.n == 0 || p.t == 0 || p.a == 0 || p.t > p.n || p.a < p.t || p.a > p.n) revert BadShareCommits();
        if (p.commitBlocks == 0 || p.ackBlocks == 0 || p.revealBlocks == 0 || p.reconBlocks == 0 || p.openGap == 0) {
            revert WrongWindow();
        }
        if (p.anchorBond == 0 || p.reconPenaltyBps > 10000 || p.settlerBps > 10000) revert WrongBond();
        if (p.maxAnchors == 0 || p.maxAnchors > 8 || p.maxGuests == 0) revert TooManyAnchors();
        REGISTRY = KeeperRegistry(p.registry);
        N = p.n;
        T = p.t;
        A = p.a;
        COMMIT_BLOCKS = p.commitBlocks;
        ACK_BLOCKS = p.ackBlocks;
        REVEAL_BLOCKS = p.revealBlocks;
        RECON_BLOCKS = p.reconBlocks;
        OPEN_GAP = p.openGap;
        ANCHOR_BOND = p.anchorBond;
        KEEPER_SLASH = p.keeperSlash;
        RECON_PENALTY_BPS = p.reconPenaltyBps;
        SETTLER_BPS = p.settlerBps;
        MAX_ANCHORS = p.maxAnchors;
        MAX_GUESTS = p.maxGuests;
        MAX_ENVELOPE_BYTES = p.maxEnvelopeBytes;
    }

    /// @notice Total round length in blocks: COMMIT + ACK + REVEAL + RECON.
    function roundLength() external view returns (uint32) {
        return COMMIT_BLOCKS + ACK_BLOCKS + REVEAL_BLOCKS + RECON_BLOCKS;
    }

    // ---- IAstragal views ----

    function lastRound() external view returns (uint64) {
        return _lastRound;
    }

    function status(uint64 roundId) external view returns (Status) {
        return _rounds[roundId].status;
    }

    function timing(uint64 roundId) external view returns (uint64, uint64, uint64, uint64, uint64) {
        Round storage r = _rounds[roundId];
        if (r.openBlock == 0) return (0, 0, 0, 0, 0);
        return (
            r.openBlock,
            r.openBlock + COMMIT_BLOCKS,
            r.openBlock + COMMIT_BLOCKS + ACK_BLOCKS,
            r.openBlock + COMMIT_BLOCKS + ACK_BLOCKS + REVEAL_BLOCKS,
            r.openBlock + COMMIT_BLOCKS + ACK_BLOCKS + REVEAL_BLOCKS + RECON_BLOCKS
        );
    }

    /// @notice Commit-window end for a round (0 for an unknown round).
    function commitEndOf(uint64 roundId) external view returns (uint64) {
        Round storage rd = _rounds[roundId];
        if (rd.openBlock == 0) return 0;
        return rd.openBlock + COMMIT_BLOCKS;
    }

    function randomness(uint64 roundId) external view returns (bytes32 value, bool ready) {
        Round storage rd = _rounds[roundId];
        return (rd.value, rd.status == Status.Finalized);
    }

    function requireRandomness(uint64 roundId) external view returns (bytes32) {
        Round storage rd = _rounds[roundId];
        if (rd.status != Status.Finalized) revert NotReady();
        return rd.value;
    }

    function isStrong(uint64 roundId) external view returns (bool) {
        Round storage rd = _rounds[roundId];
        return rd.status == Status.Finalized && rd.anchorsIncluded >= 1;
    }

    function strength(uint64 roundId) external view returns (uint8, uint16) {
        Round storage rd = _rounds[roundId];
        if (rd.status != Status.Finalized) return (0, 0);
        return (rd.anchorsIncluded, rd.guestsIncluded);
    }

    function derive(uint64 roundId, address consumer, bytes32 salt) external view returns (bytes32) {
        Round storage rd = _rounds[roundId];
        if (rd.status != Status.Finalized) revert NotReady();
        return keccak256(abi.encode(Domains.DOM_DERIVE, rd.value, consumer, salt));
    }

    /// @notice Newest Open round whose commit window still has at least `minLead` blocks left, else 0.
    function openRoundFor(uint32 minLead) external view returns (uint64) {
        uint64 r = _lastRound;
        for (uint8 checked = 0; checked < 8 && r >= 1; checked++) {
            Round storage rd = _rounds[r];
            if (rd.status == Status.Open) {
                uint64 commitEnd = rd.openBlock + COMMIT_BLOCKS;
                if (commitEnd > block.number && commitEnd - block.number >= minLead) return r;
            }
            if (r == 1) break;
            r--;
        }
        return 0;
    }

    function precompiles() external pure override(IAstragal, PqBase) returns (address verifyPc, address keysPc) {
        return (0x0000000000000000000000000000000000000a01, 0x0000000000000000000000000000000000000a02);
    }

    // ---- extended views (Spec 3.6) ----

    function round(uint64 r)
        external
        view
        returns (uint64, uint64, Status, uint8, uint16, uint8, uint16, uint8, bool, uint8, uint8, bytes32, bytes32)
    {
        // Assembly return: 13 return values cannot all be live in the legacy
        // codegen (16-slot stack), so the tuple is built in memory and returned
        // directly. Layout (Solidity packs struct members low-bits-first):
        // _rounds is storage slot 0; a Round's 11 small fields pack into slot
        // base+0 (openBlock bits 0..63, epoch 64..127, status 128..135,
        // anchorCount 136..143, guestCount 144..159, anchorsIncluded 160..167,
        // guestsIncluded 168..183, unresolved 184..191, acksClosed 192,
        // ackSeats 200..207, certifiedMask 208..215); acc is base+1, value base+2.
        // IF THE Round STRUCT FIELD ORDER CHANGES, UPDATE THIS.
        assembly {
            mstore(0, r)
            mstore(32, 0)
            let base := keccak256(0, 64)
            let packed := sload(base)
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
            mstore(add(ptr, 352), sload(add(base, 1)))
            mstore(add(ptr, 384), sload(add(base, 2)))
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
        Anchor storage an = _anchors[r][a];
        return
            (
                an.secretCommit,
                an.sharesRoot,
                an.refundTo,
                an.bond,
                an.index,
                an.ackedMask,
                an.postedMask,
                uint8(an.state)
            );
    }

    function anchorAtIndex(uint64 r, uint8 i) external view returns (address) {
        return _anchorAtIndex[r][i];
    }

    function guestCommitOf(uint64 r, address g) external view returns (bytes32) {
        return _guestCommits[r][g];
    }

    function guestRevealed(uint64 r, address g) external view returns (bool) {
        return _guestRevealed[r][g];
    }

    function anchorSettled(uint64 r, address a) external view returns (bool) {
        return _anchors[r][a].settled;
    }

    function sharePosted(uint64 r, address a, uint8 seat) external view returns (bool posted, uint256 y) {
        posted = (_anchors[r][a].postedMask & (1 << (seat - 1))) != 0;
        y = _postedShares[r][a][seat];
    }

    function claimable(address account) external view returns (uint256) {
        return _claimable[account];
    }

    // ---- digests (Spec 2.4) ----

    function digestGuest(uint64 r, address g, bytes32 secretCommit, uint64 deadline) external view returns (bytes32) {
        return _guestDigest(r, g, secretCommit, deadline);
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
        return _anchorDigest(r, a, secretCommit, sharesRoot, envelopesRoot, refundTo, deadline);
    }

    function digestAck(uint64 r, uint8 seat, address keeper, uint8 mask, uint64 deadline)
        external
        view
        returns (bytes32)
    {
        return _ackDigest(r, seat, keeper, mask, deadline);
    }

    // ---- lifecycle ----

    function openRound() external returns (uint64) {
        uint64 cur = uint64(block.number);
        if (cur < _lastOpen + OPEN_GAP) revert TooSoon();
        uint64 epoch = REGISTRY.epochOf(cur);
        uint32 len = COMMIT_BLOCKS + ACK_BLOCKS + REVEAL_BLOCKS + RECON_BLOCKS;
        if (cur + len > REGISTRY.epochEnd(epoch)) revert EpochEnding();
        // State first (a reverting freeze rolls everything back anyway).
        _lastOpen = cur;
        uint8 occupied = REGISTRY.freeze(epoch);
        if (occupied < A) revert CommitteeNotReady();
        uint64 r = ++_lastRound;
        Round storage rd = _rounds[r];
        rd.openBlock = cur;
        rd.epoch = epoch;
        rd.status = Status.Open;
        emit RoundOpened(
            r,
            epoch,
            cur,
            cur + COMMIT_BLOCKS,
            cur + COMMIT_BLOCKS + ACK_BLOCKS,
            cur + COMMIT_BLOCKS + ACK_BLOCKS + REVEAL_BLOCKS,
            cur + len
        );
        return r;
    }

    function commitGuest(uint64 r, address guest, bytes32 secretCommit, uint64 deadline, bytes calldata sig) external {
        Round storage rd = _rounds[r];
        if (rd.status != Status.Open) revert UnknownRound();
        uint64 cur = uint64(block.number);
        if (cur < rd.openBlock || cur >= rd.openBlock + COMMIT_BLOCKS) revert WrongWindow();
        if (cur > deadline) revert Expired();
        if (secretCommit == bytes32(0)) revert BadSecret();
        if (_guestCommits[r][guest] != bytes32(0)) revert AlreadyCommitted();
        if (rd.guestCount >= MAX_GUESTS) revert TooManyGuests();
        _requireSig(guest, _guestDigest(r, guest, secretCommit, deadline), sig);
        _guestCommits[r][guest] = secretCommit;
        rd.guestCount++;
        emit GuestCommitted(r, guest, secretCommit);
    }

    /// @notice Anchor-commit inputs, packed into one memory struct so the internal
    ///      functions take a single pointer (the 9-parameter external function
    ///      overflows the 16-slot stack on any multi-argument call).
    struct AnchorCommitInput {
        uint64 r;
        address anchor;
        bytes32 secretCommit;
        bytes32[] shareCommits;
        bytes32 envelopesRoot;
        address refundTo;
        uint64 deadline;
        bytes sig;
        bytes[] envelopes;
    }

    function commitAnchor(
        uint64 r,
        address anchor,
        bytes32 secretCommit,
        bytes32[] calldata shareCommits,
        bytes32 envelopesRoot,
        address refundTo,
        uint64 deadline,
        bytes calldata sig,
        bytes[] calldata envelopes
    ) external payable nonReentrant {
        AnchorCommitInput memory c = AnchorCommitInput({
            r: r,
            anchor: anchor,
            secretCommit: secretCommit,
            shareCommits: shareCommits,
            envelopesRoot: envelopesRoot,
            refundTo: refundTo,
            deadline: deadline,
            sig: sig,
            envelopes: envelopes
        });
        _commitAnchor(c);
    }

    /// @notice Validate + store an anchor commit. All inputs arrive via one struct
    ///      pointer, so no call in here carries more than 4 arguments.
    function _commitAnchor(AnchorCommitInput memory c) internal {
        Round storage rd = _rounds[c.r];
        if (rd.status != Status.Open) revert UnknownRound();
        uint64 cur = uint64(block.number);
        if (cur < rd.openBlock || cur >= rd.openBlock + COMMIT_BLOCKS) revert WrongWindow();
        if (cur > c.deadline) revert Expired();
        if (msg.value != ANCHOR_BOND) revert WrongBond();
        if (c.refundTo == address(0)) revert BadRefundTo();
        if (c.secretCommit == bytes32(0)) revert BadSecret();
        if (_anchors[c.r][c.anchor].state != AnchorState.None) revert AlreadyCommitted();
        if (rd.anchorCount >= MAX_ANCHORS) revert TooManyAnchors();
        if (c.shareCommits.length != N) revert BadShareCommits();
        if (c.envelopes.length != N) revert BadEnvelopes();
        bytes32 sharesRoot = keccak256(abi.encodePacked(c.shareCommits));
        // Envelope availability: every occupied seat gets a non-empty envelope
        // (<= MAX_ENVELOPE_BYTES); empty seats get an empty one. The root is
        // computed, never trusted.
        if (_checkEnvelopes(c.r, c.anchor, rd.epoch, c.envelopes) != c.envelopesRoot) revert BadEnvelopeRoot();
        bytes32 digest = _anchorDigest(c, sharesRoot);
        _requireSig(c.anchor, digest, c.sig);
        uint8 index = rd.anchorCount;
        _anchors[c.r][c.anchor] = Anchor({
            secretCommit: c.secretCommit,
            sharesRoot: sharesRoot,
            refundTo: c.refundTo,
            bond: uint96(ANCHOR_BOND),
            index: index,
            ackedMask: 0,
            postedMask: 0,
            state: AnchorState.Committed,
            settled: false
        });
        _anchorAtIndex[c.r][index] = c.anchor;
        rd.anchorCount++;
        emit AnchorCommitted(
            c.r, c.anchor, index, c.secretCommit, sharesRoot, c.envelopesRoot, c.refundTo, c.shareCommits
        );
    }

    function ack(uint64 r, uint8 seat, uint8 anchorMask, uint64 deadline, bytes calldata sig) external {
        Round storage rd = _rounds[r];
        if (rd.status != Status.Open) revert UnknownRound();
        uint64 cur = uint64(block.number);
        uint64 commitEnd = rd.openBlock + COMMIT_BLOCKS;
        uint64 ackEnd = commitEnd + ACK_BLOCKS;
        if (cur < commitEnd || cur >= ackEnd) revert WrongWindow();
        if (cur > deadline) revert Expired();
        if (seat < 1 || seat > N) revert UnknownSeat();
        address keeper = REGISTRY.keeperOf(rd.epoch, seat);
        if (keeper == address(0)) revert UnknownSeat();
        uint8 seatBit = uint8(1 << (seat - 1));
        if ((rd.ackSeats & seatBit) != 0) revert AlreadyAcked();
        if (rd.anchorCount == 0) {
            if (anchorMask != 0) revert BadMask();
        } else if ((uint256(anchorMask) & ~((uint256(1) << rd.anchorCount) - 1)) != 0) {
            revert BadMask();
        }
        if (msg.sender != keeper) {
            _requireSig(keeper, _ackDigest(r, seat, keeper, anchorMask, deadline), sig);
        }
        rd.ackSeats |= seatBit;
        _applyAck(r, anchorMask, seatBit);
        emit Acked(r, seat, keeper, anchorMask);
    }

    function revealGuest(uint64 r, address guest, uint256 secret) external {
        Round storage rd = _rounds[r];
        if (rd.status != Status.Open) revert UnknownRound();
        uint64 cur = uint64(block.number);
        uint64 commitEnd = rd.openBlock + COMMIT_BLOCKS;
        uint64 ackEnd = commitEnd + ACK_BLOCKS;
        if (cur < commitEnd || cur >= ackEnd) revert WrongWindow();
        bytes32 commit = _guestCommits[r][guest];
        if (commit == bytes32(0)) revert UnknownRound();
        if (_guestRevealed[r][guest]) revert AlreadyRevealed();
        if (secret >= Shamir.P) revert BadSecret();
        if (!_matchesSecretCommit(r, guest, secret, commit)) revert BadSecret();
        _guestRevealed[r][guest] = true;
        rd.acc ^= keccak256(abi.encode(Domains.DOM_TERM, r, guest, secret));
        rd.guestsIncluded++;
        emit GuestRevealed(r, guest, secret);
    }

    function closeAcks(uint64 r) external {
        Round storage rd = _rounds[r];
        if (rd.status != Status.Open) revert UnknownRound();
        uint64 ackEnd = rd.openBlock + COMMIT_BLOCKS + ACK_BLOCKS;
        if (block.number < ackEnd) revert WrongWindow();
        _closeAcks(rd, r);
    }

    function revealAnchor(uint64 r, address anchor, uint256 secret, bytes32 seed, bytes32[] calldata shareCommits)
        external
    {
        Round storage rd = _rounds[r];
        if (rd.status != Status.Open) revert UnknownRound();
        _closeAcksLazy(rd, r);
        uint64 cur = uint64(block.number);
        uint64 ackEnd = rd.openBlock + COMMIT_BLOCKS + ACK_BLOCKS;
        uint64 revealEnd = ackEnd + REVEAL_BLOCKS;
        if (cur < ackEnd || cur >= revealEnd) revert WrongWindow();
        Anchor storage an = _anchors[r][anchor];
        if (an.state != AnchorState.Certified) revert NotCertified();
        if (secret >= Shamir.P) revert BadSecret();
        if (shareCommits.length != N) revert BadShareCommits();
        if (keccak256(abi.encodePacked(shareCommits)) != an.sharesRoot) revert BadShareCommits();
        if (!_matchesSecretCommit(r, anchor, secret, an.secretCommit)) revert BadSecret();
        // Same-tx whole-dealing check: recompute every share and every commitment.
        _checkDealing(r, anchor, secret, seed, shareCommits);
        an.state = AnchorState.Revealed;
        rd.acc ^= keccak256(abi.encode(Domains.DOM_TERM, r, anchor, secret));
        rd.anchorsIncluded++;
        rd.unresolved--;
        emit AnchorRevealed(r, anchor, secret);
    }

    function postShare(uint64 r, address anchor, uint8 seat, uint256 y, bytes32[] calldata shareCommits) external {
        Round storage rd = _rounds[r];
        if (rd.status != Status.Open) revert UnknownRound();
        _closeAcksLazy(rd, r);
        uint64 cur = uint64(block.number);
        uint64 revealEnd = rd.openBlock + COMMIT_BLOCKS + ACK_BLOCKS + REVEAL_BLOCKS;
        uint64 reconEnd = revealEnd + RECON_BLOCKS;
        if (cur < revealEnd || cur >= reconEnd) revert WrongWindow();
        Anchor storage an = _anchors[r][anchor];
        if (an.state != AnchorState.Certified) revert NotCertified();
        if (seat < 1 || seat > N) revert UnknownSeat();
        if (y >= Shamir.P) revert BadShare();
        if (shareCommits.length != N) revert BadShareCommits();
        if (keccak256(abi.encodePacked(shareCommits)) != an.sharesRoot) revert BadShareCommits();
        if (
            keccak256(abi.encode(Domains.DOM_SHARE, block.chainid, address(this), r, anchor, seat, y))
                != shareCommits[seat - 1]
        ) revert BadShare();
        uint8 seatBit = uint8(1 << (seat - 1));
        if ((an.postedMask & seatBit) != 0) revert AlreadyCommitted();
        an.postedMask |= seatBit;
        _postedShares[r][anchor][seat] = y;
        emit SharePosted(r, anchor, seat, y);
    }

    function reconstruct(
        uint64 r,
        address anchor,
        uint8[] calldata seats,
        uint256 sClaim,
        bytes32[] calldata shareCommits
    ) external {
        Round storage rd = _rounds[r];
        if (rd.status == Status.None) revert UnknownRound();
        _reconstructWindow(
            rd,
            r,
            rd.openBlock + COMMIT_BLOCKS + ACK_BLOCKS + REVEAL_BLOCKS,
            rd.openBlock + COMMIT_BLOCKS + ACK_BLOCKS + REVEAL_BLOCKS + RECON_BLOCKS
        );
        Anchor storage an = _anchors[r][anchor];
        if (an.state != AnchorState.Certified) revert NotCertified();
        if (seats.length < T) revert BadSeats();
        if (shareCommits.length != N) revert BadShareCommits();
        if (keccak256(abi.encodePacked(shareCommits)) != an.sharesRoot) revert BadShareCommits();
        (uint8[] memory xs, uint256[] memory ys) = _postedShareSet(r, anchor, seats);
        if (!Shamir.checkInterpolation(xs, ys, sClaim)) revert InconsistentDealing();
        _applyReconstruct(rd, an, r, anchor, sClaim);
    }

    /// @notice Window gate for reconstruct: in-window (Open round) or LATE
    ///      (Finalized/Failed round, at/after reconEnd). A closed round only
    ///      accepts a late reconstruct (see _applyReconstruct).
    function _reconstructWindow(Round storage rd, uint64 r, uint64 revealEnd, uint64 reconEnd) internal {
        bool late = rd.status == Status.Finalized || rd.status == Status.Failed;
        if (rd.status == Status.Open) {
            _closeAcksLazy(rd, r);
            uint64 cur = uint64(block.number);
            if (cur < revealEnd || cur >= reconEnd) revert WrongWindow();
        } else if (!late || block.number < reconEnd) {
            revert WrongWindow();
        }
    }

    /// @notice Apply a proven reconstruction: state transition + (in-window
    ///      only) term inclusion in the round value. Late: the round value is
    ///      already fixed, so the term is NOT included — the state change only
    ///      settles the bond (penalty, not forfeit). Without this, an anchor
    ///      with >= T posted shares that nobody reconstructed before finalize
    ///      would have a bond stuck forever behind ReconstructFirst.
    function _applyReconstruct(Round storage rd, Anchor storage an, uint64 r, address anchor, uint256 sClaim) internal {
        bool late = rd.status == Status.Finalized || rd.status == Status.Failed;
        if (_matchesSecretCommit(r, anchor, sClaim, an.secretCommit)) {
            an.state = AnchorState.Reconstructed;
            if (!late) {
                // In-window: the term is included in the round value.
                rd.acc ^= keccak256(abi.encode(Domains.DOM_TERM, r, anchor, sClaim));
                rd.anchorsIncluded++;
                rd.unresolved--;
            }
            emit AnchorReconstructed(r, anchor, sClaim);
        } else {
            // Dealing fraud proven on chain: the dealer's own committed shares
            // interpolate to a value that is not the preimage of its secretCommit.
            an.state = AnchorState.Fraud;
            if (!late) rd.unresolved--;
            emit DealingFraudProven(r, anchor, sClaim);
        }
    }

    function finalize(uint64 r) external {
        Round storage rd = _rounds[r];
        if (rd.status != Status.Open) revert UnknownRound();
        _closeAcksLazy(rd, r);
        uint64 revealEnd = rd.openBlock + COMMIT_BLOCKS + ACK_BLOCKS + REVEAL_BLOCKS;
        uint64 reconEnd = revealEnd + RECON_BLOCKS;
        bool early = block.number >= revealEnd && rd.unresolved == 0;
        bool late = block.number >= reconEnd;
        if (!early && !late) revert NotReady();
        if (rd.anchorsIncluded + rd.guestsIncluded == 0) {
            rd.status = Status.Failed;
            emit RoundFailed(r);
            return;
        }
        rd.status = Status.Finalized;
        rd.value = keccak256(
            abi.encode(Domains.DOM_OUT, block.chainid, address(this), r, rd.acc, rd.anchorsIncluded, rd.guestsIncluded)
        );
        emit RoundFinalized(r, rd.value, rd.anchorsIncluded, rd.guestsIncluded);
    }

    function settleAnchor(uint64 r, address anchor) external nonReentrant {
        Round storage rd = _rounds[r];
        if (rd.openBlock == 0) revert UnknownRound();
        if (rd.status == Status.Open) {
            uint64 reconEnd = rd.openBlock + COMMIT_BLOCKS + ACK_BLOCKS + REVEAL_BLOCKS + RECON_BLOCKS;
            if (block.number < reconEnd) revert NotReady();
            _closeAcksLazy(rd, r);
        }
        Anchor storage an = _anchors[r][anchor];
        if (an.state == AnchorState.None) revert UnknownRound();
        if (an.settled) revert AlreadySettled();
        // Mark settled before any payout or slash call (checks-effects-interactions).
        an.settled = true;
        uint256 bond = an.bond;
        uint256 refunded = 0;
        uint256 forfeited = 0;
        if (an.state == AnchorState.Certified) {
            // Certified and never revealed: reconstruction failed (posted < T)
            // forfeits the bond AND slashes every withholding acker — even
            // when the round itself Failed (otherwise a round with no other
            // contributors would let withholders escape slashing).
            // A certified anchor with >= T shares posted must be reconstructed
            // first (in-window, or late via reconstruct after finalize).
            if (_popcount(an.postedMask) >= T) revert ReconstructFirst();
            an.state = AnchorState.Excluded;
            forfeited = bond;
            _forfeit(bond);
            uint8 withheld = an.ackedMask & uint8(~an.postedMask);
            for (uint8 seat = 1; seat <= N; seat++) {
                if ((withheld & uint8(1 << (seat - 1))) != 0) {
                    REGISTRY.slash(rd.epoch, seat, KEEPER_SLASH, msg.sender);
                }
            }
        } else if (an.state == AnchorState.Fraud) {
            // Proven dealing fraud forfeits, even in a Failed round.
            forfeited = bond;
            _forfeit(bond);
        } else if (rd.status == Status.Failed) {
            // A Failed round refunds every remaining anchor in full.
            refunded = bond;
            _claimable[an.refundTo] += bond;
        } else if (an.state == AnchorState.Uncertified) {
            // Uncertified anchors are excluded and refunded in full.
            refunded = bond;
            _claimable[an.refundTo] += bond;
        } else if (an.state == AnchorState.Revealed) {
            refunded = bond;
            _claimable[an.refundTo] += bond;
        } else if (an.state == AnchorState.Reconstructed) {
            uint256 penalty = (bond * RECON_PENALTY_BPS) / 10000;
            refunded = bond - penalty;
            _claimable[an.refundTo] += refunded;
            forfeited = penalty;
            _distributePenalty(an, penalty);
        } else {
            revert NotReady();
        }
        emit BondSettled(r, anchor, uint8(an.state), refunded, forfeited);
    }

    /// @notice Pull out a claimable balance.
    function withdraw() external nonReentrant {
        uint256 amount = _claimable[msg.sender];
        if (amount == 0) revert NothingToWithdraw();
        _claimable[msg.sender] = 0;
        (bool ok,) = payable(msg.sender).call{value: amount}("");
        if (!ok) revert TransferFailed();
    }

    // ---- internals ----

    /// @notice Recompute every share and every share commitment from (secret, seed);
    ///      any mismatch reverts InconsistentDealing.
    function _checkDealing(uint64 r, address anchor, uint256 secret, bytes32 seed, bytes32[] calldata shareCommits)
        internal
        view
    {
        for (uint8 j = 1; j <= N; j++) {
            uint256 y = Shamir.evalAt(secret, seed, T, j);
            if (
                keccak256(abi.encode(Domains.DOM_SHARE, block.chainid, address(this), r, anchor, j, y))
                    != shareCommits[j - 1]
            ) revert InconsistentDealing();
        }
    }

    /// @notice Load the posted shares for `seats` (validates seat range + posted bit).
    function _postedShareSet(uint64 r, address anchor, uint8[] calldata seats)
        internal
        view
        returns (uint8[] memory xs, uint256[] memory ys)
    {
        Anchor storage an = _anchors[r][anchor];
        xs = new uint8[](seats.length);
        ys = new uint256[](seats.length);
        for (uint256 i; i < seats.length; i++) {
            uint8 seat = seats[i];
            if (seat < 1 || seat > N) revert UnknownSeat();
            if ((an.postedMask & uint8(1 << (seat - 1))) == 0) revert NotPosted();
            xs[i] = seat;
            ys[i] = _postedShares[r][anchor][seat];
        }
    }

    /// @notice Validate envelopes against the epoch committee and return the computed
    ///      root (never trusted from the caller). Emits one EnvelopeSealed per seat.
    function _checkEnvelopes(uint64 r, address anchor, uint64 epoch, bytes[] memory envelopes)
        internal
        returns (bytes32 root)
    {
        bytes32[] memory envHashes = new bytes32[](N);
        for (uint8 j = 1; j <= N; j++) {
            address keeper = REGISTRY.keeperOf(epoch, j);
            bytes memory env = envelopes[j - 1];
            if (keeper != address(0)) {
                if (env.length == 0 || env.length > MAX_ENVELOPE_BYTES) revert BadEnvelopeSize();
                emit EnvelopeSealed(r, anchor, j, env);
            } else {
                if (env.length != 0) revert BadEnvelopes();
            }
            envHashes[j - 1] = keccak256(env);
        }
        return keccak256(abi.encodePacked(envHashes));
    }

    /// @notice True iff `secret` is the preimage of `commit` for `dealer` in round `r`.
    function _matchesSecretCommit(uint64 r, address dealer, uint256 secret, bytes32 commit)
        internal
        view
        returns (bool)
    {
        return keccak256(abi.encode(Domains.DOM_SECRET, block.chainid, address(this), r, dealer, secret)) == commit;
    }

    function _applyAck(uint64 r, uint8 anchorMask, uint8 seatBit) internal {
        uint8 count = _rounds[r].anchorCount;
        for (uint8 i = 0; i < count; i++) {
            if ((anchorMask & uint8(1 << i)) != 0) {
                _anchors[r][_anchorAtIndex[r][i]].ackedMask |= seatBit;
            }
        }
    }

    function _closeAcksLazy(Round storage rd, uint64 r) internal {
        uint64 ackEnd = rd.openBlock + COMMIT_BLOCKS + ACK_BLOCKS;
        if (!rd.acksClosed && block.number >= ackEnd) _closeAcks(rd, r);
    }

    function _closeAcks(Round storage rd, uint64 r) internal {
        if (rd.acksClosed) return;
        rd.acksClosed = true;
        uint8 unresolved = 0;
        uint8 certifiedMask = 0;
        for (uint8 i = 0; i < rd.anchorCount; i++) {
            address a = _anchorAtIndex[r][i];
            Anchor storage an = _anchors[r][a];
            if (an.state != AnchorState.Committed) continue;
            if (_popcount(an.ackedMask) >= A) {
                an.state = AnchorState.Certified;
                certifiedMask |= uint8(1 << i);
                unresolved++;
            } else {
                an.state = AnchorState.Uncertified;
            }
        }
        rd.certifiedMask = certifiedMask;
        rd.unresolved = unresolved;
        emit AcksClosed(r, certifiedMask, unresolved);
    }

    /// @notice Split a reconstruction penalty equally among the keepers that posted
    ///      a valid share (credit to each seat's refundTo); rounding remainder burned.
    function _distributePenalty(Anchor storage an, uint256 penalty) internal {
        uint8 posted = _popcount(an.postedMask);
        if (posted == 0 || penalty == 0) {
            if (penalty > 0) _burn(penalty);
            return;
        }
        uint256 per = penalty / posted;
        uint256 distributed = 0;
        for (uint8 seat = 1; seat <= N; seat++) {
            if ((an.postedMask & uint8(1 << (seat - 1))) == 0) continue;
            address refundTo = REGISTRY.seatRefundTo(seat);
            if (refundTo == address(0)) continue;
            _claimable[refundTo] += per;
            distributed += per;
        }
        if (penalty > distributed) _burn(penalty - distributed);
    }

    /// @notice Forfeit a bond: SETTLER_BPS to the settler's claimable, rest burned.
    function _forfeit(uint256 amount) internal {
        uint256 settlerShare = (amount * SETTLER_BPS) / 10000;
        if (settlerShare > 0) _claimable[msg.sender] += settlerShare;
        if (amount > settlerShare) _burn(amount - settlerShare);
    }

    function _burn(uint256 amount) internal {
        (bool ok,) = payable(DEAD).call{value: amount}("");
        if (!ok) revert TransferFailed();
    }

    function _guestDigest(uint64 r, address g, bytes32 secretCommit, uint64 deadline) internal view returns (bytes32) {
        return
            keccak256(abi.encode(Domains.DOM_GUEST_COMMIT, block.chainid, address(this), r, g, secretCommit, deadline));
    }

    /// @notice Struct overload for _commitAnchor (single pointer, no stack pressure).
    function _anchorDigest(AnchorCommitInput memory c, bytes32 sharesRoot) internal view returns (bytes32) {
        return _anchorDigest(c.r, c.anchor, c.secretCommit, sharesRoot, c.envelopesRoot, c.refundTo, c.deadline);
    }

    function _anchorDigest(
        uint64 r,
        address a,
        bytes32 secretCommit,
        bytes32 sharesRoot,
        bytes32 envelopesRoot,
        address refundTo,
        uint64 deadline
    ) internal view returns (bytes32) {
        return keccak256(
            abi.encode(
                Domains.DOM_ANCHOR_COMMIT,
                block.chainid,
                address(this),
                r,
                a,
                secretCommit,
                sharesRoot,
                envelopesRoot,
                refundTo,
                ANCHOR_BOND,
                deadline
            )
        );
    }

    function _ackDigest(uint64 r, uint8 seat, address keeper, uint8 mask, uint64 deadline)
        internal
        view
        returns (bytes32)
    {
        return keccak256(abi.encode(Domains.DOM_ACK, block.chainid, address(this), r, seat, keeper, mask, deadline));
    }

    function _popcount(uint8 x) internal pure returns (uint8 n) {
        while (x != 0) {
            n += x & 1;
            x >>= 1;
        }
    }
}
