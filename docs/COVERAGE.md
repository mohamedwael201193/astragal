# Astragal — coverage + mutation report (2026-11-29)

> Suite count 226 on 2026-12-02 (222 on 2026-11-30, plus four QCAI audit tests); the table below is from the 2026-11-29 run.

## How to run

```sh
cd contracts
FOUNDRY_PROFILE=coverage forge coverage --ir-minimum --report summary
FOUNDRY_PROFILE=realcrypto forge coverage --ir-minimum --report summary
```

Plain `FOUNDRY_PROFILE=coverage forge coverage` does **not** compile: with the
optimizer off the legacy codegen hits "stack too deep" in `Astragal.round()`'s
assembly return (`headStart` 1 slot too deep). `--ir-minimum` (via-IR with
minimum optimization) is the fix; `via_ir = true` in the profile alone does
not fix it (verified 2026-11-29).

## Results (2026-11-29, 107 default tests + 4 realcrypto tests, all green)

This section is the first coverage run, with 107 default tests. Later passes
added tests (see the branch push section below), and the suite is now 219
tests; the per-file table in this section is that earlier run's.

Default suite (`FOUNDRY_PROFILE=coverage forge coverage --ir-minimum`):

| File | % Lines | % Statements | % Branches | % Funcs |
|---|---|---|---|---|
| src/Astragal.sol | 94.52% (414/438) | 89.89% (569/633) | 66.41% (85/128) | 100.00% (55/55) |
| src/AstragalRaffle.sol | 100.00% (72/72) | 91.40% (85/93) | 55.56% (10/18) | 100.00% (13/13) |
| src/AstragalRouter.sol | 100.00% (66/66) | 95.06% (77/81) | 72.22% (13/18) | 100.00% (11/11) |
| src/AstragalSponsor.sol | 100.00% (21/21) | 92.86% (26/28) | 75.00% (6/8) | 100.00% (4/4) |
| src/KeeperRegistry.sol | 100.00% (136/136) | 96.15% (200/208) | 82.61% (38/46) | 100.00% (23/23) |
| src/PqBase.sol | 100.00% (15/15) | 80.00% (20/25) | 37.50% (3/8) | 100.00% (3/3) |
| src/consumers/AstragalConsumerBase.sol | 94.74% (18/19) | 92.86% (26/28) | 83.33% (5/6) | 100.00% (6/6) |
| src/consumers/AstragalDice.sol | 100.00% (20/20) | 95.65% (22/23) | 75.00% (3/4) | 100.00% (5/5) |
| src/consumers/ExampleCoinFlip.sol | 100.00% (21/21) | 100.00% (21/21) | 80.00% (4/5) | 100.00% (4/4) |
| src/libs/PqLib.sol | 84.48% (49/58) | 70.33% (64/91) | 6.67% (1/15) | 100.00% (5/5) |
| src/libs/Shamir.sol | 100.00% (47/47) | 100.00% (79/79) | 73.68% (14/19) | 100.00% (2/2) |
| src/probe/RandProbe.sol | 100.00% (4/4) | 100.00% (2/2) | N/A (0/0) | 100.00% (2/2) |
| **Total** | **92.19% (1003/1088)** | **86.54% (1299/1501)** | **65.38% (187/286)** | **96.63% (172/178)** |

Real-crypto suite (`FOUNDRY_PROFILE=realcrypto`, 4 tests): covers the one
line the default suite cannot — `Astragal.sol:544`, the `_requireSig` call
in `ack` when `msg.sender != keeper` (the default suite pranks as the
keeper, which skips signature verification; the realcrypto suite submits
acks from the test contract with real ML-DSA-87 signatures).

## Remaining uncovered lines, classified

### Tool artifacts — execute, but lcov does not attribute them under --ir-minimum

- `src/Astragal.sol:299-317` — `round()`'s inline-assembly return. Executed
  by `testRoundViewMatchesTiming` (reads all 13 words via staticcall +
  `mload`); the assembly block's lines are never attributed.
