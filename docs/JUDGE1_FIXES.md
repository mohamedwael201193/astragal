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

**STATUS 2026-11-29: LANDED LIVE — pairOk true.** Fault round 9 +
control round 11, run on the LIVE Diana deployment 2026-11-29
07:16–07:28 UTC by `contracts/lab/attacks.mjs` A19. All 28 txs status 1.
Evidence: `frontend/src/data/lab.json` (reverify R13 PASS, 28 lab rows).
Fault round 9 value `0x0e6bc2dc…` via reconstruction, recompute == treatment,
drop differs; control round 11 value `0x9e3eda53…` via reveal, recompute ==
treatment, drop differs. `pair.ok=true`, X included in both, values differ
(fresh secrets per round — the control is NOT rebuilt from X's commitment).
Key txs: fault reconstruct `0x41309afe…`, finalize `0xbf6ebcea…`,
settleAnchor `0x510fcef0…`; control revealAnchor `0xc8974f28…`, finalize
`0xc7318bba…`. Full tx list in lab.json. Five failed attempts preceded it
(rounds 6/7/8); each failure found and fixed a real runner bug — see the
live-found bug list below. The driver opened an empty round 10 mid-pair
(by design: a round past its commit window counts as "not open"); it
failed empty and did not touch the pair. **Note:** the control anchor is
the TEAM house anchor, honestly labelled (no OUTSIDE anchor exists yet);
the flip condition's "ideally outside" is the remaining gap.

### Live-found runner bugs (all fixed in the pair's own commits)

1. **Views reads:** digest/timing/anchorOf/sharePosted/randomness were
   read from the CORE — they live on AstragalViews since the frozen ABI
   split. (commit 82d1b3c)
2. **Stale gas table:** revealGuest 66k (reverted OOG live, round 6),
   revealAnchor 150k, openRound 200k — aligned to backend GAS_* (300k /
   300k / 363k). (82d1b3c)
3. **Window check:** read snake_case `remaining_txs` but the SDK returns
   camelCase `remainingTxs` — a healthy window read as 0 remaining.
   (82d1b3c)
4. **Epoch room:** no wait for epoch end; openRound reverted EpochEnding
   twice (rounds 6→7). Now waits for epochEnd+1 when head+520 >
   epochEnd. (82d1b3c)
5. **RPC retry:** `headBlock()`/`gasPrice13()` called the RPC bare — one
   viem `eth_blockNumber` timeout killed round 7 at the closeAcks wait.
   Both now go through `spaced()`; the retry pattern now matches viem's
   actual timeout phrasing ("took too long" / "timed out" — the old
   `/timeout/` never matched). (commit 163b39c)
6. **anchorOf state read (killed round 8):** `anchorOf` returns 8
   separate values, so viem hands back an array — the runner read
   `.state` (undefined) and expected 3. Certified is 2 (AnchorState
   enum: None 0, Committed 1, Certified 2, Uncertified 3). Round 8's
   closeAcks HAD certified the anchor (ackedMask 15, state 2). Now
   reads output [7] and expects 2. (163b39c)
7. **Pull settlement (found after the pair):** `settleApply` only
   credits `_claimable`; it does not transfer. The pair's refunds
   (0.18 + 0.20 QOR) sat unclaimed until a manual `withdraw()` pulled
   them (tx `0x1b7eb33b…`, plus round 6's 0.20 refund = 0.58 total).
   The runner now calls `withdraw()` right after each `settleAnchor`.
   (this commit; live-proven by the manual withdraw, not yet run
   end-to-end in the runner)
8. **PAUSE does not pause the Actions driver:** `ops/PAUSE` is an
   untracked local file; the drive workflow does `actions/checkout`
   fresh every run, so the runner never sees it. The 07:15Z driver run
   opened round 10 mid-pair despite PAUSE existing since 06:48Z.
   A durable pause needs a COMMITTED flag or cancelling the workflow
   run — open item, not fixed here.

### Bond accounting from the pair and the five failed attempts

- Pair gas (28 txs): 0.7566 QOR (anchor 0.4097, guest 0.1233, each
  keeper 0.0559). Net bond cost 0.02 QOR (10% recon penalty, fault
  round 9); control bond returned in full.
- Failed rounds 6/7/8 bonds (0.6 QOR): round 6 refunded in full
  (Uncertified — acks never completed); rounds 7/8 FORFEITED (0.4 QOR,
  gone by design — certified anchor never revealed; `_decide`
  Certified branch with postedMask < T sets finalState Excluded and
  forfeits the whole bond).
- Anchor balance after the pair + withdraw: 1.2946 QOR.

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
