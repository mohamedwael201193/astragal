// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @title Domains
/// @notice Domain-separation tags for every hash in the Astragal protocol (Spec 2.4).
/// @dev Each tag is keccak256 of its ASCII name. The same strings are hashed in
///      packages/proto/src/domains.ts; the two sides must agree byte for byte.
library Domains {
    bytes32 internal constant DOM_SECRET = keccak256("ASTRAGAL_SECRET_V1");
    bytes32 internal constant DOM_SHARE = keccak256("ASTRAGAL_SHARE_V1");
    bytes32 internal constant DOM_COEF = keccak256("ASTRAGAL_COEF_V1");
    bytes32 internal constant DOM_TERM = keccak256("ASTRAGAL_TERM_V1");
    bytes32 internal constant DOM_OUT = keccak256("ASTRAGAL_OUT_V1");
    bytes32 internal constant DOM_DERIVE = keccak256("ASTRAGAL_DERIVE_V1");
    bytes32 internal constant DOM_GUEST_COMMIT = keccak256("ASTRAGAL_GUEST_COMMIT_V1");
    bytes32 internal constant DOM_ANCHOR_COMMIT = keccak256("ASTRAGAL_ANCHOR_COMMIT_V1");
    bytes32 internal constant DOM_ACK = keccak256("ASTRAGAL_ACK_V1");
    bytes32 internal constant DOM_SEAT_CLAIM = keccak256("ASTRAGAL_SEAT_CLAIM_V1");
    bytes32 internal constant DOM_SEAT_LEAVE = keccak256("ASTRAGAL_SEAT_LEAVE_V1");
    bytes32 internal constant DOM_RAFFLE_ENTRY = keccak256("ASTRAGAL_RAFFLE_ENTRY_V1");
    bytes32 internal constant DOM_DICE_PLAY = keccak256("ASTRAGAL_DICE_PLAY_V1");
    bytes32 internal constant DOM_MIX = keccak256("ASTRAGAL_MIX_V1");
}
