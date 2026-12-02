# OUTSIDE anchor / keeper seat — what counts, and the proposal (Builder 1 #6, 2026-11-29)

Condition recorded for an independent review (§1, §6):
the A/B pair is proven as a mechanism, but every actor in rounds 9/11 is
operator-run. The +1 needs an **outside anchor** (or an outside keeper seat
held through rounds) in a scored live round. This note defines OUTSIDE,
assesses what is feasible before the 2 Dec 23:59 UTC deadline, and proposes
one concrete attempt. Nothing here relabels a team account: a relabelled
team account is fraud against the jury, not a flip.

## 1. What counts as OUTSIDE (jury-grade)

All four must hold, and all four must be verifiable by a stranger from
chain data + the repo:

1. **Independent party** — a real person who is not the builder, not on
   the build team, not the user's second identity, and not a judge of
   this entry (a judge operating a seat would compromise their review).
2. **Own funding** — the seat's bond comes from the volunteer's own funds.
   Proven by the P19 funding-trace method (`ops/funding-trace.mjs`):
   the volunteer's first inbound funder must NOT be the deployer or any
   team account. Team-funded = TEAM, however the seat is labelled.
3. **Own keys** — the volunteer generates their own keys (ML-DSA-87 +
   secp + KEM for a keeper; secp + ML-DSA-87 for an anchor) and holds
   their own seed. The team never sees, holds, or types the seed. The
   volunteer signs their own commits from their own machine.
4. **Not team-operated** — the volunteer runs their own step (anchor CLI
   / keeper daemon, or the web `/add` flow) on their own machine. The
   team may document the steps and answer questions; it may not drive
   the account, hold the secrets dir, or "operate it for them".

If any one fails, the seat is TEAM (or TEAM-FUNDED) and `seats.json`
must say so. The classification is computed, not asserted (R17/R20).

## 2. What does NOT count

- The user's second identity / second wallet (same person, same team).
- A team member's "personal" account funded by the deployer.
- A reviewer operating a seat — it would end their
  independence as a reviewer.
- A volunteer whose bond the team fronts "and they pay back later".
- A fresh account the team creates and hands over.

## 3. Candidate paths (ranked)

### Path A — outside ANCHOR for one fresh pair (best; smallest ask)

A volunteer holds the anchor seat for one new A/B pair (fault + control
rounds, ~30 min wall time, ~12 txs). Cost to them: 0.2 QOR bond per
round, refunded in full on a clean reveal; 0.02 QOR penalty on the fault
round if their anchor aborts as scripted (the fault arm REQUIRES the
abort — the penalty is the proof, and it is theirs to pay, ~0.02 QOR).
They also pay their own gas (~0.4 QOR for the pair at current prices).
Setup: generate keys, register + KEM (anchor CLI), fund 1.5 QOR float.
Then the pair runs with THEIR anchor address in the seat and the
evidence (lab.json, evidence/rounds/<core8>-live-N.json (first deployment: previous-deployment/N.json)) records it.

### Path B — outside KEEPER seat held through rounds (stronger, bigger ask)

A volunteer claims one keeper seat (1 QOR bond locked in the registry,
refundable on leave) and acks/posts through several rounds. Setup is
heavier (ML-DSA-87 keygen + registration + KEM pin + keeper daemon or
CLI acks) and the commitment is days, not 30 minutes. Stronger evidence
(a seat held through rounds), but the ask is 5–10x Path A and the
volunteer must stay available. Only pursue if Path A finds someone who
wants the deeper role.

### Path C — outside GUEST (weakest; does not flip alone)

A volunteer plays guest in a round. Cheap (no bond) but the guest seat
is not the independence a reviewer asked for — the anchor is the committer
whose abort is staged. A guest adds colour, not the flip. Do not present
it as the flip.

## 4. Where a volunteer could come from (honest assessment)

- **No existing contact.** There is no outreach doc, no prior outside
  operator, and no 1:1 relationship with another builder in evidence.
  The user is a member of the QoreChain Telegram community (3,643
  members) but follows it read-only; no builder has been approached.
