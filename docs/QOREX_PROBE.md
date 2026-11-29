# QoreX signArbitrary live probe — runbook (wallet gate)

**Gate (mandatory before any wallet flow is built):** one live probe of
`signArbitrary` from the REAL QoreX extension on testnet, the signature
verified by the deployed contract, the tx hash recorded. This document is
the exact procedure. The signing step runs in the user's Chrome; everything
else is `ops/qorex-probe.mjs`.

## Why the bytes line up (read this once)

QoreSign message-signing-v1 (stable, docs.qorechain.io/qoresign/spec/message-signing-v1):
`signArbitrary(chainId, address, data)` returns a hybrid signature whose
ML-DSA-87 half is `ML-DSA-87.Sign(sk, UTF-8("qorechain-msg-v1|" + chainId
+ "|") || data)`, and the JSON shape is:

```json
{ "signatureType": "ml-dsa-87-hybrid",
  "classical": { "keyType": "secp256k1", "publicKey": "<base64>", "signature": "<base64>" },
  "pq": { "algorithmId": 1, "signature": "<base64>" } }
```

Astragal's `commitGuest` verifies, via `pqcVerify` (precompile `0x0A01`),
a signature over `PqLib.message(digest)` =
`"qorechain-msg-v1|qorechain-diana|0x" + 64 lowercase hex` (99 bytes).
So with `chainId = "qorechain-diana"` and `data = "0x<digestGuest hex>"`
(66 ASCII bytes), the ML-DSA half signs **exactly** the 99 bytes
`commitGuest` verifies. No adaptation, no re-encoding. The `pq.signature`
(4,627 bytes, base64 in the JSON) is what goes into `commitGuest`.

The guest address is explicit in `commitGuest(r, guest, ...)` and
`_requireSig` checks the **guest's** registered key, not `msg.sender` —
so the relayer CAN submit the commit on the guest's behalf
(`POST /api/commit/guest`, proven path: round 3 opened/finalized through it).

## Procedure

### 0. Preconditions (coordinator, in the user's Chrome)

1. QoreX extension installed (0.4.5+; `signArbitrary` needs 0.4.0+).
   Check: `window.qorex?.native?.capabilities` includes `signArbitrary`.
2. **Switch QoreX to testnet.** A dApp cannot switch the network — the
   user does it in the wallet: extension → Developer mode (tap the version
   number at the bottom of the popup **seven times**) → **"Switch to
   testnet (diana)"**. A TESTNET banner must show on every screen.
   (The plan's "no testnet toggle" caveat is outdated: the switch exists,
   behind Developer mode. If it does not exist in the installed build,
   that IS the blocker — report it, do not work around it silently.)
3. The QoreX account that will be the guest must have its PQC key
   registered with proof-of-possession on `qorechain-diana`. QoreX
   registers the key with the account's first transaction
   (`signAndBroadcast` does it). If the account never transacted on
   Diana, `prepare` below fails with the exact blocker and the fix is:
   send one transaction from QoreX first, then re-run `prepare`.
4. The guest must be a **coin-60 (MetaMask-imported) account** if its EVM
   address is needed from `eth_requestAccounts`; the probe reads the EVM
   address from the EVM lane and the `qor1` address from `getKey`, and
   `prepare` verifies the EVM address has a PoP-true key on chain before
   anything is signed. If the two lanes disagree, stop and report.

### 1. Prepare (agent, CLI — no keys needed)

```sh
node ops/qorex-probe.mjs prepare --guest-evm 0x... --guest-qor1 qor1...
```

- Picks an open LIVE round with ≥ 30 commit blocks left, or opens one
  via the relay (`POST /api/open`).
- Checks `pqcKeyStatus(guest)` via the LIVE `PqLibHarness`
  (`0xd857910962c0731d7ca6f387f3165fb19d4534e3`): registered, algoId 1,
  possessionProven, 2,592-byte pk. **BLOCKER if not PoP-true** (see step 0.3).
- Generates a fresh one-use secret (rejection-sampled < P), computes
  `secretCommit` + `digestGuest` + the exact 66-char `data` string.
- Writes the secret to `~/workspace/user/files/qorex-probe-state.json`
  (mode 600, outside the repo, never printed, never committed) and the
  public half to `evidence/qorex-probe.json`.
- Prints the browser snippet with `DATA` filled in, and the commit-window
  deadline (block number + blocks left, ~1.5 s/block). **The signing must
  happen inside that window** — if it passes, re-run `prepare`.

### 2. Sign (coordinator, user's Chrome console, any https page)

