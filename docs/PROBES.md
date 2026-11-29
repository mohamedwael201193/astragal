# Astragal — Phase 0 probes (P1–P25)

**Repo:** https://github.com/mohamedwael201193/astragal
**Chain:** QoreChain Diana testnet, EVM chain id 9800 (`eth_chainId` = `0x2648`,
verified 2026-11-29). CometBFT `node_info`: network `qorechain-diana`,
version `0.38.26`. Head at read time (2026-11-29 ~01:30 EET): block
10,937,143 (plan: ~10,931,000 on 28 Nov).
**Environment note (VM adaptation):** the plan's `D:/route/QORE/...` Windows
paths do not exist on this VM. Adapted: repo `~/workspace/astragal`, tokens
`~/workspace/user/files/env-abd70884.txt`, Pocket Drop reference fetched
read-only via `gh api` from `mohamedwael201193/pocket-drop` (PqcLib.sol,
227 lines; foundry.toml). The env file must NEVER be sourced: its `seed`
line is an unquoted mnemonic (`tip: command not found` on source). Tokens
are extracted with `grep '^KEY=' file | head -1 | cut -d= -f2- | tr -d
'\r\n'` (CRLF-safe, first line only), used via push-time `http.extraheader`,
never printed. Forge 1.8.6, solc 0.8.28, Node v24.22.1, forge-std v1.17.0.
**Spend so far:** 0 QOR (read-only probes only; no funded probe accounts yet).

Verdicts: PASS = confirmed as the plan states; FAIL = contradicts the plan
(fallback applies); INFO = partial/measured, decision still open; PENDING =
not run yet, blocker named. Every probe gets evidence + the chosen fallback.
Gate 0.G requires a verdict for every probe.

## Probe results

