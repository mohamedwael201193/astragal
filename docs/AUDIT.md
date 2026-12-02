# Audit status

Astragal has been run through QoreChain's AI contract auditor (QCAI) twice, once per flattened source file. There is no human third-party audit. This file records both reports, our verdict on every finding checked against the code and the tests, and what it cost.

The scores and finding texts are the auditor's; we did not change a contract to move them. The reports are machine-generated and several findings are false positives; each verdict below says why.

## The two runs

Both ran on 2 Dec 2026 at https://dashboard.qorechain.io with the "Ethereum (EVM/Solidity)" setting from `docs/QCAI_STAGE1_RUNBOOK.md`, on the flattened files in `contracts/flat/`. The flats reproduce the Foundry build (`contracts/script/flatten.mjs --check`) and the deployed runtime code of the Phase 6 deployment set (`--on-chain`, 11 of 11). The sponsor the API drips through is a separate deployment, `0xf4b2eced684e63b8653b80af4f8e6c57ff57b667`; its 1,194-byte runtime equals the compiled `AstragalSponsor` source once the three immutable slots are masked (checked 2 Dec 2026), so the sponsor finding below applies to it.

| # | File | Report | Score | Findings | Run (UTC) |
|---|---|---|---|---|---|
| 1 | `Astragal.flat.sol` | https://dashboard.qorechain.io/audits/QCAIA-1796178514400-7566592B | 72/100, MEDIUM | C0 H1 M3 L1 I1 | 2026-12-02 02:28 |
| 2 | `AstragalConsumers.flat.sol` | https://dashboard.qorechain.io/audits/QCAIA-1796178572204-D0AB9E87 | 75/100, MEDIUM, quantum readiness not scored for this setting | C0 H1 M1 L1 I2 | 2026-12-02 02:29 |

No PDF was captured for report 1; its public URL is the evidence. The PDF of report 2 is kept at [`docs/audit/QoreChain_Audit_AstragalConsumers_1796178585564.pdf`](audit/QoreChain_Audit_AstragalConsumers_1796178585564.pdf). The dashboard page renders in the browser only, so the finding texts below are as read from the reports on 2 Dec 2026.

## Verdicts

Line numbers are the flat files' own. The line numbers printed in report 1 (`Astragal.sol:1060`, `:734`, and so on) do not land on the functions the report names in the flat file, so they are not used. Tests are in `contracts/test/` and run with `forge test` (226 pass).

### Report 1: Astragal.flat.sol

| # | Finding (severity) | Where in the flat | Verdict | Why, and the evidence |
|---|---|---|---|---|
| 1 | Missing access control on critical functions: `settleApply`, `slash` (HIGH) | `settleApply` 1715, `slash` 830 | **False positive** | Both are gated by an immutable caller. `slash` requires `msg.sender == ASTRAGAL` (831). `settleApply` requires `msg.sender == address(SETTLEMENT)` (1725), `SETTLEMENT` is set in the constructor (1148, 1321) with no setter, and the settlement's own `settle` only accepts the core (990) and runs inside the core's `settleAnchor` reentrancy lock; `AlreadySettled` (1729) stops a repeat. Tests: `testSettleApplyNotSettlement` (Reveals), `testSlashValidations`, `testFreezeOnlyCore` (KeeperRegistry), `testAnchorAbortForfeitAndSlash`, `testSlashDrainedSeatDoesNotBrickSettle` (AttackLab). |
| 2 | Potential overflow in share posting: `postShare` (MEDIUM) | 1553 | **False positive** | Solidity 0.8.28 checked arithmetic; the seat is bounded `1..N` before it is used (1563, N = 5 live), so `1 << (seat - 1)` (1571) fits a `uint8`; the share is bounded `y < Shamir.P` (1564); a repeat post reverts `AlreadyCommitted`. Tests: `testPostShareUnknownSeat`, `testPostShareBadShare`, `testPostShareAlreadyCommitted` (Reveals), `testPostShareBadShare` (Coverage). |
| 3 | Unchecked return values from external calls: `payable(DEAD).call`, `payable(msg.sender).call` (MEDIUM) | 796, 847, 1748, 1854 | **False positive** | Every low-level call captures `(bool ok,)` and reverts `TransferFailed` when it fails (797, 848, 1749, 1855). Payouts are pull-based, with the balance zeroed before the call. Tests: `testWithdrawTransferFailed`, `testWithdrawReentrant` (Reveals), `testRegistryWithdrawReentrancyGuard`, `testCoreWithdrawReentrancyGuard` (CoverageBranches). |
| 4 | Unbounded loops in anchor processing: `_closeAcks` (MEDIUM) | 1831 | **False positive** | The loop runs over `rd.anchorCount` (1836), which is capped at `MAX_ANCHORS`, itself capped at 8 in the constructor (1299) and checked in `commitAnchor` (1447). The inner mask work is bounded by the 5 seats. New test `testQcaiCloseAcksIsBoundedAtEightAnchors` (Guards): closing acks with 8 certified anchors costs 100,712 gas. Also `testConstructorTooManyAnchors`, `testCommitAnchorTooManyAnchors`. |
| 5 | Potential race condition in reveal operations: `revealGuest`, `revealAnchor` (LOW) | 1502, 1528 | **False positive (by design)** | The windows are disjoint block ranges (commit, ack, reveal, recon; 1507-1510, 1534-1537). Each reveal is single-use (`_guestRevealed` set at 1514, anchor state moves `Certified` to `Revealed` at 1546). Each reveal needs the secret that matches the commit made for that round and address, and terms are XORed, so the order of reveals cannot change the value. Anyone may relay a reveal on purpose, but only with the secret. Tests: `testDoubleCommitAndDoubleReveal`, `testWindowViolations` (Astragal), `testGuestRevealBoundaries`, `testRevealAnchorLastBlock` (AttackLab). |
| 6 | Missing ERC standards compliance (INFO) | n/a | **Not applicable** | The core is not a token or an NFT and claims no ERC interface. |

