// Seat independence classification (Spec 2.16). Pure functions over trace
// RESULTS — no network here. The funding trace itself (REST tx search,
// probe P19) lives in the backend; this module is the shared table every
// surface (backend /api/seats, frontend, reverify) must agree on. It mirrors
// backend/src/seats.mjs classify()/computeStatus() exactly; if the two ever
// disagree, this file is canonical and the backend is wrong.
//
// Classes (in order — the order is the rule):
//   TEAM        — address is in accounts.json (the team file).
//   UNTRACED    — the trace failed, or no inbound history is readable.
//                 NEVER counted as OUTSIDE (J1-03).
//   SPONSORED   — first inbound transfer came from the AstragalSponsor
//                 contract (guests only; sybil-cheap; counted separately).
//   TEAM-FUNDED — first inbound came from a TEAM address, or from an address
//                 whose own first inbound came from a TEAM address (depth 2).
//   OUTSIDE     — none of the above and the trace succeeded.

export const CLASSES = ['TEAM', 'TEAM-FUNDED', 'SPONSORED', 'OUTSIDE', 'UNTRACED'];
export const STATUSES = ['INDEPENDENT', 'PARTIAL', 'TEAM-HEAVY'];

const lower = (a) => (typeof a === 'string' ? a.toLowerCase() : a);
const toSet = (addrs) => new Set((addrs ?? []).map(lower));

/// @notice Classify one address from its trace result.
/// @param address The address to classify.
/// @param team TEAM addresses (accounts.json), any case.
/// @param sponsor The AstragalSponsor contract address, or null.
/// @param firstFunder Lowercase first inbound funder, or null when no
///      inbound history is readable.
/// @param firstFunderOfFunder Lowercase first funder of `firstFunder`
///      (depth-2 trace), or null when unknown/failed.
/// @param traceOk False when the trace itself failed.
/// @returns One of the five classes.
export function classifyAddress({ address, team, sponsor, firstFunder, firstFunderOfFunder, traceOk }) {
  const teamSet = toSet(team);
  const who = lower(address);
  if (teamSet.has(who)) return 'TEAM';
  if (!traceOk) return 'UNTRACED';
  if (firstFunder === null || firstFunder === undefined) return 'UNTRACED';
  const funder = lower(firstFunder);
  if (sponsor && funder === lower(sponsor)) return 'SPONSORED';
  if (teamSet.has(funder)) return 'TEAM-FUNDED';
  if (firstFunderOfFunder && teamSet.has(lower(firstFunderOfFunder))) return 'TEAM-FUNDED';
  return 'OUTSIDE';
}

/// @notice Independence status from seat classes (Spec 2.16).
///      INDEPENDENT iff (TEAM + TEAM-FUNDED) <= 2 and OUTSIDE >= 3;
///      PARTIAL iff OUTSIDE >= 1; else TEAM-HEAVY.
/// @param seats Array of { class } (or plain class strings).
export function independenceStatus(seats) {
  const classes = seats.map((s) => (typeof s === 'string' ? s : s.class));
  const teamSeats = classes.filter((c) => c === 'TEAM' || c === 'TEAM-FUNDED').length;
  const outsideSeats = classes.filter((c) => c === 'OUTSIDE').length;
  if (teamSeats <= 2 && outsideSeats >= 3) return 'INDEPENDENT';
  if (outsideSeats >= 1) return 'PARTIAL';
  return 'TEAM-HEAVY';
}

/// @notice Seat counts for /judges and the README (Spec 2.16 counting rules).
/// @param seats Array of { class, firstFunder } (firstFunder lowercase or null).
/// @param faucets Addresses in faucets.json (shown as "faucet", excluded
///      from independent funding groups).
/// @returns { teamSeats, outsideSeats, sponsoredSeats, untracedSeats,
///      occupiedSeats, independentFundingGroups }.
export function countSeats(seats, { faucets = [] } = {}) {
  const faucetSet = toSet(faucets);
  const occupied = seats.filter((s) => s.class && s.class !== 'EMPTY');
  const outside = occupied.filter((s) => s.class === 'OUTSIDE');
  const groups = new Set();
  for (const s of outside) {
    const f = lower(s.firstFunder);
    if (f && !faucetSet.has(f)) groups.add(f);
  }
  return {
    teamSeats: occupied.filter((s) => s.class === 'TEAM' || s.class === 'TEAM-FUNDED').length,
    outsideSeats: outside.length,
    sponsoredSeats: occupied.filter((s) => s.class === 'SPONSORED').length,
    untracedSeats: occupied.filter((s) => s.class === 'UNTRACED').length,
    occupiedSeats: occupied.length,
    independentFundingGroups: groups.size,
  };
}

/// @notice Distinct OUTSIDE anchors with at least one anchor in state
///      Revealed or Reconstructed in a Finalized round (committing alone
///      does not count). `anchors` is [{ address, class, includedVia }].
export function countOutsideAnchors(anchors) {
  const out = new Set();
  for (const a of anchors) {
    if (a.class === 'OUTSIDE' && (a.includedVia === 'Revealed' || a.includedVia === 'Reconstructed')) {
      out.add(lower(a.address));
    }
  }
  return out.size;
}

/// @notice Distinct OUTSIDE guests with a revealed contribution in a
///      Finalized round. `guests` is [{ address, class, revealed }].
export function countOutsideGuests(guests) {
  const out = new Set();
  for (const g of guests) {
    if (g.class === 'OUTSIDE' && g.revealed) out.add(lower(g.address));
  }
  return out.size;
}

/// @notice Raffle wins paid to OUTSIDE winners. `wins` is [{ class }].
export function countOutsideRaffleWins(wins) {
  return wins.filter((w) => w.class === 'OUTSIDE').length;
}