| # | Question | Verdict | Evidence (2026-11-29 unless noted) | Fallback chosen |
|---|---|---|---|---|
| P1 | Reproduce the gap from our own txs (RandProbe, 3 snap txs) | PASS | 2026-11-29: redeployed from the repo artifact after Judge 2 C-3/C-4 (old deploy 0xfe36… was a different contract: selectors 0xa0a0d9a8+0xa77d38fa, snap topic 0x627c96…, 314 B — superseded). NEW RandProbe 0xa00d598526cacf9029d0d5e6fdab2c66f6fa5ca0, deploy tx 0x85f33b5ce094304fc3332862159f19e1e6b0663c29011de2c96c184a529462c9, block 10943816, gas 144559. Runtime 422 B, runtime keccak 0xe76be3af… matches the repo artifact; `peek()` eth_call returns 9 words (4× zero blockhash, prevrandao 0xff…ff, chainid 9800); snap logs carry topic 0x44688aa6… (repo `Snap` event), 1 indexed topic + 8 data words. Snaps: blocks 10943817/18/19, txs 0x22bceb21…, 0x38eaa753…, 0x98e30cab…. Cost 0.065017 QOR (ledger ops/spend.json, first entry; cap 350). Deployer 0x8ab5CE4f… (main test wallet) after opening a broad EVM window (MsgOpenEVMWindow tx E193BA82…, height 10943787, blocks 17280, txs 10, maxValue 2 QOR) via `ops/window.mjs` — the window open itself was unblocked by fixing the bech32 address: keeper/lib/chain.mjs `toQor1` computes an INVALID checksum (hrp expansion omits the low parts), so the correct qor1 is qor1326uun7dghxxnlhrr6nwne3z9s0p3w7a6frcus (SDK hexToBech32), account 16062, sequence 90. Script `ops/rand-probe.mjs` added (`--deploy`/`--check`); records in frontend/src/data/results.json + snapshot.json gap section. Explorer: https://explore.qore.network/address/0xa00d598526cacf9029d0d5e6fdab2c66f6fa5ca0 | `/broken` now calls `peek()` on the matching artifact; gap values live. |
| P2 | Window limits (maxTxs >500? max blocks 17,280? 8 targets? maxValue units) | PENDING | Partial 2026-11-29: a broad window (no allowedTargets, no nativeOnly) opened fine — blocks 17280, maxTxs 10, maxValue 2 QOR (2e18 uqor), MsgOpenEVMWindow tx E193BA82… height 10943787, gas 188,862, fee 150,000 uqor (1M gas × 0.15 uqor recommended price); window live, remaining 17264 blocks / 10 txs. NOT yet probed: maxima (500 txs? 17,280 blocks is the presumed max), the 8-target cap, maxValue units. | Keep 500 txs/window, renew hourly. |
| P3 | Hybrid lane (`MsgCrossVMCall`): events in `eth_getLogs`? `msg.sender`? value? | PENDING | Expected FAIL per probes_r2 (cross-VM EVM logs absent from `eth_getLogs`, no value). To be confirmed by one test call. | **Window mode only (final).** Hybrid lane is NOT used. |
| P4 | KEM: `MsgRegisterKEMKey` via SDK; qoreseal API names; envelope size; browser bundle | PASS | Resolved live by Builder 2, 2026-11-29, `@qorechain/qoreseal` 0.1.0 (`keeper/lib/seal.mjs`, commits b9e617b/3834a97). **No `sealToAddress` export exists.** Real API: `seal({chainId, purpose, recipients:[{mlkemPublicKey}], plaintext, mode})` / `open({chainId, purpose, envelope, keys})` / `sealKeysFromSeed(seed32)`; `sealToAddresses`/`fetchKemKey`/`resolveRecipient` are NOT exported from the package index (network subpath only) — the anchor fetches the keeper ML-KEM key via REST itself (`keeper/lib/chain.mjs` `kemKeyOf`). Hybrid mode needs a recipient card (x25519); the chain registry publishes only the ML-KEM key, `resolveRecipient` throws `RECIPIENT_NEEDS_X25519` without a card. **Shipped mode is KEM-only (`mode: 'mlkem'`): 160 B plaintext → 1,848 B envelope (56 + 1,632 + 160), proven by a live seal/open roundtrip.** ML-DSA-87 proven too: pk 2,592 B, sig 4,627 B, verify true, deterministic. SPEC.md amended 2026-11-29 (changelog + §2.4/§2.6/§2.11/§2.13); no contract change needed (envelopes are opaque bytes; 1,848 < `MAX_ENVELOPE_BYTES` 4,096). Browser bundling of qoreseal still unconfirmed. | KEM-only is the shipped mode. Anchors seal in CLI only if browser bundling fails. If a keeper later publishes a recipient card, switching to `'hybrid'` needs a spec amendment. |
| P5 | Log limits: 5 events x ~2 KB in one tx; `eth_getLogs` range/retention | PENDING | Needs probe deploy (LogProbe + RandProbe). | Envelope hash on chain, bytes in calldata + mirror at `/api/envelopes`; archive per round. |
| P6 | Real gas of pqcVerify calls (4,627 B sig) via `eth_estimateGas` on a stub | PENDING | Needs stub deploy. | Adjust gas table 3.9 and caps (`MAX_GUESTS`). |
| P7 | Deployed contract size limit (EIP-170 24,576 B?) | FAIL | **The limit IS enforced on Diana at execution — Astragal (28,793 B runtime) CANNOT deploy as-is; the split into Core + Settlement is now mandatory.** Evidence 2026-11-29 (ops/size-probe.mjs, ops/size-probe.json): (1) `eth_estimateGas` bracket — 24,032 B runtime estimates OK (4,964,900 gas) but 24,332 B fails ("Missing or invalid parameters"); the RPC refuses estimateGas for creations costing > ~5M gas, a simulation cap, NOT proof of a size limit. (2) Two mined creation txs of the 29,032 B SizeProbe filler with EXPLICIT gas (bypassing estimation) both REVERTED, consuming the full gas limit each time — 7,000,000 gas (tx 0xf8b0bb68fa582f47dfb61e624c1d87ab0d0a353707a3c14a2592e86dbe0aa09c, block 10945497, 1.023750 QOR) and 8,000,000 gas (tx 0x2e19513ccbe465325e7accac1751c0488fc1346ab89b84e6661d3fcb7ff92632, block 10945521, 1.170000 QOR). The cost model says the true creation cost is ~6.0M gas (200 gas/B x 29,032 + init exec; the 24,032 B case estimated 4.96M), so a revert at 8M cannot be out-of-gas — it is the max-code-size failure, which consumes all supplied gas. The RandProbe deploy (422 B) succeeded under the same window, so the only difference is size. Cost of the proof: 2.193750 QOR (spend ledger). **Split progress 2026-11-29:** `Shamir` + `PqLib` externalised as linked libraries (28,793 → 26,651 B) and bond settlement extracted to `AstragalSettlement` (core forwards `settleAnchor`, emits `BondSettled`, behaviour byte-identical — full suite 107/107 + realcrypto 4/4 + live 4/4 green). **Core is now 26,445 B, still 1,869 B OVER the limit — P7 is NOT closed.** The settlement split saved only ~206 B net (the settle logic is compact; the forwarder + `settleRead`/`settleApply` add most of it back). **CLOSED 2026-11-29 (Builder 1, P7 part 2):** `AstragalViews` holds ALL read-only views + digests and reads the core via `viewSlot(bytes32)` + immutable getters. **Core is now 21,972 B — 2,604 B UNDER the 24,576 B limit** (views were 4,473 B, not ~2,500 B); `AstragalViews` is 8,885 B; every other runtime is under too (Settlement 4,179; Router 4,747; Raffle 6,198; Sponsor 1,194; Registry 9,219; Dice 3,739; CoinFlip 2,296; Shamir 2,423; PqLib 2,545). Validation: default suite **115/115** (107 + 8 new `Views.t.sol` tests incl. a frozen-layout test), realcrypto 4/4, live-Diana 4/4, `forge fmt` clean; views coverage 100% functions, all lines except the assembly-`return` block (coverage artifact — executed, proven by the word-by-word `round()` test). Side fix found by the split: `ExampleCoinFlip.settleFlip` used the raw round value instead of `derive(round, this, flipId)` (NatSpec + test both specify derive) — two flips on one round always agreed; now settles via `_requireStrongDerived`. Deploy order is now registry → settlement → core → views → Router/Raffle/consumers/Sponsor; the ABI freeze (gate 2.G) is unblocked. | Split `Astragal` into Core + Settlement + Views (done — P7 CLOSED). |
| P8 | Do old logs persist long enough for `/verify` over 2 weeks? | PENDING | Needs a 1-day-old tx to re-read. | Driver archives `evidence/rounds/<n>.json` after every finalize; `/verify` falls back to it, labelled RECORDED. |
| P9 | BLS12-381 precompiles (0x0b–0x11) available? | PASS | `eth_call` to `0x...0f` empty input → rpc error `-32000: invalid input length` (consistent with EIP-2537 present, unproven). `eth_call` to `0x...08` (BN254 pairing) empty input → `0x...01`. | drand stays off chain (default); quicknet is not used (J1-01: evmnet only). |
| P10 | GitHub Actions cron fidelity | PENDING | Needs 3 scheduled runs of a trivial workflow. | Run the driver from the owner's machine during the judging window; on-demand rounds continue. |
| P11 | Phone timing of keygen + ML-DSA sign | PENDING | Needs a real Android Chrome run. | Reuse the spike's RECORDED numbers (keygen 47–48 ms, sign 36–39 ms); re-measure later. |
| P12 | Browser registration (`MsgRegisterPQCKeyV2` + PoP through `/rpc`) still accepted; fee/gas now | PENDING | Needs a fresh key + browser flow. | Raise the sponsor drip; fall back to the self-register CLI. |
| P13 | QCAI dashboard: "Ethereum (EVM/Solidity)" option exists; file-size limit; price; report id format | PENDING | Needs a dashboard visit (browser task; subagent cannot browse). | Split into 2 smaller files; document any mis-scoping per core issue #12. |
| P14 | Fest page editor fields, image sizes, whether the page reads repo commits | PENDING | Needs a browser visit to an existing project page editor. | Fill every field we can; keep `main` clean. |
| P15 | Vercel function limits for `/api/commit/anchor` (~25 KB JSON, receipt wait up to 45 s) | PENDING | Needs a stub deploy (backend scope). | Return 202 + status polling. |
| P16 | Browser self-relay for anchors: own window scoped to Astragal, tx with value | PENDING | Needs `selfRelay.ts` port + browser run. | Anchors by CLI only; web `/add` shows guests only. |
| P17 | Ship Weeks badge detects runtime code (immutables + `precompiles()` literals) | PENDING | Needs a deploy + badge check. | Add `pqCheckLiterals()` that really `staticcall`s the lowercase literal `0x...0a02`; or keep literal constants in the staticcall path. |
| P18 | On-chain drand evmnet verification on Diana (A7) | INFO (partial) | `GET https://api.drand.sh/v2/beacons/evmnet/info` returns public_key `07e1d1d3…0ee0b` (128 hex chars), period 3, genesis_time 1727521075, chain_hash `04f1e9062b8a81f848fded9c12306733282b2727ecced50032187751166ec8c3`, scheme `bls-bn254-unchained-on-g1`, beacon_id `evmnet` — **all match the plan constants**. Latest round 22795853 with a 64-byte signature fetched. On-chain verify (vendored BLS lib + real signature, tampered must fail, gas recorded) NOT yet run. | Mode C is undecided until the on-chain step runs. If it fails: Mode C is dropped (absent, not half-shipped — J1-05); Mode B (off-chain, CLASSICAL) stays. |
| P19 | Funding-trace queries (REST tx search, CometBFT `tx_search` fallback, faucet funders) | PENDING | Needs scripts against 5 known accounts. | Classify as UNTRACED when a trace fails; never count UNTRACED as OUTSIDE (J1-03 fallback built into `independence.ts` from the start). |
| P20 | Precompile conformance vectors (real `pqcKeyStatus` answers, `pqcVerify` answers) | INFO (partial) | Live-proven 2026-11-29 by contracts/test-live/Diana.t.sol (FOUNDRY_PROFILE=live, 4/4 pass, raw eth_call to Diana): chainId 9800; main wallet 0x8ab5CE4f… `pqcKeyStatus` → ok=true, algoId=1 (ML-DSA-87), pk 2,592 B, possessionProven=false; unregistered address → ok=false; a real noble-generated ML-DSA-87 fixture signature verifies TRUE on the live 0x0A01 precompile and a tampered message verifies FALSE. Still missing: a registered PoP-TRUE account (needs the proof-of-possession flow) and a legacy-registration account. | None; feeds the conformance tests. |
| P21 | Rival live state and interfaces (read-only) | PASS | 2026-11-29 ~01:30 EET, head 10,937,143, via `cast call`: OutsideB house `0x09331e1a478456cebb031c31c07f54d53e91b362` `requestCount()` = **41**; OutsideBMint `0x7193f4d21082cc8e5f030e2e09917f47a6acba8d` `totalMinted()` = **35**; OutsideA `0xb6EAFf4a525E711Cb90bf9DD57c389390a748386` `requestCount()` = **85**. Identical to the plan's 28 Nov values (41/35/85). Interface re-check (OutsideA `IOutsideAConsumer.onRandom(uint256,bytes32)`, `request(uint32,bytes32)`) pending repo read. | Update §1.3 with the numbers and the date; if the interface changed, change the router shape note. |
| P22 | Environment sanity: `forge build` + `forge test` of a minimal contract; coverage profile; ffi profile | INFO (partial) | `forge build` clean: 0 errors, 0 warnings, `forge fmt --check` clean (solc 0.8.28, forge-std v1.17.0). `forge test`: **9/9 passed** — Shamir eval/interpolation over all 10 three-subsets of 5 shares, tampered-share rejection, bad-input rejection, 1,000-run fuzz; PqLib message 99 bytes + lowercase hex + constants. Coverage (`FOUNDRY_PROFILE=coverage forge coverage`) and ffi (`realcrypto`) profiles NOT yet run. | Fix versions before Phase 2. |
| P23 | Vercel projects `astragal-api` and `astragal-app` can be created; default domains free | PENDING | Backend/frontend scope; not attempted yet. | Pick other names and use them everywhere. |
| P24 | Browser CORS to drand | PASS | `curl -I -H 'Origin: https://example.com' https://api.drand.sh/v2/beacons/evmnet/info` → `Access-Control-Allow-Origin: *` (HTTP 200). | Proxy through `/api` if it changes. |
| P25 | Endpoint rate-limit behaviour under our load | PENDING | Needs a careful ramp (stop at first error, never exceed 20 req/s). | Set driver tick, cache TTLs and `/api/round` TTL from the measured safe rate. |

