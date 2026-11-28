# Builder 2 handoff — backend / relayer / keeper / ops (2026-11-29 ~01:40 EET)

## What is built (this commit)
- `backend/` — plain Node 20 HTTP server (Render web service, NOT Vercel):
  all Spec 6.2 endpoints (`/api/health`, `/api/round/:id`, `/api/rounds`,
  `/api/seats`, `/api/envelopes/:round/:anchor`, `/api/lab/ab/:round`,
  `/api/stats`, `/api/sponsor`, `/api/commit/{guest,anchor}`,
  `/api/reveal/{guest,anchor}`, `/api/ack`, `/api/share`,
  `/api/reconstruct`, `/api/open|close-acks|finalize|settle`,
  `/api/raffle/*`, `/api/dice/play`, `/api/fulfil`, `/rpc`, `/rest/*`).
  Pipeline: rate limit → zod validation (sig exactly 4,627 B, envelopes
  ≤ 4,096 B) → `eth_call` simulate (422, nothing sent) → legacy tx,
  explicit tight gas, `gasPrice = rpc × 13/10` → receipt. 425 on early
  reveal. 503 `RelayerWindowUnavailable` on window expiry. Bodies never logged.
- `backend/src/proto.mjs` — Spec 2.4 digests/Shamir (viem ABI encoding).
  Scaffold copy; `scripts/sync-proto.mjs` overwrites it from
  `packages/proto` at gate 1.G. `backend/src/abi/*.mjs` — scaffold ABIs
  transcribed from Spec 3.6/3.7; overwritten by `export-abi.mjs` at gate 2.G.
- `keeper/` — `keeper.mjs` (init/register/check/claim-seat/run/leave),
  `anchor.mjs` (KEM-pin refusal, seal, digest cross-check),
  `guest-bot.mjs`, `driver.mjs` (cadence, budget guard, `ops/PAUSE`,
  close/finalize/settle, raffle cadence), `README.md`, `docs/`,
  `templates/` (outsider Actions), `test/e2e-local.mjs` (scaffold until 2.G).
- `ops/` — `window.mjs` (full target list, `--if-below 8000`),
  `seats.mjs`, `seat-guard.mjs`, `reverify.mjs` (R1–R21, zero-dep inline
  keccak256 — verified against known vectors), `budget.json`,
  `spend.json` (0 drawn), `accounts.json` (empty; Builder 1 fills roles).
- `.github/workflows/` — `ci.yml`, `drive.yml`, `renew-window.yml`,
  `reverify.yml` (all `permissions: contents: read`, concurrency groups).
- `render.yaml` — Render Blueprint for `astragal-api` (Starter plan so it
  stays up through judging; only secret is `RELAYER_SECP_KEY`).

## Verified this session
- Backend vitest: **12/12 pass** (validation, rate limit, digests, Shamir
  3-of-5 subsets + tamper rejection, pqMessage 99 bytes).
- Server booted live: `/api/health` returned head block 10937398 from
  Diana; `/api/seats` and `/api/round/1` correctly 503 `ContractUnset`
  (no contracts deployed yet); bad commit correctly 400.
- `node ops/reverify.mjs`: 0 passed, 0 failed, 21 skipped (no data files yet).
- Inline keccak256 verified vs known vectors (empty, "abc", "hello").
- All 6 YAML workflow/template files parse. All `.mjs` pass `node --check`.
- Render API auth verified: HTTP 200, 1 owner — "Ffcvv's workspace"
  (the key's workspace; deploy lands there unless the coordinator says otherwise).
- Chain endpoints verified live: `eth_chainId` = 0x2648, REST node_info =
  `qorechain-diana`, CometBFT 0.38.26.

## Judge 1 interim — built in
- J1-02: independence status is COMPUTED from chain state in `/api/seats`
  and `seat-guard.mjs`; launch (4 TEAM seats) = TEAM-HEAVY, labelled.
  Reverify R17 FAILs on any doc/chain status mismatch or TEAM > 4.
- J1-03: P19 is PENDING, so the funding-trace fallback is live from the
  start — trace failure → UNTRACED, never OUTSIDE.
- J1-06: probes recorded in `docs/PROBES.md` (Builder 1); relayer/window
  probes are mine to record when run.

## Blocked / pending (not Builder 2's to unblock alone)
1. **ABI not frozen** (gate 2.G): no `Astragal.sol`/`KeeperRegistry.sol`
   yet. Backend/keeper run against scaffold ABIs; replace via sync scripts
   at the freeze, then re-run tests + e2e-local.
2. **SDK wiring (partially resolved)**: `keeper.mjs register` and
   `ops/window.mjs` open still need `@qorechain/sdk` (EthNativeSigner,
   `openEvmWindowMsg`, `buildRegisterPqcKeyMsg`, `signProofOfPossession`,
   `pqcMsg.registerKemKey`) — stubbed with explicit errors. BUT probe P4
   (seal API) is now RESOLVED by live verification (2026-11-29, qoreseal
   0.1.0, pqc 0.2.3): no `sealToAddress` export exists; real calls are
   `seal({chainId, purpose, recipients:[{mlkemPublicKey}], plaintext,
   mode})` / `open({chainId, purpose, envelope, keys})` /
   `sealKeysFromSeed(seed32)`; `sealToAddresses`/`fetchKemKey` are NOT
   exported from the package index. Hybrid needs a recipient card
   (x25519) the chain registry does not publish, so anchors seal in mode
   `'mlkem'` (KEM-only) — 160 B plaintext → 1,848 B envelope, roundtrip
   proven via `keeper/lib/seal.mjs`. ML-DSA-87 proven too: pk 2,592 B,
   sig 4,627 B, verify true, deterministic. `keeper/lib/seal.mjs` and the
   three `signMldsa` call sites use the real APIs. Recommend Builder 1
   record P4 PASS in `docs/PROBES.md` with these details; the plan's
   Spec 2.4 "hybrid default" line needs a KEM-only correction.
3. **Render deploy** not yet created: needs contract addresses first
   (env vars) + `RELAYER_SECP_KEY` set in the dashboard. Blueprint ready.
4. **Env hazard**: `~/workspace/user/files/env-abd70884.txt` must NEVER be
   sourced (unquoted `seed` line). Tokens only via
   `grep | head -1 | cut | tr -d '\r\n'`; unset afterwards.
5. **No secrets in this commit**: no `.env`, no secrets files, no key material.