- `src/Astragal.sol:426` — `openRound()`'s `return r`. Every test uses the
  returned round id; the `return` itself is not attributed.
- `src/consumers/AstragalConsumerBase.sol:47` — `_requireValue()`'s
  `return value`. `testRequireValue` asserts the returned value.
- `src/libs/PqLib.sol:68, 89-92, 100, 113-115` — the `mload`/`mstore`
  assembly inside `verify()` and `keyStatus()`. Executed by the 13
  key-status vectors and the 16 fixture signatures (both suites); the
  functions return correct results for every vector, so the assembly runs.

### Defensive dead code — unreachable by construction, kept as a guard

- `src/Astragal.sol:768` — `settleAnchor`'s `else revert NotReady()`. Every
  anchor reaching the state chain is Certified / Fraud / Uncertified /
  Revealed / Reconstructed (finalize and `settleAnchor` itself both run
  `_closeAcksLazy` first), or the round is Failed (caught by the earlier
  branch). No reachable state falls through to the `else`.
- `src/Astragal.sol:888-889` — `_distributePenalty`'s `posted == 0` burn.
  The only caller is the Reconstructed settle branch, which requires
  `posted >= T` (3) shares. `posted == 0` cannot happen there.

### Branch coverage (65.38%)

The shortfall is the defensive branches above, the inline-assembly blocks
(branch counting inside assembly is meaningless), and mutually-exclusive
error paths (each `revert` site is hit, but the "other side" of a guard that
can only fail one way is not). Every reachable behavior branch is exercised;
100% branch coverage is not attainable without testing unreachable code.

## Mutation check (2026-11-29, manual, 5/5 killed)

Each mutant was applied to `src/`, the full default suite run, then reverted
(`git status` clean for `src/` afterwards, suite green again at 107/107):

| Mutant | Change | Result |
|---|---|---|
| M1 halve penalty | `Astragal.sol:762` `/ 10000` → `/ 20000` | KILLED |
| M2 cert needs 5 acks | `Astragal.sol:870` `>= A` → `> A` | KILLED |
| M3 invert interpolation | `Shamir.sol:98` `lhs == rhs` → `lhs != rhs` | KILLED |
| M4 slash the posters | `Astragal.sol:740` `~an.postedMask` → `an.postedMask` | KILLED |
| M5 double settler share | `KeeperRegistry.sol:344` `/ 10000` → `/ 5000` | KILLED |

## Gap-closing tests added 2026-11-29

- `contracts/test/Coverage.t.sol` (8 tests): `roundLength`/`precompiles`/
  `anchorAtIndex`/`guestCommitOf`/`sharePosted` views, constructor zero-window
  guard, `postShare` BadShare, reconstruct WrongWindow (both sides: Open-round
  too-early and Finalized-round too-early), Failed-round full refund,
  Uncertified refund inside a Finalized round (selective ack).
- `contracts/test/Helpers.t.sol` (5 tests): `PqBase` default precompiles via
  a non-overriding harness; `AstragalConsumerBase` `_pickRound` /
  `_requireValue` / `_requireNotFailed` via an exposing harness.
- `contracts/test/probe/RandProbe.t.sol` (2 tests): pins the P1 artifact in
  CI — `snap()` ×3, `peek()` layout (prevrandao, chainid, basefee), and the
  `Snap` event topic. The live proof stays the mined snaps (P1 PASS).

## Branch push (2026-11-29, Builder 1 #5) — 65.38% → 95.42% src branches

`contracts/test/CoverageBranches.t.sol` (30 tests) closes 29 of the 42
branches the 189-test run left uncovered. Full suite is now **219/219**.
`FOUNDRY_PROFILE=coverage forge coverage --ir-minimum --report summary`
(2026-11-29, 219 tests; 2026-11-30, 222 tests):

