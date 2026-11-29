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

## Builder 1 #6 (2026-11-29) — re-review #2 fixes (J1-11, J1-12, J1-14, J1-15, P15, PAUSE, GAS_FINALIZE)

### J1-11 — claim-lint ships broken (FIXED)
`scripts/claim-lint.sh` excluded itself from its own scans (its header IS
the ban record — it quotes the banned phrases and TODO as rule text) and
the `users` warning now allows "keyboard users" (people, not addresses).
`bash scripts/claim-lint.sh` → PASS; `--strict` → PASS. Usable as a CI gate.

### J1-12 — COVERAGE.md branch arithmetic (FIXED)
Own `forge coverage --ir-minimum --report lcov` parse reproduces Judge 1
exactly: 13 uncovered src branches = **9 attribution artifacts** (4
`nonReentrant` modifier branches + 4 Shamir-`require` sides, `:24`/`:25`
two sides each + 1 Settlement `:148` fall-through) + **4 unreachable
guards** (`Astragal.sol:721` continue, `:737` burn `!ok`,
`KeeperRegistry.sol:349` slash-burn `!ok`, `Shamir.sol:90` `m == 0`).
Settlement `:155` is an uncovered *line* on the `:148` path, not a branch
— the doc had double-counted it. Net total still 13; "no reachable branch
untested" unchanged. Suite 219/219; src 97.3% lines (1008/1036), 95.42%
branches (271/284).

### J1-14 — pair not archived (FIXED)
- `evidence/rounds/9.json` + `11.json`: full tx data (all 28 lab rows +
  the shared `withdraw()` tx `0x1b7eb33b…`, block 10957110), values, arms,
  xSecrets (public on chain), pair verdict, Judge 1 recompute note.
- `evidence/rounds/7.json` + `8.json`: same shape for the late-finalized
  rounds (see J1-15), plus `7-recompute.json` / `8-recompute.json` PASS
  (`ops/recompute-round2.mjs --round N`, generalized from round 2).
- `frontend/src/data/rounds.json`: rounds 1–11, live-verified; every one
  of its 42 txs re-checked mined status 1 with matching block.
- `frontend/src/data/results.json` rounds: 2, 7, 8, 9, 11 (was: 2 only).
- `ops/reverify.mjs` R19 now checks the LIVE pair: pair.ok, valuesDiffer,
  both arms recompute==treatment!=drop, AND both recorded values equal
  `Views.randomness()` read live via eth_call. Run 2026-11-29 with API_URL:
  **17 passed, 0 failed, 4 skipped** (was 16/0/5); R19 PASS, R5 counts 5.

### J1-15 — rounds 7/8 Open, round 10 abandoned (FIXED, on chain)
Rounds 7/8 CAN be finalized: the late path needs only block ≥ reconEnd
and ≥ 1 participant — both had a revealed guest (1 included term). They
sat Open because the driver's `sweepDue` only covers last−2..last rounds.
- First attempt via backend `/api/finalize` REVERTED out of gas — twice
  (`0x79255dab…`, `0x3774ff37…`, gasUsed == limit 49,500, 0.00724 QOR
  burned each). Root cause: backend `GAS_FINALIZE` default 49,500 is
  below the Finalized-path cost (`eth_estimateGas` 55,129; the Failed
  path is only 29,693, which is why the driver never hit it). Same class
  as the GAS_REVEAL 66k incident. Fixed: default 150,000 in
  `backend/src/config.mjs` (runner's proven limit is 300,000; the chain's
  50%-of-limit floor makes 150k charge 75k worst case). The relayer's
  `simulate()` cannot catch this — simulation estimates gas, the sent tx
  uses the explicit limit.
- Finalized by hand with the anchor wallet
  (`ops/finalize-stale-rounds.mjs`, new tool, gas 120,000, charged
  60,000 = the floor): round 7 tx `0x5e6b8ac0…`, block 10957992, value
  `0xaef6ea7e…`; round 8 tx `0x71907a9f…`, block 10957994, value
  `0x2fbec274…`. Both confirmed Finalized via the live backend
  (`/api/round/7`, `/api/round/8`) and by independent recompute PASS.
  The anchor bonds (0.2 QOR each) were already settled/forfeited
  (BondSettled finalState 7) and are NOT recoverable — by design.
