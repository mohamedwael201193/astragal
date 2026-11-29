# Judge 1 interim findings — fixes built into construction

Source: `~/workspace/astragal-judge1/JUDGE1_INTERIM_2026-11-29.md`
(2026-11-29). These decisions are binding on the build; each is
implemented in code/spec, not just noted.

## J1-01 MAJOR — evmnet vs BLS12-381-beacon inconsistency (FIXED: evmnet everywhere)

§2.10 says drand **evmnet**; §5.2 `/verify` step 7 said **the BLS12-381 beacon**.
Decision: **evmnet only, in every reference** — spec, proto (`drand.ts`),
contracts (`AstragalDrandMix`, only if P18 passes), frontend `/verify`
panel, README, video. The BLS12-381 beacon is never used: the `0x...0f`
precompile is unproven on Diana and evmnet (BN254) is the beacon whose
on-chain verification is already proven on Diana (OutsideA tx).
`SPEC.md` §2.10/§5.2 text uses evmnet; any "quicknet" string in the repo
is a bug (claim-lint).

## J1-02 MAJOR — launch is 4 TEAM seats, TEAM-HEAVY (honest labelling)

LIVE launches with 4 TEAM seats and seat 5 free: status **TEAM-HEAVY**.
The computed status is shown identically on `/`, `/judges`, the README
badge, and the video — never a better status. `reverify` R17 FAILS on any
mismatch between the computed status (2.16) and any claimed status in
README / `frontend/src/data/seats.json` / `docs/OUTREACH.md` / posts.
`ops/seat-guard.mjs` exits 1 if TEAM + TEAM-FUNDED seat holders > 4.
Implementation: `packages/proto/src/independence.ts` (`classify`,
`computeStatus`), `ops/seat-guard.mjs`, `ops/reverify.mjs` R17/R20.

## J1-03 MAJOR — independence machinery depends on unproven P19 (fallback built in)

If the funding trace (P19) fails, the address classifies **UNTRACED** —
never OUTSIDE. UNTRACED is displayed as unverified and is **not counted**
as an OUTSIDE seat, anchor, guest, or raffle winner anywhere (counts,
README badge, `/judges`, posts). `classify()` in
`packages/proto/src/independence.ts` returns UNTRACED on any trace
failure (API limit, pruned history, ambiguous first inbound). The seat
table shows the trace status per seat. If P19 itself fails, the whole
independence claim degrades honestly to "UNTRACED — unverified" rather
than to a false OUTSIDE.

## J1-04 MINOR — house guest enters its own raffle (disclose)

The house guest enters at most one entry per raffle. If no OUTSIDE
winner exists in recorded history, every raffle surface (Roll strip,
`/judges` row 5, README live status, video) says **"TEAM entrants only
so far"** in plain words. Never imply an outside winner. Raffle counts
are split TEAM / OUTSIDE / SPONSORED / UNTRACED.

## J1-05 MINOR — Mode C conditional on unrun P18 (absent, not half-shipped)

`AstragalDrandMix` (Mode C, on-chain drand mixing) is built **only if
P18 passes** (real evmnet signature verified on Diana + tampered one
rejected + gas recorded + contract fits the size limit). If P18 fails:
no `AstragalDrandMix.sol`, no vendor copy, no router/ABI reference, no
`/verify` on-chain panel — Mode B (off-chain, CLASSICAL) only, and the
README states "on-chain mixing not shipped". The P18 verdict is recorded
in `docs/PROBES.md` before any Mode C code is written.

## J1-06 MINOR — all 25 probes unrun

`docs/PROBES.md` records PASS/FAIL/INFO + evidence (tx hashes with
explorer links, or values) + the chosen fallback for **every** probe
P1–P25. No probe is left blank. Gate 0.G requires this before Phase 1
closes.

## DOCK 1 FLIP CONDITION — A/B demo control must be genuinely independent

The critic's rejection rests on §2.17's control being tautological: the
control arm was rebuilt from the preimage of X's commitment — which IS
X's secret. A correctness proof relabelled as a counterfactual.

### What is built instead (two layers)

**Layer 1 — independent control round (LIVE).** The fault demo is a
PAIR of LIVE rounds run back-to-back with the same keeper committee and
anchor set:

- **Fault round F:** anchor X commits, is certified, never reveals.
  Keepers reconstruct, `finalize`, `settleAnchor(X)` pays the penalty.
- **Control round C:** the same anchor X commits a FRESH secret,
  is certified, and REVEALS normally. A genuinely independent on-chain
  execution in which X cooperates.

The demo page shows both rounds side by side (round ids, tx hashes,
inclusion of X's term in both, final values) with this exact claim:
"Round F finalized with X included via reconstruction; round C finalized
with X included via reveal. The observable outcome — X's term included,
round finalized — is the same in both arms. The values differ because
each round draws fresh secrets." No byte-equality claim is made between
different rounds. A juror recomputes BOTH rounds' values from public
logs in the browser (`/verify` / `/lab` Recompute) — the recompute is
independent of the contract's stored value.

Ideally the control round's cooperating anchor is an OUTSIDE anchor
(when one exists); otherwise the same TEAM anchor X, honestly labelled.
The control round is a real round, not a simulation.

**Layer 2 — secret-level cross-execution check (LAB only).** On LAB,
the fault/control pair deliberately reuses the SAME secret `(s, seed)`
in both rounds (labelled "demo-only secret reuse — never on LIVE").
Then a juror checks byte-for-byte from chain data:
`reconstructed secret (round F) == revealed secret (round C)`.
Two independent executions, one secret, equality verified from logs —
not derived from one commitment. LAB-only because reuse makes the
control round's value predictable once round F publishes `s`; LAB
carries no consumers and no prizes.

**What §2.17's old control becomes.** The three-arm recompute
(treatment / cooperating-counterfactual / drop) is kept ONLY as the
**recompute check**, honestly labelled: "verifies reconstruction
returns the committed secret" (correctness). It is NOT presented as the
counterfactual. The counterfactual is the control round (Layer 1) and,
on LAB, the secret-equality check (Layer 2).

### Implementation hooks (mine)

- `packages/proto/src/recompute.ts`: `abArms(round)` keeps the
  three-arm recompute check; new `abPair(faultRound, controlRound)`
  verifies both rounds from logs and reports: X included in both,
  inclusion path (reconstruct vs reveal), values, and (LAB only)
  secret equality.
- `contracts/lab/attacks.mjs`: A19 runs the fault/control PAIR
  (fault round + control round), records both round ids and all tx
  hashes in `lab.json` (`faultRound`, `controlRound` fields).
- `keeper/driver.mjs --lab --fault-demo`: runs the pair end to end.
- `/lab` A/B panel (frontend): shows the PAIR, not a single round.
  Recompute button recomputes both rounds from logs.
- `ops/reverify.mjs` R19: for every recorded LAB fault round, the
  three-arm recompute holds AND a control round is recorded with X
  included via reveal.

### What each arm proves / does not prove (stated on `/lab`)

- Treatment (F): proves an aborting anchor's term is still included
  via reconstruction, on chain, with the penalty paid.
- Control (C): proves the same anchor, cooperating, is included via
  reveal — the baseline outcome the fault round matches.
- Drop arm: shows what a scheme without reconstruction would produce
  (X excluded) — an ILLUSTRATION computed from public data, labelled.
- Neither arm proves bias is impossible. Bias is priced, not
  eliminated (one anchor bond per biased bit).
