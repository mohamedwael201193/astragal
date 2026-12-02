# QCAI Stage 1 runbook (dashboard Contract Auditor)

> Both runs were done on 2 Dec 2026; the reports and our verdicts are in `docs/AUDIT.md`. This file is the procedure that was followed.

Stage 1 is a **browser** step: the dashboard Contract Auditor has no API
or CLI path (docs: https://docs.qorechain.io/dashboard/contract-auditor/).
It runs from the parent's signed-in browser session. Everything that can
be prepared without the browser is DONE — see "Preconditions".

## What Stage 1 is

- **Tool:** dashboard Contract Auditor (sidebar **Build** → **AI Audit**),
  https://dashboard.qorechain.io/audit — sign-in required.
- **Input:** ONE pasted contract source per run. Stage 1 = the core file
  `contracts/flat/Astragal.flat.sol` (94,072 bytes, 2,208 lines);
  Stage 1b = `contracts/flat/AstragalConsumers.flat.sol` (43,437 bytes,
  993 lines). The auditor reviews only pasted source — no compile, test
  or runtime analysis; findings can be incomplete or wrong. It is a
  second look, not a formal audit.
- **Output:** Security Score 0–100 + a separate post-quantum readiness %,
  risk level, executive summary, findings (Critical/High/Medium/Low/Info)
  each with severity, location, description and recommended fix. Full
  report page at `/audits/<id>` adds severity breakdown,
  Recommendations, Gas optimizations, Best practices, Positive aspects.
- **Report id format:** `QCAIA-...` (record it in `docs/AUDIT.md`).

## Preconditions — DONE 2026-11-29 (Builder 1 #5)

- `node contracts/script/flatten.mjs --check` — **PASS**: both flat
  files on disk match the regenerated source, and every contract's flat
  runtime bytecode MATCHES the Foundry build (Astragal 21,972 B,
  keccak `0xc0a906b4…`; AstragalViews 8,885 B; KeeperRegistry 9,219 B;
  PqLib 2,545 B; Shamir 2,423 B; consumers all match).
- `node contracts/script/flatten.mjs --on-chain` — **PASS**: the flat
  build also equals the LIVE on-chain code for all 11 deployed contracts
  (core, Views, Router, Raffle, Dice, CoinFlip, Sponsor, KeeperRegistry,
  AstragalSettlement, PqLib, Shamir), 11 of 11 MATCH. An earlier version of
  this line said 7 and left out the registry, settlement and the two
  libraries; the script always checked them.
- The flat files are the submission artifacts: `contracts/flat/*.flat.sol`.

## Browser steps (parent)

1. Sign in at https://dashboard.qorechain.io, open **AI Audit**
   (or go straight to https://dashboard.qorechain.io/audit).
2. **Blockchain: choose "Ethereum (EVM/Solidity)".** Do NOT use the
   "QoreChain" mode — it treats EVM Solidity as CosmWasm and mis-scopes
   findings (plan pitfall 27; core issue #12). Auto-detect is the
   default; override it explicitly.
3. **Name:** `Astragal` (core) / `AstragalConsumers` (1b).
4. **Contract Source Code:** paste the whole flat file
   (`contracts/flat/Astragal.flat.sol` first). If the form refuses the
   paste (size limit — unknown until tried), record the exact limit and
   fall back to the plan's P13 note: split into 2 smaller files.
5. **Run Security Audit**, then confirm the **"Confirm Security Audit"**
   dialog. **Record the "Audit Cost" shown in the dialog AND the
   dashboard QOR balance before and after** (spend goes in
   `ops/spend.json`). Cost rule (docs): the FIRST audit each UTC day is
   FREE; testnet extras cost test QOR (Pocket Drop precedent: ~150 QOR
   per run — unconfirmed for this run until the dialog shows it).
   If the dialog shows a free run, the cost is 0.
6. Read the inline **Security Report**. **Export PDF**.
7. Open the full report at `/audits/<id>`, flip the visibility switch
   to **public** (reports are private by default; judges must be able
   to open the link — a private report cannot be opened by anyone but
   its owner, even with the link).
8. Record: report id (`QCAIA-...`), score + PQ readiness %, risk level,
   JSON + PDF + screenshot under `docs/audit/stage1/`, the public URL.
9. Repeat for `AstragalConsumers.flat.sol` (Stage 1b) — a second run the
   same UTC day costs test QOR; a run on the next UTC day is free again.

## After the run — triage (plan Phase 3 step 9)

- Every finding gets a verdict in `docs/AUDIT.md` with evidence:
  **fixed** (with the regression test name in
  `contracts/test/QcaiStage1Regression.t.sol`), **false positive**
  (with reason), or **accepted** (with residual risk). No finding
  hidden, the report never edited.
- If a fix changes behaviour materially, re-run flatten checks
  (bytecode must still match) and repeat Stage 1; otherwise Stage 1
  stands and Stage 2 runs on the final bytecode in Phase 8.
- Re-run the full Foundry suite + coverage after any fix.

## P13 status

P13 (QCAI dashboard option/price/limits/format) is answered from the
docs for: the option (auto-detect default, 17 ecosystems — pick
"Ethereum (EVM/Solidity)" per pitfall 27), the price rule (first/UTC-day
free; testnet extras in test QOR, exact amount in the confirm dialog),
the report-id format (`QCAIA-...`). Still form-gated (needs the
signed-in visit): the paste size limit, and the exact extra-audit price.