Report 1, one observation outside its findings (code reading, not a test): the seat bitmasks are `uint8` and the constructor caps anchors at 8 but does not cap the seat count `N` at 8 (1298). The live deployment has `N = 5`, immutable, so it is not reachable on Diana; a redeployment should add the cap.

### Report 2: AstragalConsumers.flat.sol

| # | Finding (severity) | Where in the flat | Verdict | Why, and the evidence |
|---|---|---|---|---|
| 1 | Potential reentrancy in AstragalRouter and AstragalRaffle: `fulfil`, `draw`, `refund` (HIGH) | Router 722, 752; Raffle 894, 908 | **False positive** | `fulfil`, `refund`, `request`, `withdraw` (Router) and `draw`, `refund`, `withdraw` (Raffle) are all `nonReentrant`. State is written before anything external: in `fulfil` the status, result and credits are set (727-733) before the one external call (734), which runs with the consumer's own gas cap; `draw` sets `drawn` and credits the winner (901-903) and makes no external call; `refund` only credits balances (912-920). Payouts are pull. The only unguarded state-changing function, `rebind` (741), needs a `Pending` request on a `Failed` round, which a request in the middle of `fulfil` is not. Tests: `testReentrantRouterWithdrawPaysOnce`, `testReentrantSponsorDripPaysOnce` (AttackLab), `testRouterFulfilReentrancyGuard`, `testRaffleWithdrawReentrancyGuard` (CoverageBranches). |
| 2 | Missing access control in AstragalSponsor.drip() (MEDIUM) | 983 | **False positive** | `drip` is operator-only: `msg.sender != OPERATOR` reverts (984), `OPERATOR` is an immutable (the relayer on the live sponsor). The recommended zero-address check is already there (985). It also caps drips per account (986), checks the balance, updates `dripped` before the call, and is `nonReentrant`. The remaining trust is real and disclosed: one operator key can drip, bounded by the per-account cap and the contract's balance. Tests: `testSponsorValidations`, `testSponsorDripHappy`, `testSponsorDripToRejecting`, `testReentrantSponsorDripPaysOnce`. |
| 3 | Potential overflow in AstragalRaffle.draw() (LOW) | 894 | **Overflow: false positive. The nearby loop: valid, low** | In `draw` the modulo is by a length checked non-zero (`NoEntrants`, 897) and the credit uses checked arithmetic (903). But the report's advice about array lengths points at a real limit next door: `refund` (908) walks every funder (918), and `fund` (865) takes any amount from any address, so refunding a Failed round costs gas in proportion to the funders. New test `testQcaiRaffleRefundGasGrowsWithFunders` (Consumers): 27,270 gas per funder, so about 1,100 funders fill a 30M-gas block and about 18,300 fill Diana's 500M-gas block; a refund with a 5M budget fails at 300 funders and succeeds with unlimited gas. Not redeployed (see below). |
| 4 | Unchecked return values in external calls: Router, Raffle (INFO) | Router 734, 767; Raffle 930 | **False positive as stated; a limit proven by test** | Payout calls check `ok` and revert `TransferFailed` (768, 931). The consumer callback is checked and recorded, not reverted on: `callbackOk` is stored and emitted (736-738), so a reverting consumer never blocks fulfilment (documented in the contract and `docs/THREAT_MODEL.md`). The limit: the fulfiller sets the transaction gas. New tests (Consumers): `testQcaiRouterLightCallbackCannotBeUnderGassed` shows that for a 50k-gas callback an under-gassed `fulfil` reverts as a whole instead of recording a failed callback, and `testQcaiRouterHeavyCallbackCanBeUnderGassed` shows that for a callback needing about 540k gas a fulfiller can make `fulfil` succeed, take the fee and record `callbackOk = false`. The result stays readable through `resultOf`. Also `testRouterFulfilCallbackReverts`. |
| 5 | Potential front-running in AstragalRaffle.enterSigned() (INFO) | 876 | **False positive (by design)** | Entries close at the round's commit end (880), long before the round value exists, and the value only appears once the round is Finalized, so nobody can enter knowing the draw. An entry is a signature by the entrant's own key over the raffle, the entrant and a deadline; anyone may relay it, but copying it only enters that same entrant, once (`AlreadyEntered`, 882). Tests: `testRaffleEnterValidations`, `testRaffleEnterAfterCommitEnd`, `testRaffleEnterExpiredDeadline`, `testRaffleFundAndEnter`. |