Paste the snippet `prepare` printed (it is also below, with `DATA` to be
filled from the `prepare` output):

```js
const DATA = '0x...'; // <-- the 66-char digest string from prepare
const CHAIN = 'qorechain-diana';
const native = window.qorex?.native;
if (!native) throw new Error('QoreX not detected');
console.log('capabilities:', native.capabilities);
await native.enable(CHAIN); // throws if the wallet is not on Diana — that is the blocker
const key = await native.getKey(CHAIN);
console.log('qor1:', key.bech32Address, 'algo:', key.algo, 'pubkey:', JSON.stringify(key));
const evm = window.qorex.evm;
const [evmAddr] = await evm.request({ method: 'eth_requestAccounts' });
console.log('evm:', evmAddr);
const sig = await native.signArbitrary(CHAIN, key.bech32Address, DATA);
console.log('SIGNATURE_JSON=' + JSON.stringify(sig));
```

- The approval sheet shows the whole message (the 66-char hex string).
  The user approves once. A refusal throws code `4001` — a normal outcome,
  re-try, not a fault.
- Optional wallet-side cross-check in the same console:
  `await native.verifyArbitrary(CHAIN, key.bech32Address, DATA, sig)`
  (must be `true`).
- Copy the whole `SIGNATURE_JSON={...}` line. **Do not edit it.**
  Expected shape: `signatureType "ml-dsa-87-hybrid"`, `pq.algorithmId 1`,
  `pq.signature` base64 decoding to **4,627 bytes**.

### 3. Verify + submit (agent, CLI)

```sh
node ops/qorex-probe.mjs submit --sig '<the SIGNATURE_JSON object>'
# or: node ops/qorex-probe.mjs submit --sig /path/to/sig.json
```

- Parses the JSON (accepts `pq.signature` base64; falls back to
  `pq_signature` / `pqSignature` / a bare 4,627-byte base64 or hex sig,
  and records which field was used).
- Best-effort classical cross-check: the secp pubkey must derive to the
  guest EVM address (warning only — the contract does not check it).
- Re-checks `keyStatus` (PoP still true), then calls the LIVE harness
  `verify(0x0A01, pk, sig, msgBytes)` (`eth_call`, no tx). **If it is not
  `true`, the script REFUSES to submit** and records the failure with the
  exact bytes tried — a `commitGuest` with that sig would revert.
- On `true`, POSTs `/api/commit/guest` (relayer submits `commitGuest`,
  waits for the receipt) and records **tx hash + block + gasUsed** in
  `evidence/qorex-probe.json`.
- `verify --sig ...` runs the verification only, without submitting.

### 4. Reveal (agent, CLI — after `commitEnd`)

```sh
node ops/qorex-probe.mjs reveal
```

- Submits the secret from the state file via `/api/reveal/guest`, so the
  round value includes the guest. Refuses before `commitEnd` (the API
  would 425) and after `revealEnd`. Records the reveal tx hash.
- After the reveal, the secret is public by design (it becomes part of
  the round value). The state file may then be deleted.
- **Known bug, fixed 2026-11-29 (not yet verified live):** `GAS_REVEAL`
  was 66,000 and a relayed `revealGuest` reverted out-of-gas with it
  (round 4 dry run, tx `0x550975df…`, gasUsed == limit). It is now
  300,000 in `backend/src/config.mjs` (and the guest-bot direct-reveal
  fallback in `keeper/guest-bot.mjs`). The first relayed reveal after the
  backend redeploys is the live verification of the fix — if `reveal`
  still reverts, fall back to the direct reveal below and report it.
- **Direct-reveal fallback:** the guest can reveal from its own account
  (needs gas + an EVM window; QoreX opens a per-transaction window on
  `eth_sendTransaction` approval). The call is
  `revealGuest(round, guest, secret)` on the LIVE core with a 300,000 gas
  limit. The probe script does not do this (it holds no guest key); the
  coordinator runs it from the browser or the guest's CLI.

### 5. Status

```sh
node ops/qorex-probe.mjs status
```

Live round status, key status, whether the `GuestCommitted` log is on
chain, commit/reveal tx hashes.

## Pass criteria (all must hold, all recorded in `evidence/qorex-probe.json`)

1. `keyStatus(guest)` PoP-true before signing (registered, algoId 1, pk
   2,592 B, possessionProven).
2. Harness `verify()` over the 99-byte commit message returns `true` for
   the extension's `pq.signature`.