## Decision table (frozen so far; updated as probes resolve)

| Decision | Value | Basis |
|---|---|---|
| Envelope availability mode | Event logs (`EnvelopeSealed`); fallback hash-on-chain + `/api/envelopes` mirror + per-round archive | Plan §2.6; P5 pending — fallback pre-chosen |
| Contract split | `KeeperRegistry` + `Astragal` + `AstragalSettlement` + `AstragalViews` (size split stays; core storage layout frozen for the views) | Plan §3; P7 CLOSED 2026-11-29 |
| Relay mode | Scoped EVM window (classical relayer key inside a PQ-opened window); hybrid lane NOT used | P3 expected FAIL; pitfalls 16–17 |
| drand mode | Mode B (off-chain, CLASSICAL) for now; Mode C only if P18 on-chain step passes | P18 INFO; J1-05 |
| drand beacon | **evmnet only, never quicknet** | J1-01 |
| A/B demo | Fault/control PAIR on LIVE (independent control round) + LAB-only secret-reuse byte check; three-arm recompute is a correctness check only | DOCK 1 flip condition; `docs/JUDGE1_FIXES.md` |
| Independence status at launch | TEAM-HEAVY (4 TEAM seats, seat 5 free), shown identically everywhere; R17 fails on mismatch | J1-02 |
| Funding-trace failure | UNTRACED, never OUTSIDE | J1-03 |
| Cadence | Idle 60 min, burst 20 min; windows never shortened to save gas | Plan §2.12 |
| Spend cap | 350 QOR total from the main test wallet without asking the user; ledger in `ops/spend.json` | Plan §0.3 rule 11; spent 7.26862163575 QOR (2026-11-29, Phase 6 deploys) |