## What is real, and what we did about it

Of eleven findings, nine are false positives or not applicable, and two point at real limits. Neither is a loss of funds on the live deployment today, and neither was fixed by redeploying.

1. **Raffle refund gas grows with the number of funders** (report 2, finding 3). Impact: if a raffle's round fails and the raffle has so many funders that `refund` no longer fits in a block, its funders cannot be refunded. On Diana that takes about 18,300 distinct funder addresses on one raffle (each a separate funded transaction). Mitigation today: the live raffles are created and funded by the team with a few addresses, and the contract has no owner to rescue funds, so the risk is documented here and in `docs/KNOWN_ISSUES.md`. The fix is a per-funder `claimRefund` or a minimum `fund` amount; it needs a new deployment, which we have not done. A redeploy would also be the time to add the seat-count cap noted above.
2. **A fulfiller can under-gas a very heavy callback** (report 2, finding 4). The beacon value is unaffected and the consumer can read the result with `resultOf`; the callback is best-effort, as `callbackOk` says. Consumers should not depend on the callback alone, and the examples here use callbacks well under the point where this applies.

The Foundry suite now has 226 tests (222 before this work, plus the four named `testQcai...`).

## Spend

Two audits at 150 testnet QOR each, 300 testnet QOR in total, paid from the dashboard Audit Wallet `qor1qt6cdcqhxl66dxnaee22nnjm0evl7dx0che0g5`. That wallet was topped up with 250 QOR from a team wallet (native bank send, transaction `42BCE5470012F5388A0D58E41BE77A721276700908860262447E597161529D77`, block 11,121,753). Both runs are in `ops/spend.json`; with the earlier 15.88 QOR of probes the ledger total is 315.88 QOR against its 350 QOR cap. Testnet QOR has no monetary value.

## What stands in for a human audit

- **Contract tests.** 226 Foundry tests, plus the separate 4-test real-crypto profile (`FOUNDRY_PROFILE=realcrypto forge test`). `docs/COVERAGE.md` carries per-file coverage and a mutation check.
- **Attack lab.** `contracts/test/attack/AttackLab.t.sol` (15 tests) and `AbPair.t.sol` (2 tests): forged signatures, replay across rounds, inconsistent dealing, oversized envelopes, and the paired abort and control rounds.
- **Threat model.** `docs/THREAT_MODEL.md`.
- **Chain probes.** `docs/PROBES.md`.
- **Live behaviour.** Finalized rounds on the Diana testnet with every proof hash linked in `docs/PROOFS.md` and the README, including the paired fault and control rounds.

A second QCAI run after fixes (Stage 2) has not been done, because nothing was changed in the contracts. This file is not a security guarantee. `docs/KNOWN_ISSUES.md` lists the open issues.