- **The pool exists.** The fest has 227 projects; file 27 found 26 with
  live QoreX connects, including builders who demonstrably operate live
  wallets: a participant wallet (another team, Agents #1 tie) and a participant wallet (Blind
  Trade, dApp #2 tie). A builder who already runs live rounds understands
  the ask in one paragraph. They are other teams — the ask must be
  framed as mutual (their project gets the same outside-anchor credit if
  they reciprocate) and must not ask for anything about their entry.
- **The channel exists.** A short post in the QoreChain community group
  + direct messages to 2–3 builders with live deployments. The user (or
  coordinator) must send it — a builder-to-builder ask from an agent
  account carries no weight, and the team must not impersonate the user.
- **Odds, honestly: LOW.** A cold ask, to a stranger, needing real work
  (keygen, registration, funding, 30 min of live operation) inside a
  ~3-day window, with no payment offered (payment would void the
  independence). If no volunteer answers within ~24 h of the post, the
  path is dead for this deadline. That is a finding, not a failure:
  Dock 1 stays 19, the score stays 82 (a tie), and the pair stands as a
  operator-run mechanism proof.

## 5. Timeline if a volunteer says yes (29 Nov → 2 Dec)

- 29 Nov: post the ask (draft below); DM 2–3 builders.
- 30 Nov: volunteer generates keys, registers, funds, runs the anchor
  CLI `--check` (or the keeper claim for Path B). Team verifies the
  funding trace (P19 method) BEFORE any round — if the trace shows team
  funding, stop.
- 1 Dec: fresh A/B pair with the outside anchor (rounds 12/13 or later);
  archive evidence/rounds/<core8>-live-N.json (first deployment: previous-deployment/N.json); update seats.json (class OUTSIDE,
  fundingGroup independent); reverify R19/R20 pass with the new pair.
- 2 Dec: Independent re-review of the outside pair. Buffer: none — any slip
  kills the flip for this deadline.

## 6. Draft ask (copy-paste; the USER sends it, not an agent)

> Hi — I'm Mohamed (devmo), building Astragal for the Quantum Pass
> track: a randomness beacon where an anchor commits a secret, keepers
> ack it, and if the anchor aborts the keepers reconstruct it on chain
> (live on Diana testnet, rounds 9 + 11, all txs public). Our A/B fault
> pair is fully operator-run, and reviewers rightly want one round with an
> OUTSIDE anchor — someone independent, own keys, own funding — to prove
> the abort isn't staged.
>
> Ask: hold the anchor seat for one ~30-min live pair. You generate your
> own keys (we never see your seed), fund ~1.5 QOR float + 0.2 QOR bond
> per round (refunded in full on a clean reveal; the fault round costs
> you a 0.02 QOR penalty by design — that's the proof), run our anchor
> CLI, and you're credited by name in the repo as the outside anchor.
> Happy to return the favour on your project if it helps. DM me if
> you're up for it — we'd need to run it by 1 Dec.

## 7. Verification checklist (before claiming the flip)

- [ ] Funding trace (P19 method) shows the volunteer's first funder is
      not the deployer / any team account.
- [ ] The volunteer's anchor address appears in `seats.json` as
      OUTSIDE with an independent fundingGroup; R20 passes.
- [ ] A fresh pair ran with that anchor in the seat (fault via
      reconstruct + control via reveal), archived in evidence/rounds/ (keyed by core address).
- [ ] R19 passes on the new pair; A reviewer independently recomputes it.
- [ ] The volunteer's keys were never in team hands (no secrets dir,
      no seed in any chat, log, or file).

## 8. Fallback (if no volunteer by 30 Nov EOD)

Stop chasing it. The honest record is: mechanism proven (rounds 9/11,
an independent recompute 10/10), independence absent. Do not manufacture an outsider, do not
relabel, do not run a "volunteer" the team operates. The outside anchor
remains the single highest-value next step for any follow-on round.