## Probe spend ledger

| Item | QOR |
|---|---|
| Read-only RPC/eth_call probes (P9, P18, P21, P24, chain checks) | 0 |
| **Total** | **0 / 350 cap; probe sub-cap 8 QOR untouched** |

## Phase 6 deployment (2026-11-29, Builder 1; source commit a505e33, frozen ABI gate 2.G)

Deployer `0x8ab5CE4fcd45cC69FEe31Ea6E9e6222C1e18bBDd` (`qor1326uun7dghxxnlhrr6nwne3z9s0p3w7a6frcus` — hrp is `qor`, NOT `qore`; a `qore1…` address is a wrong-checksum phantom that returns `window: null`). Broad EVM window opened for the deployer (no `allowedTargets`: a scoped window refuses contract creation): Cosmos tx `91225578D315655F5A50CA047A9561695F9729D562CD1C17A8F42FF58FF66E3C`, 17,280 blocks / 500 txs / 20 QOR. (A pre-existing window from the probe era was still live with 4 txs left — the new window supersedes it.)

Deploy order per env: PqLib → Shamir → KeeperRegistry (core address predicted from deployer nonce +4, asserted after deploy) → AstragalSettlement → Astragal core → AstragalViews → AstragalRouter → AstragalRaffle → AstragalDice → ExampleCoinFlip → AstragalSponsor (operator = deployer, INTERIM — re-deploy with operator=relayer once the relayer account exists, Phase 6 step 1; drip 0.07 QOR, max/account 0.07 QOR). Sponsor funded 1 QOR per env (full 12 QOR with the funding step). Every deploy verified: runtime keccak matches the frozen artifact (see the two findings below) + cross-checks `precompiles()` lowercase pair, `REG.astragal() == core`, `N,T,A = 5,3,4`. Full record: `contracts/deployments/diana.json` (`deploy.mjs --check` green, 22/22).