| File | % Lines | % Statements | % Branches | % Funcs |
|---|---|---|---|---|
| src/Astragal.sol | 99.39% (328/330) | 99.02% (503/508) | 97.09% (100/103) | 100.00% (34/34) |
| src/AstragalRaffle.sol | 100.00% (72/72) | 98.92% (92/93) | 94.44% (17/18) | 100.00% (13/13) |
| src/AstragalRouter.sol | 100.00% (67/67) | 98.81% (83/84) | 94.44% (17/18) | 100.00% (11/11) |
| src/AstragalSettlement.sol | 98.90% (90/91) | 99.06% (105/106) | 95.83% (23/24) | 100.00% (8/8) |
| src/AstragalSponsor.sol | 100.00% (21/21) | 100.00% (28/28) | 100.00% (8/8) | 100.00% (4/4) |
| src/AstragalViews.sol | 88.28% (113/128) | 91.12% (154/169) | 100.00% (9/9) | 100.00% (30/30) |
| src/KeeperRegistry.sol | 100.00% (136/136) | 99.04% (206/208) | 95.65% (44/46) | 100.00% (23/23) |
| src/PqBase.sol | 100.00% (15/15) | 100.00% (25/25) | 100.00% (8/8) | 100.00% (3/3) |
| src/consumers/AstragalConsumerBase.sol | 95.45% (21/22) | 96.88% (31/32) | 100.00% (7/7) | 100.00% (7/7) |
| src/consumers/AstragalDice.sol | 100.00% (20/20) | 100.00% (23/23) | 100.00% (4/4) | 100.00% (5/5) |
| src/consumers/ExampleCoinFlip.sol | 100.00% (21/21) | 100.00% (21/21) | 100.00% (5/5) | 100.00% (4/4) |
| src/libs/PqLib.sol | 84.48% (49/58) | 85.71% (78/91) | 100.00% (15/15) | 100.00% (5/5) |
| src/libs/Shamir.sol | 100.00% (47/47) | 100.00% (79/79) | 73.68% (14/19) | 100.00% (2/2) |
| src/probe/RandProbe.sol | 100.00% (4/4) | 100.00% (2/2) | N/A (0/0) | 100.00% (2/2) |
| src/probe/SizeProbe.sol | 100.00% (4/4) | 100.00% (3/3) | N/A (0/0) | 100.00% (2/2) |
| **Total (incl. test files)** | **93.57% (1194/1276)** | **92.87% (1590/1712)** | **93.65% (280/299)** | **97.31% (217/223)** |
| **src/ only** | **97.3% (1008/1036)** | **95.5% (1406/1472)** | **95.42% (271/284)** | **100.00% (178/178)** |

(The old "Branch coverage (65.38%)" paragraph above claimed every reachable
branch was exercised — that was wrong: 29 further branches were reachable
and are now covered by `CoverageBranches.t.sol`. What closed: all four
`_requireSig` error branches, all constructor guards, raffle/router
WrongState + Expired paths, zero-excess fulfil, reentrant-withdraw guards
(core/registry/raffle) and reentrant-fulfil guard (router), drip/`!ok`
TransferFailed paths, the penalty-split posted-seat-no-refundTo loops,
the two-slash bond-zero `withdrawBond` path, Shamir require guards, and
the coinflip tails settle.)

### The 13 remaining src branches — all classified, none reachable-and-untested

**Tool artifacts — proven executed, lcov counts 0 under --ir-minimum.**
Isolated coverage run (only the 5 guard/require tests): in the SAME trace
where `Raffle.withdraw`'s `!ok` branch counts taken=1, the `nonReentrant`
guard branch in the same function counts taken=0; the Shamir `require`
tests pass yet both sides of both `require`s stay 0.

- `Astragal.sol:149`, `AstragalRaffle.sol:53`, `AstragalRouter.sol:70`,
  `KeeperRegistry.sol:90` — the `if (_locked) revert Reentrant()` in the
  `nonReentrant` modifier. Executed by the passing reentrancy tests
  (`testCoreWithdrawReentrancyGuard`, `testRegistryWithdrawReentrancyGuard`,
  `testRaffleWithdrawReentrancyGuard`, `testRouterFulfilReentrancyGuard` —
  each asserts the outer call reverts `TransferFailed` because the inner
  call hit the guard). The modifier's branch is not attributed under
  --ir-minimum.
