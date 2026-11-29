# Astragal — coverage + mutation report (2026-11-29)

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