3. `commitGuest` mined on LIVE with that signature — **tx hash recorded**
   (proof link `https://astragal-api.onrender.com/api/proof/tx/<evm-hash>` — the explorer cannot resolve an EVM hash; see evidence/proof-links/PROOF_LINKS.md).
4. `GuestCommitted` log present for the round; `revealGuest` mined.
5. Round value after finalize includes the guest contribution
   (recompute via `ops/recompute-round2.mjs`-style check, or the reverify
   run that covers the round).

## Blockers — report exactly, never waive silently

| Blocker | Meaning | Next step |
|---|---|---|
| `enable` throws "chain X does not match the active network Y" | Wallet is on mainnet, not Diana | User switches in QoreX (Developer mode → Switch to testnet). A dApp cannot do it. |
| No "Switch to testnet" in the installed build | The testnet switch does not exist live | **Gate cannot run.** Fallback is browser-held keys (Pattern C), labelled honestly — a different probe, approved separately. |
| `signArbitrary` absent from `capabilities` | Extension too old (< 0.4.0) | Update QoreX; re-run. |
| `4100 pqc-key-missing` | Account never transacted on Diana; no registered key | Send one tx from QoreX first (`signAndBroadcast` registers the key), re-run `prepare`. |
| `prepare` BLOCKER: key not PoP-true | Key registered but possession not proven, or wrong algo, or wrong pk length | Do not proceed. The account cannot be a guest until its key is PoP-true. |
| Harness `verify()` returns `false` | The extension did not sign the 99 commit bytes (wrong `data`, wrong chain id, or a different signing domain) | Do NOT submit. Record the exact `data` + `chainId` used and the sig's `pq` field; compare byte-for-byte with the `prepare` output. |
| `4001` | User refused / closed the window | Normal outcome. Re-try with the user. |
| EVM address from `eth_requestAccounts` has no PoP-true key, or lanes disagree | Coin-118 account with no EVM mapping, or a different account on each lane | Use a coin-60 (MetaMask-imported) QoreX account for the guest role, or report the lane mapping as the blocker. |

## Dry run (machinery test, 2026-11-29 — NOT the QoreX probe)

The submit machinery was tested end-to-end with a CLI-made signature
before the live browser session, so a script bug cannot waste the
coordinator's commit window. Evidence:
`evidence/qorex-probe-dryrun.json` (labelled dry run; the real probe
writes `evidence/qorex-probe.json`).

- `prepare` with the house guest (PoP-true) opened round 4 via the relay
  (tx `0x81a4f067…`, openBlock 10951490, commitEnd 10951590) and computed
  the 99-byte message correctly (verified byte-for-byte against the
  `qorechain-msg-v1|qorechain-diana|0x<digest>` construction).
- A CLI-made ML-DSA-87 signature over those 99 bytes (house guest key,
  `/tmp` signer, deleted after use) verified via the LIVE harness
  (`verify()` → `true`) and committed via `/api/commit/guest`:
  tx `0xc0dd35fc85954f248f595525d7ab155af74e394050885748784eb6a0cc07209a`,
  block 10951534, gasUsed 271,668. `GuestCommitted` log confirmed on chain.
- The relayed `reveal` FAILED out-of-gas (`GAS_REVEAL` 66,000, tx
  `0x550975df…`, gasUsed == limit) — the bug above. The commitment,
  window, and secret were all verified correct (on-chain commitment
  byte-identical to the recompute; secret < P; tx input decoded exactly).
  Round 4 therefore finalized without the guest value. The dry-run state
  file was deleted afterwards; the real probe starts clean.

**What the dry run does NOT prove:** that the QoreX extension produces a
signature over these bytes. That is exactly the gate, and only the live
browser step proves it.

- **Keeper: NO browser and NO QoreX.** Keeper KEM keys are registered by
  CLI only — QoreX refuses KEM registration from sites
  (`keeper/docs/FAQ.md`). Nothing in this probe changes that.
- **Anchor:** QoreX Pattern A for identity + bond via QoreX coin-60 EVM,
  or the keeper CLI. The anchor variant of this probe (commitAnchor with
  a QoreX-signed sig + bond value) is a separate run of the same shape;
  it is NOT covered by this guest probe.
- The probe spends relayer gas only (open + commit + reveal, ~0.05 QOR
  total at the measured rates). It does not spend the guest's funds: the
  guest pays nothing; the relayer pays gas. The guest secret is fresh,
  one-use, and public after reveal by design.
- Evidence file: `evidence/qorex-probe.json` (no secret — the state file
  holds it, mode 600, outside the repo).