- Round 10 stays Failed (zero commits; opened mid-pair — see PAUSE
  below). Its disposition is recorded in `rounds.json`, not faked.
- No Open round remains on chain (lastRound 11; reverify R15 PASS).

### P15 — 202 + polling fallback (IMPLEMENTED, live check owed)
- New `backend/src/jobs.mjs`: in-memory job store (`createJob`,
  `getJob`, `runRelayJob`); `POST /api/commit/anchor` returns **202**
  in ~45 ms with `{jobId, poll: /api/jobs/:id}` and the receipt wait runs
  in the background; `GET /api/jobs/:id` reports pending / mined /
  failed (404 on unknown id, incl. jobs lost to a restart — documented,
  jobs are in-memory only; re-submit is fail-closed, the contract rejects
  a duplicate commit in simulation). `?sync=1` keeps the old blocking
  200. `keeper/anchor.mjs` polls the job (2 s interval, 120 s timeout)
  and throws on failed/timeout — a 202 is acceptance, never a mined
  commit. Backend suite 23/23 (4 new job tests).
- Proven locally (dummy throwaway relayer key, real Diana RPC):
  well-formed commit → 202 in 45 ms → polls pending → **failed** with
  `RelayerWindowUnavailable` (dummy key has no window; nothing sent, 0
  QOR). The failure path is the point: the job records the relay's own
  error code. Live 202 check on the deployed backend is owed after the
  Render auto-deploy lands (this push).

### PAUSE — durable committed flag (FIXED, dry-run proven)
- `keeper/driver.mjs`: PAUSE check moved to startup, BEFORE the sweep
  (the old check was inside the tick loop, after the sweep — and the file
  was untracked, so a fresh checkout never saw it).
- `.github/workflows/drive.yml`: first step checks for committed
  `ops/PAUSE` and skips the whole run (no npm ci, no driver, no
  artifact) when present.
- `ops/PAUSE.md`: how to pause (commit an empty `ops/PAUSE`; remove to
  resume) and what it does NOT do (no finalizing already-open rounds,
  no blocking direct relayer calls, no cancelling a running workflow).
- Dry-run proof 2026-11-29: with `ops/PAUSE` present the driver exits 0
  with `driver-paused` 1 ms after start and no sweep; without it the same
  command runs the startup sweep (head 10958355, lastRound 11). The flag
  file itself is NOT committed — the driver is live. `drive.yml` parses
  as valid YAML.

### GAS_FINALIZE — see J1-15 above (backend default 49,500 → 150,000)

### Withdraw end-to-end — PROVEN LIVE (second pair, rounds 12/13)
The A19 runner ran a full second pair on LIVE 2026-11-29 (08:07–08:19 UTC)
and its `withdraw()` after each `settleAnchor` executed both times:
fault withdraw tx `0xc4d006c3…` (round 12, block 10958638) and control
withdraw tx `0x6db57b75…` (round 13, block 10958874), both status 1.
BondSettled refunds were 0.18 QOR (round 12, finalState 5 Reconstructed)
+ 0.20 QOR (round 13, finalState 4 Revealed). Balance reconciliation is
exact: anchor `0xE173…1c4d` 1.27704323625 QOR (block 10958400) →
0.81984685 now, delta −0.45719638625 = pair gas 0.43719638625 + net bond
0.02. (An apparent 0.0366 gap in the first reconciliation was the
reconstruct tx itself — sent from the anchor wallet at 500,000 gas, 250,000
charged — which the first tally had missed; the nonce sequence 27–40
plus the missing nonce 30 identified it.) Pair-2 gas 0.7841 QOR total
(anchor 0.4372, guest 0.1234, keepers ~0.0559 each). Pair verdict ok,
both arms recompute==treatment!=drop; `evidence/rounds/12.json` +
`13.json` archived; `rounds.json` now covers rounds 1–13 (60 txs,
re-verified 0 problems) and reverify R19 passes on the new pair
(17/0/4 with API_URL). This closes the old item 7 above ("not yet run
end-to-end in the runner").
