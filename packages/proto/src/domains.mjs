// Domain-separation tags (Spec 2.4). Each tag is keccak256 of its ASCII name,
// exactly as in contracts/src/libs/Domains.sol — the two sides must agree
// byte for byte (proven by the cross-language vectors).
import { keccak256String } from './keccak.mjs';

function tag(name) {
  return keccak256String(name);
}

export const DOM_SECRET = tag('ASTRAGAL_SECRET_V1');
export const DOM_SHARE = tag('ASTRAGAL_SHARE_V1');
export const DOM_COEF = tag('ASTRAGAL_COEF_V1');
export const DOM_TERM = tag('ASTRAGAL_TERM_V1');
export const DOM_OUT = tag('ASTRAGAL_OUT_V1');
export const DOM_DERIVE = tag('ASTRAGAL_DERIVE_V1');
export const DOM_GUEST_COMMIT = tag('ASTRAGAL_GUEST_COMMIT_V1');
export const DOM_ANCHOR_COMMIT = tag('ASTRAGAL_ANCHOR_COMMIT_V1');
export const DOM_ACK = tag('ASTRAGAL_ACK_V1');
export const DOM_SEAT_CLAIM = tag('ASTRAGAL_SEAT_CLAIM_V1');
export const DOM_SEAT_LEAVE = tag('ASTRAGAL_SEAT_LEAVE_V1');
export const DOM_RAFFLE_ENTRY = tag('ASTRAGAL_RAFFLE_ENTRY_V1');
export const DOM_DICE_PLAY = tag('ASTRAGAL_DICE_PLAY_V1');
export const DOM_MIX = tag('ASTRAGAL_MIX_V1');

export const DOMAINS = {
  DOM_SECRET,
  DOM_SHARE,
  DOM_COEF,
  DOM_TERM,
  DOM_OUT,
  DOM_DERIVE,
  DOM_GUEST_COMMIT,
  DOM_ANCHOR_COMMIT,
  DOM_ACK,
  DOM_SEAT_CLAIM,
  DOM_SEAT_LEAVE,
  DOM_RAFFLE_ENTRY,
  DOM_DICE_PLAY,
  DOM_MIX,
};