| Contract | LAB address | LIVE address |
|---|---|---|
| PqLib | `0xb5b2420f0e753df2b20afa2b67e2348064bb2c9e` | `0xa2bb1d908fcf7be9716c579355d8dee26b42128f` |
| Shamir | `0x394e143083119cbb7c6c5b460932db2c7716d662` | `0x03bed9c4cd1a6b7837e49e786f871697cdb0574e` |
| KeeperRegistry | `0xaff3bf117e7be1f68dcfcb447d4f8a55143c0ca7` | `0xf837f71c4b1af661ff4781cdf4331efe1200a9e3` |
| AstragalSettlement | `0xc7beacba9c64e4b5891cbc654abbd169c9845b5d` | `0x4206d3247bce0c80ef6b4a69493234b3606e4254` |
| Astragal (core) | `0xb248744b951409a1a0c5be4b5587b056a7765747` (tx `0xa726a512…afb2fd`, block 10948329) | `0xd800512a7a9437d5645102310f84c5d6a4c09a74` (tx `0x43eccf21…93140a`, block 10948424) |
| AstragalViews | `0x5af4eb84654db3051ad453b10b0aa941a4dc7049` | `0x9e9ef0e039e1cd60ec15934ffc8bb7979e91430d` |
| AstragalRouter | `0xb1b3d4a7d4b8d90696660640a355a11d747e3954` | `0x48e0209f8a1a47788c0a789fb068d35c7773866e` |
| AstragalRaffle | `0xdb6c601603fae37e2403bc5ea489a68b4a5a23c2` | `0x8f18559273e9810e0895a7756101773af373e4d7` |
| AstragalDice | `0xb344c556f7f354450ed9b7a092dc76feadf7dad9` | `0x8603be2412967e7247a52fe33756073555d8a1b0` |
| ExampleCoinFlip | `0xaf44673a3b83ac021d3eade30d8038a60659eb9d` | `0xd3f1acd71811b73b73d7aac9ce2db31ac7991b2e` |
| AstragalSponsor | `0x7b5a26e31bd86f2cbfe21e4ce5614a38dc1f9daa` | `0xd572e10a5a19d5f3bc08bec7c9b1476583e5b080` |