- `Shamir.sol:24, 25` — `require(t >= 1)` / `require(x >= 1)`. Executed by
  the passing `testShamirEvalAtZeroThreshold` / `testShamirEvalAtZeroX`
  (both revert with the exact strings); neither side is attributed.
- `AstragalSettlement.sol:148` — the fall-through side of the
  `Reconstructed` else-if in `_decide`. The `Reconstructed` settle itself
  is covered (`testLateReconstructAfterFinalize` settles one); the
  fall-through to the `else` is the same attribution family as above.

**Defensive dead code — unreachable by construction, kept as a guard.**

- `Astragal.sol:721` — `_closeAcks`'s `continue` for a non-Committed
  anchor. `_closeAcks` runs at most once per round (`acksClosed` guard +
  lazy close), and before it runs no anchor can leave `Committed`:
  reveal/reconstruct/fraud all require the lazy close first, and settle's
  `Excluded` is post-settle. Every anchor in the single iteration is
  `Committed`.
- `Astragal.sol:737` (`_burn` `!ok`) and `KeeperRegistry.sol:349`
  (`slash` burn `!ok`) — `DEAD` is an EOA; a value call to it always
  succeeds. The burn itself is covered; only the failure side is dead.
- `AstragalSettlement.sol:155` — `_decide`'s `else revert NotReady()`.
  **Correction (J1-12, Builder 1 #6, 2026-11-29, own lcov parse): this is
  an uncovered *line* on the same un-taken path as the :148 branch above,
  NOT a separate branch — the doc previously counted it as a 5th guard
  branch. Every state is caught earlier: `Certified` / `Fraud` /
  Failed-round / `Uncertified` / `Revealed` / `Reconstructed`; `None` is
  rejected at the top (`UnknownRound`) and a settled anchor at
  `AlreadySettled`. No state reaches the `else`.
- `Shamir.sol:90` — `coefMod = m == 0 ? 0 : P - m`. A Lagrange coefficient
  is a ratio of small integers (distinct evaluation points); `|coef| % P`
  is 0 only if the coefficient is a multiple of P, impossible for these
  magnitudes. Both sides show taken `-` (not instrumented at all).

**Uncovered lines (same tool-artifact family as above):** `Astragal.sol`
235 (`viewSlot` assembly `sload`), 265 (`openRound` `return r`);
`AstragalViews.sol` 212–226 (the `round()` assembly return); `PqLib.sol`
68, 89–92, 100, 113–115 (assembly `mload`/`mstore`); `ConsumerBase.sol:48`
(`_requireValue` `return value`). All execute; lcov does not attribute
assembly/return lines under --ir-minimum.

Gate 3.G is therefore NOT closed by a literal 100% branch reading: the
remaining 13 branches are **9 attribution artifacts + 4 unreachable
guards** (corrected 2026-11-29, Builder 1 #6, J1-12 — own `forge coverage
--ir-minimum --report lcov` parse, verified against an independent review parse:
4 `nonReentrant` modifier branches + 4 Shamir-`require` sides
(`Shamir.sol:24, 25`, two sides each) + 1 Settlement `:148` fall-through
= 9 artifacts; `Astragal.sol:721` `_closeAcks` continue +
`Astragal.sol:737` burn `!ok` + `KeeperRegistry.sol:349` slash-burn `!ok`
+ `Shamir.sol:90` `m == 0` = 4 guards; 9 + 4 = 13. The previous text said
"8 artifacts + 5 guards": it double-counted Settlement — `:155` is an
uncovered *line* on the `:148` path, not a branch — and undercounted the
Shamir require sides. Net total is still 13 and the "no reachable branch
untested" conclusion is unchanged).
No reachable behavior branch is untested; the only way to move the number
further is to test unreachable code or change the coverage profile (plain
`forge coverage` does not compile — `Astragal.round()` assembly, see "How
to run" above).
