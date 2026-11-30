# Audit status

**No third-party security audit of Astragal has been performed.** Nothing in this repository claims one. This file records what has and has not been checked, so a reader does not have to guess.

## QCAI contract auditor

QCAI, QoreChain's AI contract auditor at https://dashboard.qorechain.io/audit, has **not** been run on Astragal. Stage 1 is a browser step: the page needs a signed-in session and has no documented API or CLI path, and past the first free audit of each UTC day it costs test QOR. The procedure, including the "Ethereum (EVM/Solidity)" setting that has to be used (the QoreChain setting mis-scopes EVM Solidity as CosmWasm), is in `docs/QCAI_STAGE1_RUNBOOK.md`.

The flattened sources it would be pasted from are ready and checked: `contracts/script/flatten.mjs --check` reproduces the Foundry build, and `--on-chain` reproduces the deployed runtime code of all eleven contracts of the Phase 6 deployment set, 11 of 11 matching. One caveat on that set: the sponsor the API actually drips through is a separate deployment, `0xf4b2eced684e63b8653b80af4f8e6c57ff57b667` (block 10,952,258, OPERATOR() = relayer), not the Phase 6 `0x4f8b362b…`. It has the same runtime length (1,194 bytes) but not the same bytecode: its runtime keccak is `0xe8e1199f…` against `0x80a629fe…` for the Phase 6 one, so bytecode equality is not claimed for it. The files are in `contracts/flat/`.

If Stage 1 runs, this file gets its report id, its findings and our verdict on each one. Stage 2 is a second run after every Stage 1 finding has been worked through, and each finding can be closed by a fix, by a regression test, or by a documented false positive. Until then this file says what such a run would be pasted from, and nothing more.

## What stands in for an audit

- **Contract tests.** 219 Foundry tests in the default profile, 219 passed, from the run of 2026-11-29 recorded in `docs/COVERAGE.md`, plus the separate 4-test real-crypto profile (`FOUNDRY_PROFILE=realcrypto forge test`). `docs/COVERAGE.md` also carries the per-file coverage and a mutation check; the suite covers the Shamir library across every three-share subset, fuzzed interpolation, the attack lab and the round invariants.
- **Attack lab.** `contracts/test/attack/AttackLab.t.sol` (15 tests) and `AbPair.t.sol` (2 tests): forged signatures, replay across rounds, inconsistent dealing, oversized envelopes, and the paired abort and control rounds.
- **Threat model.** `docs/THREAT_MODEL.md`, written against the code, with the residual risks priced rather than hidden.
- **Chain probes.** Twenty-five probes in `docs/PROBES.md`, each with the live answer or the exact blocker.
- **Live behaviour.** Finalized rounds on the Diana testnet, every proof hash linked in `docs/PROOFS.md` and the README, including the paired fault and control rounds that show an aborting anchor cannot withhold the value.

## How a finding is treated

A finding is checked against the code and the test suite before it is accepted. A false positive is documented with the test that shows why, a real issue is fixed and covered by a regression test, and the fix is noted here. The deployed contracts are not changed silently: every contract in the current stack has its deploy transaction and block in the README, and a new deployment would appear there with its own hashes.

## What this file is not

It is not an audit report and it is not a security guarantee. It records that no audit has run and what has been checked instead. `docs/KNOWN_ISSUES.md` lists the open issues, including the ones this project has not solved.