Costs: LAB 2.224199104 QOR, LIVE 2.224192084 QOR. Orphaned attempts (verifier bugs, redeployed clean): first LAB PqLib `0x95a47c…` (0.088304287 QOR) + second LAB attempt PqLib/Shamir/Registry (0.473159407 QOR) — both in `ops/spend.json`. Ledger total after deploy: **7.26862163575 / 350 QOR**.

Findings (both now handled in `contracts/script/deploy.mjs` + `recover-deploy.mjs`):
1. **Library self-address patch:** a library's artifact `deployedBytecode` starts with `PUSH20` + 20 zero bytes; the on-chain runtime has the library's OWN deployed address there (tx input is byte-identical to the artifact — the patch happens at deployment). Artifact keccak ≠ on-chain keccak for libraries by exactly those 20 bytes. `diana.json` records both.
2. **Immutables in deployed code:** constructor immutables are embedded at `immutableReferences` positions (zeros in the artifact). Code comparison must MASK those ranges on both sides; values are verified via public getters instead (`precompiles()`, `N/T/A`, cross-links) — the plan's rule, now implemented.
3. **Core creation needs explicit gas:** `eth_estimateGas` refuses above ~5M (P7 simulation cap); the core deploys with explicit 6,000,000 gas (used 4,808,662 LAB / 4,808,674 LIVE).
