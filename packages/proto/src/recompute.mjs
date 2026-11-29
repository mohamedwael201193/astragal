// A/B fault-demo recompute (Spec 2.17, DOCK 1). Pure functions over public
// round data — no chain reads here. The three-arm recompute is a CORRECTNESS
// CHECK ("verifies reconstruction returns the committed secret"), not the
// counterfactual; the counterfactual is the independent control ROUND, which
// abPair verifies.
//
// Terms are bytes32 hex; the round value is the DOM_OUT digest over the XOR
// of the included terms (see digests.mjs roundValue).

import { roundValue } from './digests.mjs';

const xor = (terms) => {
  let acc = 0n;
  for (const t of terms) acc ^= BigInt(t);
  return '0x' + acc.toString(16).padStart(64, '0');
};

/// @notice The three-arm recompute for one round, from public data only.
/// @param chainid, core, r Round identity (as in the DOM_OUT digest).
/// @param terms All included terms (bytes32 hex), X's term included.
/// @param xTerm X's term (must be one of `terms`).
/// @param xKind 'anchor' or 'guest' — dropping X reduces that count by 1.
/// @param value The on-chain round value to check against.
/// @param anchorsIncluded, guestsIncluded Counts for the treatment arm.
/// @returns { treatment, recompute, drop, recomputeEqualsTreatment, dropDiffers }.
export function abArms({ chainid, core, r, terms, xTerm, xKind, value, anchorsIncluded, guestsIncluded }) {
  if (!terms.includes(xTerm)) throw new Error('xTerm is not one of the included terms');
  const treatment = value;
  const recompute = roundValue(chainid, core, r, xor(terms), anchorsIncluded, guestsIncluded);
  const rest = terms.filter((t) => t !== xTerm);
  const drop = roundValue(
    chainid,
    core,
    r,
    xor(rest),
    anchorsIncluded - (xKind === 'anchor' ? 1 : 0),
    guestsIncluded - (xKind === 'guest' ? 1 : 0),
  );
  return {
    treatment,
    recompute,
    drop,
    recomputeEqualsTreatment: recompute.toLowerCase() === treatment.toLowerCase(),
    dropDiffers: drop.toLowerCase() !== treatment.toLowerCase(),
  };
}

/// @notice Verify the fault/control PAIR (Spec 2.17). The pair — not one
///      round — is the demo: X aborts in F (included via reconstruction)
///      and cooperates in C (included via reveal).
/// @param fault { arms, xSecret } — abArms() result for the fault round
///      plus X's reconstructed secret (from the AnchorReconstructed event).
/// @param control { arms, xSecret } — abArms() result for the control round
///      plus X's revealed secret (from the AnchorRevealed event).
/// @param labSecretReuse True only on LAB, where the pair deliberately
///      reuses the SAME secret in both rounds (demo-only, never on LIVE).
/// @returns { xIncludedInBoth, faultVia, controlVia, valuesDiffer,
///      secretEqualLabOnly, ok }.
export function abPair({ fault, control, labSecretReuse = false }) {
  const faultOk = fault.arms.recomputeEqualsTreatment && fault.arms.dropDiffers;
  const controlOk = control.arms.recomputeEqualsTreatment && control.arms.dropDiffers;
  const xIncludedInBoth = faultOk && controlOk;
  const valuesDiffer = fault.arms.treatment.toLowerCase() !== control.arms.treatment.toLowerCase();
  const secretEqualLabOnly = labSecretReuse ? fault.xSecret === control.xSecret : null;
  return {
    xIncludedInBoth,
    faultVia: 'reconstructed',
    controlVia: 'revealed',
    valuesDiffer,
    secretEqualLabOnly,
    ok: xIncludedInBoth && valuesDiffer && (labSecretReuse ? secretEqualLabOnly === true : true),
  };
}
