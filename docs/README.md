# Documentation index

Astragal is a many-party, post-quantum randomness beacon for QoreChain, live on Diana testnet (EVM chain id 9800). Start with the root [`README.md`](../README.md); this page lists the other documents and what each one answers.

## Start here

| Document | What it answers |
|---|---|
| [`README.md`](../README.md) | What Astragal is, who runs each actor today, the contract addresses, the proof links, and how to run and test it |
| [`SPEC.md`](../SPEC.md) | The frozen protocol specification (`astragal-spec-1`): rounds, windows, digests, shares and reconstruction |
| [`docs/PROOFS.md`](PROOFS.md) | Every recorded transaction hash with its live proof link, and the proof records kept in the repo |
| [`docs/KNOWN_ISSUES.md`](KNOWN_ISSUES.md) | What Astragal does not do or has not shown yet |

## Security and post-quantum design

| Document | What it answers |
|---|---|
| [`docs/THREAT_MODEL.md`](THREAT_MODEL.md) | Who can bias, withhold or stall a round, what stops them, and the residual risks |
| [`docs/PQ_CHECKLIST.md`](PQ_CHECKLIST.md) | Each post-quantum rule, where it lives in code, the test that covers it and its live proof |
| [`docs/AUDIT.md`](AUDIT.md) | Both QCAI audit reports (72/100 and 75/100), our verdict on each of the 11 findings, and the tests behind them |
| [`docs/QCAI_STAGE1_RUNBOOK.md`](QCAI_STAGE1_RUNBOOK.md) | The procedure followed for the QCAI runs on 2 Dec 2026 |
| [`docs/OUTSIDE_ANCHOR.md`](OUTSIDE_ANCHOR.md) | What counts as an outside anchor or keeper seat, and the proposal for one |
| [`SECURITY.md`](../SECURITY.md) | How to report a security problem |

## Building on it and running a seat

| Document | What it answers |
|---|---|
| [`docs/INTEGRATION.md`](INTEGRATION.md) | How a contract reads a round from `AstragalViews` and the four rules a safe consumer follows |
| [`keeper/README.md`](../keeper/README.md) | Run an Astragal keeper seat in 15 minutes |
| [`keeper/docs/FAQ.md`](../keeper/docs/FAQ.md) | Common keeper errors, including an expired EVM window |
| [`docs/TROUBLESHOOTING.md`](TROUBLESHOOTING.md) | What each reverify `SKIP` or `FAIL` line means, how to read `/api/health`, and fixes for EVM window errors and local setup |
| [`ops/PAUSE.md`](../ops/PAUSE.md) | How the committed `ops/PAUSE` file stops the scheduled driver |
| [`CONTRIBUTING.md`](../CONTRIBUTING.md) | How to propose a change and which checks run |

## Evidence and measurements

| Document | What it answers |
|---|---|
| [`docs/PROBES.md`](PROBES.md) | The Phase 0 probes (P1 to P25) and what each one measured on Diana |
| [`docs/COVERAGE.md`](COVERAGE.md) | Foundry coverage per file and the mutation check |
| [`docs/QOREX_PROBE.md`](QOREX_PROBE.md) | The live `signArbitrary` probe with the real QoreX extension |
| [`evidence/reverify/latest.txt`](../evidence/reverify/latest.txt) | The last recorded `node ops/reverify.mjs` output |
| [`docs/diagrams/`](diagrams) | Architecture, round lifecycle, abort resistance and verification diagrams |
| [`docs/media/`](media) | The cover, the 2:59 demo film and its captions |

## Process

| Document | What it answers |
|---|---|
| [`AI_USAGE.md`](../AI_USAGE.md) | How AI agents were used to build and operate Astragal |
