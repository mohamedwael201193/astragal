# Astragal Protocol Specification

**Version:** `astragal-spec-1`
**Status:** FROZEN (Phase 1 gate 1.G). Changes need a version bump, new vectors,
re-sync, and (if already deployed) a re-deployment.
**Chain:** QoreChain Diana testnet only, EVM chain id 9800. Test QOR has no value.
**Source:** Part III, Spec 2 of the build plan (`ASTRAGAL_BUILD_PLAN-95017011.md`),
copied verbatim except the changes listed in the changelog below.

## Changelog (spec-1 vs the plan's Spec 2)

- **J1-01 (review): evmnet everywhere.** §2.10 and §5.2 disagreed (evmnet vs
  the BLS12-381 beacon). Decision: **drand evmnet only**, in every reference — spec, proto,
  contracts, frontend `/verify` panel, README, video. The BLS12-381 beacon is
  never used.
- **DOCK 1 (review): A/B fault-pair control is genuinely independent.**
  §2.17 rewritten: the fault/control evidence is a PAIR of LIVE rounds (fault round +
  independent control round where the same anchor cooperates and reveals),
  plus a LAB-only secret-reuse byte check. The old three-arm recompute is
  kept only as a correctly-labelled recompute check, not as the
  counterfactual. See §2.17.
- **J1-02:** launch is operator-run on testnet and open to bond (4 TEAM
  seats, seat 5 free; internal status TEAM-HEAVY). The public wording and
  the computed status must agree everywhere (§2.16).
- **J1-03:** funding-trace failure classifies UNTRACED, never OUTSIDE (§2.16).
- **J1-04:** house guest enters at most one raffle entry; "TEAM entrants only
  so far" is disclosed when no OUTSIDE winner exists (§2.16, §3.7 raffle).
- **J1-05:** Mode C (on-chain drand mixing) ships only if probe P18 passes;
  otherwise it is absent, not half-shipped (§2.10).
- **Amendment 2026-11-29 (P4, live-verified by Builder 2, qoreseal 0.1.0):**
  sealing is **KEM-only (`mode: 'mlkem'`)**, not hybrid. There is no
  `sealToAddress` export in `@qorechain/qoreseal` 0.1.0; the real API is
  `seal({chainId, purpose, recipients: [{mlkemPublicKey}], plaintext, mode})`
  / `open({chainId, purpose, envelope, keys})` /
  `sealKeysFromSeed(seed32)`. Hybrid mode needs a recipient card (x25519 key)
  and the on-chain KEM registry publishes only the ML-KEM key
  (`resolveRecipient` throws `RECIPIENT_NEEDS_X25519` without a card), so
  anchors seal KEM-only. 160-byte plaintext → **1,848-byte envelope**
  (56 + 1,632 + 160), proven by a live seal/open roundtrip in
  `keeper/lib/seal.mjs`. `MAX_ENVELOPE_BYTES` (4,096) still covers it; no
  contract change needed (envelopes are opaque bytes on chain). If a keeper
  later publishes a recipient card, mode may switch to `'hybrid'` — that is
  a further amendment, not a silent change. ML-DSA-87 also proven live:
  pk 2,592 B, sig 4,627 B, verify true, deterministic.
- **Amendment 2026-11-29 (seat funder, Builder 1):** the seat-bond payer is
  recorded on chain. `KeeperRegistry.Seat` gains `funder` (`msg.sender` at
  `claimSeat`), `SeatClaimed` emits it, `seatInfo` returns it as the 7th
  value. Reason (§2.16): the funding trace only sees transfers TO the
  keeper, so a TEAM address paying the bond tx directly would escape the
  TEAM-FUNDED label; the recorded funder closes that hole and makes "who
  paid for each seat" auditable from chain state (the seat table the
  classifier reads). No digest changes (the funder is the submitter, not a
  signed field); the ABI changes, so this lands before the ABI freeze
  (gate 2.G).
- **Amendment 2026-11-29 (P7, Builder 1):** Diana enforces the contract-size
  limit at execution (proven: a 29,032 B filler reverted twice with explicit
  gas, 7M and 8M, consuming the full limit; see `docs/PROBES.md` P7). The
  monolithic core was 28,793 B and cannot deploy, so it is split:
  `Astragal` (round engine + funds + claimables) + `AstragalSettlement`
  (bond settlement; the core's `settleAnchor` forwards to it and emits
  `BondSettled`, so the event emitter and the external settle behaviour are
  unchanged) + linked libraries `Shamir` and `PqLib` (their functions are
  now `public`, called by DELEGATECALL). Deploy order is registry,
  settlement (with the core's predicted address), core (with the
  settlement's address) — the core never deploys the settlement itself,
  because that would embed its init code in the core's runtime and defeat
  the split. After the split the core is 26,445 B, still 1,869 B over the
  limit: the read-only views move out next (separate views contract). No
  protocol-semantics change (the settlement decision is byte-identical to
  the monolithic `settleAnchor`, proven by the unchanged 107-test suite);
  the ABI changes, so this lands before the ABI freeze (gate 2.G).
- **Amendment 2026-11-29 (P7 part 2, Builder 1):** the views moved out.
  `AstragalViews` holds ALL read-only views + digests (Spec 3.2, 3.6) and
  reads the core through the core's `viewSlot(bytes32)` raw-slot reader plus
  the core's public immutable getters. The core is now **21,972 B** — 2,604 B
  under the 24,576 B limit (the views were 4,473 B, not ~2,500 B);
  `AstragalViews` itself is 8,885 B. The core's storage layout the views
  rely on is FROZEN (slots 0 `_rounds`, 1 `_anchors`, 2 `_anchorAtIndex`,
  3 `_guestCommits`, 4 `_guestRevealed`, 5 `_postedShares`, 6 `_claimable`,
  7 `_lastRound`, 8 `_lastOpen`, 9 `_locked`; struct packing in
  `AstragalViews.sol`) — changing it breaks the views and needs a spec
  version bump. Views behaviour is byte-identical to the removed core
  views (same inputs, outputs, reverts; digests bind the CORE address and
  `ANCHOR_BOND`), proven by the 115-test suite (107 + 8 new `Views.t.sol`
  tests, incl. a layout test that fails first on any drift) plus realcrypto
  4/4 and live-Diana 4/4. Deploy order is now registry, settlement, core,
  views, then Router/Raffle/consumers/Sponsor (Router takes the core
  address for `openRound` + the views address for reads; Raffle, Dice and
  CoinFlip take the views address). ABI changes again (new `settlement`
  `Params` field, `settleRead`/`settleApply`, settlement's own ABI,
  `viewSlot`, `AstragalViews` ABI, Router `CORE`+`VIEWS` instead of
  `BEACON`), so this also lands before the ABI freeze (gate 2.G).
- **Fix 2026-11-29 (Builder 1, found by the views split):**
  `ExampleCoinFlip.settleFlip` used the RAW round value while its NatSpec
  and its test both specify `derive(round, this, flipId)` bit 0 — so two
  flips on the same round always agreed. It now settles from
  `_requireStrongDerived` (new `AstragalConsumerBase` helper: strong check
  + `derive`). The old test passed only by a 1-bit coincidence for the old
  coinflip deployment address; the views deployment shifted that address by
  one nonce and exposed it.
- **Gate 2.G ABI FREEZE 2026-11-29 (Builder 1):** the ABI is frozen at
  source commit `6a35229` (solc 0.8.28, optimizer 200 runs, cancun).
  `contracts/abi/*.json` (12 contracts/libraries) + `contracts/abi/FREEZE.json`
  (sha256 per ABI, deployed-bytecode keccak, runtime sizes) are the canonical
  export; `contracts/script/export-abi.mjs --check` fails on drift and
  `scripts/sync-abi.mjs` copies the JSONs to `frontend/src/abi`,
  `backend/src/abi`, `keeper/lib/abi`. Any ABI change from here needs a new
  SPEC.md version, new vectors, re-sync and (if already deployed) a
  re-deployment. Core ABI sha256 `5f88d551fd657096…`, Views `1d6b05bf7e4ae2da…`,
  Registry `1e09d1c0ee740a10…` (full hashes in FREEZE.json).

Terminology: MUST/SHOULD as in RFC 2119.

---

## 2.1 Goals and honest non-goals

Goals: (G1) a public 32-byte value per round readable on chain; (G2)
unpredictable until the final reveal if at least one **anchor** (bonded
dealer) is honest and fewer than `T` keepers collude; (G3) an anchor that
commits and then withholds cannot change the output unless it provably
forfeits its bond (and, in the keeper-collusion case, also at least `A-T+1`
keepers forfeit theirs); (G4) every step is verifiable by anyone from public
chain data; (G5) every authenticated action is an ML-DSA-87 signature by a
PoP-proven registered key.

Non-goals, stated in README and THREAT_MODEL (do not hide them):
- It does **not** make bias impossible: it **prices** it (one bond per biased
  bit) and makes honest failures bias-free. This is the same class as bonded
  RANDAO plus a threshold fallback, not a PVSS with public verifiability of
  ciphertexts (ML-KEM gives none; see 2.7).
- ML-KEM here protects shares against an adversary with a quantum computer
  **at round time** (to decrypt shares early). It is **not** a
  harvest-now-decrypt-later defence: every secret becomes public minutes
  later. Say it first; a strict PQ juror will test exactly this.
- Testnet bonds are testnet QOR; "economic security" is a mechanism
  demonstration, not a dollar claim.
- Guests (unbonded, phone, one-tap) add entropy and participation; they are
  **not** part of the bias-resistance argument (2.13).

## 2.2 Roles

| Role | Needs | Does | Bond |
|---|---|---|---|
| **Guest** (contributor, light) | ML-DSA-87 key with PoP (`possessionProven=true`), algo id 1. No KEM key, no QOR (sponsor pays registration fee, relayer pays gas). | `commitGuest` (signed), later `revealGuest` (preimage, no signature) | none |
| **Anchor** (contributor, bonded dealer) | PoP key + QOR for the bond. Seals Shamir shares to the keeper committee. | `commitAnchor` (signed, payable bond, carries sealed envelopes), later `revealAnchor` | `ANCHOR_BOND` |
| **Keeper** (committee seat holder, `N` seats) | PoP key, **registered ML-KEM-1024 key** (registered by CLI, never by a web page), a seat. | decrypts its envelopes, `ack`s anchors whose share matches the on-chain share commitment, `postShare` when an anchor aborts | `KEEPER_BOND` |
| **Relayer** (infra) | one secp256k1 key in Vercel; EVM window scoped to Astragal contracts | submits signed requests, pays gas | none; can censor/delay, cannot forge (2.12) |
| **Driver** | any account | `openRound`, `closeAcks`, `finalize`, `settleAnchor` are permissionless; we run a GitHub Actions driver, anyone may call | none |
| **Consumer** | a contract or dApp | reads `randomness(round)` | none |

Why keepers are a committee and not "all other contributors": sealing a share
to every contributor is O(N^2) ciphertexts of ~1.7 KB, needs a KEM key from
every phone, and QoreX will not register a KEM key from a web page. A fixed
committee of `N=5` keepers gives O(N) envelopes per anchor (about 8.5 KB)
and a small, nameable, slashable set.

## 2.3 Parameters (constructor immutables; two deployments LIVE and LAB)

| Name | LIVE | LAB | Meaning |
|---|---|---|---|
| `N` | 5 | 5 | keeper seats |
| `T` | 3 | 3 | Shamir threshold (any `T` shares reconstruct; `T-1` learn nothing) |
| `A` | 4 | 4 | acks needed to certify an anchor (`T <= A <= N`); tolerates `A-T = 1` withholding keeper |
| `COMMIT_BLOCKS` | 100 (~2.4 min) | 12 | commit window |
| `ACK_BLOCKS` | 60 | 8 | ack + guest-reveal window (LIVE 60 blocks, about 86 s) |
| `REVEAL_BLOCKS` | 30 | 8 | anchor-reveal window |
| `RECON_BLOCKS` | 40 | 8 | keeper reconstruction window |
| `OPEN_GAP` | 30 | 4 | min blocks between two `openRound` |
| `EPOCH_BLOCKS` | 2400 (~57 min) | 300 | committee epoch (see 2.5.3) |
| `ANCHOR_BOND` | 0.2 QOR | 0.02 QOR | |
| `KEEPER_BOND` | 1 QOR | 0.1 QOR | |
| `KEEPER_SLASH` | 0.5 QOR | 0.05 QOR | per withholding acker when reconstruction fails |
| `RECON_PENALTY_BPS` | 1000 (10%) | 1000 | anchor penalty when reconstruction was needed and succeeded |
| `SETTLER_BPS` | 1000 (10%) | 1000 | share of a forfeit paid to the settler; rest burned |
| `MAX_ANCHORS` | 8 | 8 | per round (bitmask fits `uint8`) |
| `MAX_GUESTS` | 64 | 16 | per round |
| `MAX_ENVELOPE_BYTES` | 4096 | 4096 | per sealed envelope |
| `P` | `2^256 - 189` | same | Shamir field prime (largest 256-bit prime) |

Block time is about 1.43 s. **Never use `block.timestamp` in logic; all windows
are block numbers.** Total round length `L = COMMIT+ACK+REVEAL+RECON` = 230
blocks LIVE (~5.5 min), 36 LAB (~51 s). Typical latency (no abort): commit
window + ACK + REVEAL = 190 blocks (~4.5 min) because `finalize` may run as
soon as the reveal window ends when nothing is pending reconstruction (2.5.2
step 9).

## 2.4 Cryptographic objects and exact byte formats

All hashes are `keccak256` over Solidity `abi.encode` of the listed fields
(the TS library `packages/proto` uses viem `encodeAbiParameters` and MUST
produce identical bytes; cross-language vectors in 4.4). `chainid` is
`block.chainid` (9800), `this` is the contract address.

Domain tags are `keccak256` of these ASCII strings (constants in `Domains.sol`):

```
ASTRAGAL_SECRET_V1, ASTRAGAL_SHARE_V1, ASTRAGAL_COEF_V1, ASTRAGAL_TERM_V1, ASTRAGAL_OUT_V1, ASTRAGAL_DERIVE_V1,
ASTRAGAL_GUEST_COMMIT_V1, ASTRAGAL_ANCHOR_COMMIT_V1, ASTRAGAL_ACK_V1, ASTRAGAL_SEAT_CLAIM_V1, ASTRAGAL_SEAT_LEAVE_V1,
ASTRAGAL_RAFFLE_ENTRY_V1, ASTRAGAL_DICE_PLAY_V1, ASTRAGAL_MIX_V1
ASTRAGAL_SPONSOR_V1 is an off-chain classical proof string for the relayer API only, not a contract domain
```

| Object | Definition |
|---|---|
| secret `s` | uniform in `[0,P)`; client draws 32 bytes from `crypto.getRandomValues`, mixes in user "touch jitter" bytes through SHA-256 (never replaces CSPRNG output), rejection-samples `< P` |
| `secretCommit` | `keccak256(abi.encode(DOM_SECRET, chainid, this, round, dealer, s))` |
| polynomial | `f(x) = s + a_1 x + ... + a_{T-1} x^{T-1} mod P`; `a_i = uint256(keccak256(abi.encode(DOM_COEF, seed, uint8(i)))) mod P` where `seed` is 32 random bytes **independent of s** (the client stores `(s, seed)`; losing `seed` only forces the keeper-reconstruction path) |
| share of seat `j` (`j=1..N`) | `y_j = f(j) mod P` |
| `shareCommit_j` | `keccak256(abi.encode(DOM_SHARE, chainid, this, round, dealer, uint8(j), y_j))` |
| `sharesRoot` | `keccak256(abi.encodePacked(shareCommit_1, ..., shareCommit_N))` |
| envelope plaintext for seat `j` | `abi.encode(uint8(1), round, dealer, uint8(j), y_j)` (160 bytes) |
| envelope | `@qorechain/qoreseal` `seal({chainId: "qorechain-diana", purpose: "astragal-share-v1", recipients: [{mlkemPublicKey}], plaintext, mode: "mlkem"})` to the seat keeper's **registered** ML-KEM-1024 key (KEM-only, P4 amendment 2026-11-29 — no `sealToAddress` export exists; hybrid needs a recipient card the chain registry does not publish). Size is `56 + 1,632 + plaintext`: the 160-byte plaintext seals to a **1,848-byte** envelope. One envelope per seat, not one multi-recipient envelope, so each keeper fetches only its own |
| `envelopesRoot` | `keccak256(abi.encodePacked(keccak256(env_1), ..., keccak256(env_N)))`, with `keccak256("")` for an empty seat |
| term of a contributor | `keccak256(abi.encode(DOM_TERM, round, dealer, s))` |
| `acc` | XOR of the terms of every **included** contributor (order independent, so no sorting and no ordering games) |
| round `value` | `keccak256(abi.encode(DOM_OUT, chainid, this, round, acc, uint8 anchorsIncluded, uint16 guestsIncluded))` |
| consumer value | `derive(round, consumer, salt) = keccak256(abi.encode(DOM_DERIVE, value, consumer, salt))` (separates consumers and uses within a consumer) |

**Signed messages.** Every authenticated action is an ML-DSA-87 signature over the QoreSign byte string

```
"qorechain-msg-v1|qorechain-diana|0x" + lowercase 64-hex(digest)        (ASCII, 99 bytes: 17 + 15 + 1 + 66, identical to PqcLib.pqMessage)
```

where `digest` is the keccak below. Signature 4,627 bytes, public key 2,592 bytes.

```
guestDigest   = keccak256(abi.encode(DOM_GUEST_COMMIT,  chainid, this, round, guest,  secretCommit, deadline))
anchorDigest  = keccak256(abi.encode(DOM_ANCHOR_COMMIT, chainid, this, round, anchor, secretCommit, sharesRoot,
                                     envelopesRoot, refundTo, ANCHOR_BOND, deadline))
ackDigest     = keccak256(abi.encode(DOM_ACK,           chainid, this, round, uint8 seat, keeper, uint8 anchorMask, deadline))
seatClaimDig  = keccak256(abi.encode(DOM_SEAT_CLAIM,    chainid, registry, uint8 seat, keeper, kemKeyHash, refundTo, nonce, deadline))
seatLeaveDig  = keccak256(abi.encode(DOM_SEAT_LEAVE,    chainid, registry, uint8 seat, keeper, nonce, deadline))
```

`deadline` is a **block number** (`block.number <= deadline` else `Expired`).
Domain separation + round + contract + chain id make a signature unusable
across rounds, contracts, instances (LIVE vs LAB) and message kinds. The
anchor digest binds `envelopesRoot`, so the dealer is provably the author of
exactly those ciphertext bytes (attribution of garbage envelopes, off-chain
evidence).

PQ discipline in code (non-negotiable, `PqLib.sol`): precompile addresses are
**constructor immutables** (`VERIFY_PC`, `KEYS_PC`, non-zero and distinct) so
tests inject mocks and deployments pass the lowercase literals
`0x0000000000000000000000000000000000000a01` and `...0a02`; additionally a pure
function `precompiles()` returns the two lowercase literals so the compiled
runtime code contains them as `PUSH20` (probe P17). Length checks `pk == 2592`,
`sig == 4627` before any precompile call. `keyStatus` decoded as the full
4-tuple `(bool registered, uint8 algoId, bytes pubkey, bool possessionProven)`
with the canonical ABI layout enforced by hand (offset `0x80`, exact total
length). Accept only `registered && algoId == 1 && possessionProven &&
pubkey.length == 2592`. Both `staticcall`s are fail-closed: failure, short
data or any doubt gives `false`/`KeyUnavailable`, never a pass.

## 2.5 Round lifecycle

### 2.5.1 Phases (block numbers; `o = openBlock`)

```
o ................ commitEnd = o + COMMIT ........ ackEnd = commitEnd + ACK ...... revealEnd = ackEnd + REVEAL ...... reconEnd = revealEnd + RECON
|   COMMIT         |          ACK / GUEST-REVEAL    |        ANCHOR-REVEAL           |        RECONSTRUCT          |  (settle any time after)
 commitGuest        ack (keepers)                    revealAnchor (certified only)    postShare, reconstruct
 commitAnchor       revealGuest                                                       finalize (early or here)
```

Ordering is the core anti-bias device and is enforced by block ranges, not by
trust: **guests reveal in `[commitEnd, ackEnd)`, anchors reveal in `[ackEnd,
revealEnd)`**. A guest therefore decides whether to reveal while every anchor
secret is still hidden (2.13.2).

| Function | Allowed window | Authenticated by |
|---|---|---|
| `openRound` | any time `block >= lastOpen + OPEN_GAP` and `block + L <= epochEnd` | nobody (permissionless) |
| `commitGuest`, `commitAnchor` | `[o, commitEnd)` | ML-DSA-87 signature of the dealer |
| `ack` | `[commitEnd, ackEnd)` | ML-DSA-87 signature of the seat keeper, or `msg.sender == keeper` |
| `revealGuest` | `[commitEnd, ackEnd)` | preimage of `secretCommit` |
| `closeAcks` (also run lazily) | `>= ackEnd` | nobody |
| `revealAnchor` | `[ackEnd, revealEnd)`, anchor certified | preimage of `secretCommit` + dealing check |
| `postShare` | `[revealEnd, reconEnd)`, anchor certified and unrevealed | share hash matches `shareCommit_j` |
| `reconstruct` | `[revealEnd, reconEnd)` | interpolation relation + preimage check |
| `finalize` | `>= revealEnd` and nothing pending, or `>= reconEnd` | nobody |
| `settleAnchor` | `>= reconEnd` or round finalized and anchor resolved | nobody |

### 2.5.2 Sequence per phase

1. **Open.** Anyone calls `openRound()`. The contract takes `epoch =
   registry.epochOf(block.number)`, calls `registry.freeze(epoch)`
   (idempotent; snapshots the occupied seats, reverts `CommitteeNotReady` if
   fewer than `A` seats are occupied), assigns `round = ++lastRound`, stores
   `openBlock`, `epoch`.
2. **Guest commit.** Phone: derive `s`, compute `secretCommit`, sign
   `guestDigest`, POST to relayer; relayer calls `commitGuest(round, guest,
   secretCommit, deadline, sig)`. Contract: window, `guestCount < MAX_GUESTS`,
   no earlier commit by this guest, `requireSig(guest, guestDigest, sig)`.
   Stores `secretCommit`. Emits `GuestCommitted`.
3. **Anchor commit** (CLI or advanced web): anchor builds `(s, seed)`,
   `y_1..y_N`, `shareCommit_j`, `sharesRoot`; fetches the keeper KEM keys
   (REST `/qorechain/pqc/v1/kem/<qor1>`; the client MUST check
   `keccak256(pk_kem) == seat.kemKeyHash` pinned on chain at seat claim, else
   abort); seals one envelope per occupied seat; computes `envelopesRoot`;
   signs `anchorDigest`; submits `commitAnchor{value: ANCHOR_BOND}(round,
   anchor, secretCommit, shareCommits[N], envelopesRoot, refundTo, deadline,
   sig, envelopes[N])` (directly with its own window, or relayed: the relayer
   sends the value and `refundTo` is signed by the anchor, so refunds go where
   the anchor chose). Contract: window, `msg.value == ANCHOR_BOND`,
   `anchorCount < MAX_ANCHORS`, `keccak(packed shareCommits) == sharesRoot` is
   **computed** (the root is not trusted), each occupied seat has a non-empty
   envelope `<= MAX_ENVELOPE_BYTES` and empty seats an empty one,
   `keccak(packed hashes) == envelopesRoot`, signature. Stores
   `{secretCommit, sharesRoot, refundTo, bond, index}`. Emits
   `AnchorCommitted(round, anchor, index, secretCommit, sharesRoot,
   envelopesRoot, refundTo, shareCommits[])` and one `EnvelopeSealed(round,
   anchor, seat, envelope)` per seat. **The ciphertexts live in event logs**:
   availability comes from the chain itself, no trust in the relayer, about
   2 KB per seat (probe P5 measures log limits; fallback in P5).
4. **Ack.** After `commitEnd` each keeper daemon reads its envelope for every
   anchor of the round, decrypts, checks that the plaintext equals `(1,
   round, anchor, seat)` and that `keccak256(abi.encode(DOM_SHARE, chainid,
   this, round, anchor, seat, y)) == shareCommit_seat` (from the
   `AnchorCommitted` event), then signs `ackDigest` with `anchorMask` = bit
   `i` set for every anchor index `i` it verified, and submits `ack(round,
   seat, mask, deadline, sig)` (itself, or via the relayer). Contract: window,
   seat's keeper from the epoch snapshot, `ackSeats` bit not yet set, `mask`
   only over existing anchors, signature unless `msg.sender == keeper`; sets
   `anchor.ackedMask |= 1<<(seat-1)` for each masked anchor. **Semantics of an
   ack: "I hold a share that matches the dealer's on-chain commitment."** It
   is a signed statement; failing to honour it later is slashable (2.8).
5. **Close acks.** At/after `ackEnd` `closeAcks(round)` (or the first call of
   any later function, lazily) iterates the anchors once (at most 8):
   certified iff `popcount(ackedMask) >= A`. Sets `state = Certified |
   Uncertified`, `unresolved = #certified` and emits `AcksClosed(round,
   certifiedMask, unresolved)`. **Uncertified anchors are excluded and may
   NOT reveal** (otherwise "uncertified + optional reveal + refunded bond"
   would be a free last-revealer bit); their bond is refunded in full at
   settle.
6. **Guest reveal** (window `[commitEnd, ackEnd)`): anyone with `(guest, s)`
   calls `revealGuest(round, guest, s)`; the contract checks `s`'s commitment,
   sets revealed, `acc ^= term`, `guestsIncluded++`. No signature: the preimage
   authenticates, and a copy-cat posting the same data changes nothing. A
   guest that does not reveal is simply dropped (no penalty, no bond).
7. **Anchor reveal** (`[ackEnd, revealEnd)`): `revealAnchor(round, anchor, s,
   seed, shareCommits[])`. Contract: certified and still `Committed`, `s < P`,
   `keccak(packed shareCommits) == sharesRoot`, `secretCommit` matches,
   **recomputes `y_j = f(j)` for all `j in 1..N` and every `shareCommit_j`; any
   mismatch reverts `InconsistentDealing`.** So an accepted reveal certifies
   that the whole dealing was consistent, in the same transaction. Then `acc ^=
   term`, `anchorsIncluded++`, `unresolved--`, state `Revealed`.
8. **Reconstruction** (`[revealEnd, reconEnd)`, only for certified anchors
   still unrevealed): each keeper that acked (and anyone holding a valid share)
   calls `postShare(round, anchor, seat, y, shareCommits[])`; the contract
   checks the root and `shareCommit_seat == hash(y)` and stores `y`, sets
   `postedMask` bit. Once `>= T` shares are posted anyone calls
   `reconstruct(round, anchor, seats[T], sClaim, shareCommits[])`: contract
   checks `seats` strictly increasing and posted, then the **linear relation**
   `sClaim * D == sum_i y_i * num_i * sign_i * (D/|den_i|) (mod P)` where
   `num_i = prod_{j != i} x_j`, `den_i = prod_{j != i} (x_j - x_i)`,
   `D = prod_i |den_i|` (all small integers, so no modular inverse is needed
   on chain; `Shamir.sol`). The relation pins `sClaim` to the true
   interpolation at 0. Then:
   - if `keccak(DOM_SECRET ...sClaim) == secretCommit`: state `Reconstructed`,
     the secret is included exactly as if revealed, `unresolved--`;
   - else: **dealing fraud is proven on chain** (the dealer's own committed
     share hashes interpolate to a value that is not the preimage of its own
     `secretCommit`): state `Fraud`, `unresolved--`, bond forfeited at settle.
9. **Finalize.** `finalize(round)`: if `block >= revealEnd && unresolved == 0`
   or `block >= reconEnd`: runs `closeAcks` lazily if needed; if
   `anchorsIncluded + guestsIncluded == 0` status `Failed` (event
   `RoundFailed`), else status `Finalized`, `value` computed (2.4).
   Finalization never waits for `settleAnchor`.
10. **Settle.** `settleAnchor(round, anchor)` pays or slashes (2.8).
    Permissionless; the driver calls it for every anchor.

### 2.5.3 Committee epochs (rotation without breaking in-flight rounds)

`KeeperRegistry` has `N` seats. A seat is `{keeper, kemKeyHash, refundTo,
bond, activeFromEpoch, leaveEpoch}`. `epochOf(b) = (b - GENESIS) /
EPOCH_BLOCKS`. `claimSeat` (keeper-signed, payable `KEEPER_BOND`) on an empty
seat sets `activeFromEpoch = frozen[e] ? e+1 : e`. `leaveSeat`
(keeper-signed) sets `leaveEpoch = e+1`; the keeper stays in epoch `e` and
earlier snapshots; the bond is withdrawable from epoch `leaveEpoch+1` (one
full epoch cooldown, so every round of epoch `e` can be settled and slashed
first). `freeze(epoch)` stores `(keeper, kemKeyHash)` per seat for that epoch.
**A round may only open if it ends before its epoch ends** (`block + L <=
epochEnd`), so the committee never changes during a round; the UI shows
"committee rotation, next round opens in X" when blocked (at most `L` blocks
per epoch).

### 2.5.4 Failure and liveness summary

| Event | Result |
|---|---|
| Nobody opens a round | nothing happens; rounds are demand-driven plus a published schedule (2.12) |
| Anchor offline after commit | reconstructed from `T` keeper shares; anchor pays `RECON_PENALTY_BPS` of bond; output unchanged |
| Anchor deals inconsistent shares | cannot reveal (reverts); reconstruct proves fraud; excluded; bond forfeited |
| `>= A-T+1` ackers withhold shares | reconstruct impossible; the anchor's secret is excluded; anchor bond forfeited **and** each withholding acker slashed `KEEPER_SLASH` |
| `>= N-A+1` keepers refuse to ack | honest anchors are excluded (censorship, not bias, not disclosure); bonds refunded; visible on chain (ack bitmaps) |
| Zero contributors included | `Failed`; consumers refund/skip |
| Relayer down | clients fall back to self-relay (own scoped window); keepers and driver can submit their own txs |

## 2.6 Where things live

| Data | Location | Size / note |
|---|---|---|
| commits, acks, bonds, shares posted, value | contract storage | per anchor 4 slots, per guest 1 slot; `acc` accumulated incrementally so `finalize` is O(1) |
| sealed envelopes | **event logs** (`EnvelopeSealed`) | 1,848 B per seat, ~9.2 KB per anchor commit tx + 4.6 KB signature; far below the 64 KB gateway limit; fallback if logs cap out: per-seat `emit` already minimal, else post envelope hash only and publish bytes at `GET /api/envelopes` (P5) |
| `shareCommits[]` | event `AnchorCommitted`; re-supplied in calldata to `revealAnchor/postShare/reconstruct` and checked against `sharesRoot` | avoids 5 SSTOREs per anchor |
| plaintext shares | only inside envelopes, then in `SharePosted` events when reconstruction is needed | |
| client secrets `(s, seed)` | the contributor's browser IndexedDB / CLI file only | never sent to the relayer before the reveal window |
| receipts | `astragal-receipt-v1` JSON exported by the Verify screen, plus `evidence/` in the repo | |

## 2.7 The hard problem: verifiable dealing and exactly what we guarantee

ML-KEM decapsulation has implicit rejection and the EVM has no KEM precompile,
so **a keeper cannot prove on chain that a ciphertext was garbage**, and the
contract cannot check that an envelope decrypts to the committed share.
Pretending otherwise would make "unbiasable" false. The design therefore does
**not** try to verify ciphertexts. It makes everything that matters checkable
through hashes the dealer itself published, and prices the rest:

1. **Share commitments are public hashes** (`shareCommit_j`) in the signed
   commit. Whoever holds `y_j` can prove it matches on chain (`postShare`);
   nobody can post a wrong share.
2. **Certification by acks.** A dealing counts only if `A` keepers each attest
   (signed, slashable) that *their decrypted share matches its commitment*. A
   dealer that sealed garbage to more than `N-A` keepers is simply not
   certified: excluded, bond refunded, no bias (it could not reveal anyway).
3. **Reveal verifies the whole dealing in the same transaction** (recompute
   all `y_j` and all commitments from `(s, seed)`). A consistent dealer can
   always reveal; an inconsistent one can never reveal.
4. **Reconstruction is hash-checked and its failure is attributable.** If a
   certified anchor is silent, `T` posted shares interpolate (relation
   checked on chain). Interpolation equal to the committed secret: included.
   Interpolation different: provable fraud by the dealer. Interpolation
   impossible because `>= A-T+1` ackers did not post: each of them signed "I
   hold it" and is slashed.
5. **The unavoidable residue, stated plainly:** an adversary that controls an
   anchor **and** deals inconsistent shares **and** has been certified
   (inconsistency is invisible to ack checks, which test one share each) can
   choose to be included (cannot: reveal reverts) or excluded (aborts,
   forfeits the bond). So each bias bit costs one anchor bond, exactly as in
   bonded RANDAO; the threshold layer gives (a) free liveness for honest
   failures, (b) attribution and slashing for every dishonest abort, (c) a
   bound `bias bits <= number of anchors the adversary controls`. We do not
   claim zero bias; the README says "priced, not eliminated".
6. **Not used, and why:** Feldman/Pedersen VSS (needs discrete-log groups,
   not post-quantum); bivariate/BGW VSS (needs `N >= 3T+1` and an interactive
   complaint phase, too heavy for the time box); cut-and-choose with `K`
   sharings (1/K residual soundness and `K x` the data). Listed in
   KNOWN_ISSUES as future work. Related literature (batched hash-based VSS,
   "Silk", IACR ePrint 2026/2021) exists; our novelty is a working, deployed
   instance on QoreChain, not a new primitive. Say so in the README.

## 2.8 Bonds and slashing (exact accounting at `settleAnchor`)

Let `b = bond`. Outcomes by anchor state at settle:

| State | Bond result |
|---|---|
| `Uncertified` (not enough acks), or round `Failed` before reveals | refund `b` to `refundTo` |
| `Revealed` | refund `b` |
| `Reconstructed` | refund `b - penalty`, `penalty = b * RECON_PENALTY_BPS / 10000`, credited to `claimable[seat.refundTo]` of keepers that posted a valid share, equally; remainder (rounding) burned |
| `Fraud` (proven inconsistent dealing) | forfeit all: `SETTLER_BPS` to the settler's `claimable`, rest burned to `0x000000000000000000000000000000000000dEaD` |
| certified, never revealed, reconstruction failed (`postedMask` < `T` at `reconEnd`) | forfeit all (same split); **and** every seat in `ackedMask` that is not in `postedMask` is slashed `KEEPER_SLASH` through `registry.slash(epoch, seat, amount, settler)` (same split) |

The settler bounty is deliberately small (10%) so that an attacker who
forfeits its own bond and settles it itself still loses 90%. Non-posters are
**not** slashed when reconstruction succeeded from other keepers (no grief by
timing). Payouts use pull (`claimable`, `withdraw()`), all state written
before any external call, a reentrancy lock on every payable/external-call
function.

## 2.9 Output derivation

`value = keccak256(abi.encode(DOM_OUT, chainid, this, round, acc, anchorsIncluded, guestsIncluded))`, `acc = XOR over included of keccak256(abi.encode(DOM_TERM, round, dealer, secret))`. Properties: order independent (no sort, no ordering game), each term bound to the dealer address and round, a single honest term with a hidden uniform secret makes `acc` uniform (random-oracle model). **No block field is used anywhere** (not `blockhash`, `prevrandao`, `timestamp`, `coinbase`).

`isStrong(round)` is true iff `anchorsIncluded >= 1`; consumers that need the bias-resistance claim MUST require it (guest-only rounds are entropy only). The README and UI show `anchorsIncluded`, `guestsIncluded`, and how many of the anchors/keepers are labelled TEAM vs OUTSIDE (labels come from `ops/accounts.json`, committed, so anyone can audit them).

## 2.10 Drand mixing: off-chain (Mode B) and optional on-chain (Mode C); honest about quantum

**drand evmnet only (J1-01). Quicknet is never used.**

- **Mode A (default, pure post-quantum hash design):** `randomness(round)` as above. Everything the core claims is about Mode A.
- **Mode B (optional, computed off chain, labelled CLASSICAL on every screen):** `mixed = sha256(value || drandRandomness(R))` where `R` is a drand **evmnet** round published after the round's reveal window (the keeper receipt stores `R`). The `/verify` panel fetches the round from `https://api.drand.sh/v2/beacons/evmnet/rounds/<R>` and checks it on chain-free math or by the Mode C contract.
- **Mode C (optional, on chain, CLASSICAL; contract `AstragalDrandMix`, gated by probe P18):** drand **evmnet** (`bls-bn254-unchained-on-g1`, period 3 s, genesis `1727521075`, chain hash `04f1e9062b8a81f848fded9c12306733282b2727ecced50032187751166ec8c3`, fetch `https://api.drand.sh/v2/beacons/evmnet/info` and compare the public key byte for byte with the constant before compiling). BN254 pairing verification **works on Diana** (an earlier provider hash-chain contract tx `0x342a9903...8697`, 130,000 gas; our own P18 repeats it). Verification code is the MIT-licensed `randa-mu` BLS library, copied unmodified with its license from `github.com/randa-mu/bls-solidity` (and cross-checked against another public copy of the library, which is the version proven on Diana), with credit in the README. Flow:
  1. `request(round)`: requires `BEACON.status(round) == Finalized` and no earlier request; stores `drandRound = roundAt(block.timestamp) + DRAND_LEAD` with `DRAND_LEAD = 3` (so the chosen drand round is at least 6 s in the future of the call; a tx can land up to about 2 s after its block stamp and drand publishes 0.3-0.9 s after a round's time, so the margin is safe).
  2. `deliver(round, sig)`: anyone submits drand's 64-byte signature for `drandRound`; the contract verifies it (on-curve check first: an off-curve point makes the precompile burn all forwarded gas) and stores `mixed[round] = keccak256(abi.encode(DOM_MIX, chainid, this, round, value, sha256(sig)))`.
  3. `mixedRandomness(round) returns (bytes32, bool ready)`. Never reverts.
  **Why this is sound.** The last-revealer abort decision happens before `finalize`; `drandRound` is fixed after `finalize` and lies in the future of that moment, so an adversary choosing between two outcomes `v0`/`v1` cannot evaluate either mixed output (the drand signature does not exist yet). Calling `request` later changes only which still-future round is used. Using `block.timestamp` here is the only use in the system and only selects a future round; the core contracts never read it. **What it does not give:** if a quantum adversary solves one discrete log on drand's evmnet public key, every future drand output becomes predictable (prediction, not bias), the caller of `request` could then wait and choose among predicted rounds (one bit per wait), and the mixed value loses its extra layer; `value` (Mode A) is unaffected. Consumers that need the post-quantum claim read `randomness`/`isStrong`, never `mixedRandomness`.

  **Mode C ships only if P18 passes (J1-05).** If P18 fails, there is no `AstragalDrandMix.sol`, no vendor copy, no ABI reference, no on-chain panel — Mode B (off-chain, CLASSICAL) only, and the README states "on-chain mixing not shipped".

What mixing buys and what it does not:
- Unpredictability of `mixed` holds if *either* Astragal's `value` *or* drand's output is unpredictable.
- Resistance to the last-revealer abort holds only if drand's future round is unpredictable at abort time.
- A quantum adversary that solves one discrete log on drand's published group public key (BLS12-381, G2) recovers the master secret and can compute `sig_r = s * H(r)` for **any future round with no network**: it **predicts** every future output (prediction, not bias; the values are the genuine ones, known early). That breaks any raffle that draws from a future drand round and any timelock-to-round. Resharing keeps the same public key, so one break covers it until the League moves to a new scheme. Nothing is broken today.
- Claims we MUST NOT make: "drand is insecure", "a quantum computer can bias drand", "past rounds can be forged" (they can only be recomputed, not changed), "mixed is post-quantum". Quicknet (BLS12-381) is not used: the `0x...0f` precompile answers `invalid input length` to empty input (consistent with EIP-2537, unproven), and evmnet is the beacon whose on-chain verification is already proven on Diana.

So Astragal's pure mode does not depend on any classical assumption beyond the hash function and ML-DSA/ML-KEM; Mode B is offered as belt and braces and as a complement to the organisers' own QP raffle ("amplify, do not replace").

## 2.11 Quantum statements (README "What a quantum adversary can and cannot do")

| Primitive | Quantum effect | Our position |
|---|---|---|
| keccak256 commitments, terms, output | Grover: preimage ~2^128; collision (BHT) ~2^85 for 256 bit | adequate; all secrets are 256-bit uniform |
| ML-DSA-87 (FIPS 204, level 5) | not broken by Shor | commits, acks, seat claims cannot be forged or replayed by a Q-Day attacker; a classical-signed beacon could be hijacked (this is the Quantum Pass angle) |
| ML-KEM-1024, KEM-only (shares) | ML-KEM not broken by Shor; X25519 is not used for shares (P4: no recipient card published, hybrid unavailable) | shares unreadable by a quantum adversary at round time; **not** a harvest-now-decrypt-later defence (secrets are public minutes later) |
| relayer secp256k1 key | broken | irrelevant to correctness: every payload the relayer forwards is authenticated by ML-DSA or by a hash preimage; a broken relayer key can only spam/censor within its scoped window |
| drand BLS12-381 | broken (prediction) | optional mix only, labelled CLASSICAL |

## 2.12 Liveness and operation (no calendar: cadence is configuration)

- Rounds are **demand-driven** (a visitor tapping "Add randomness", a consumer calling `openRound`, a router request) plus a **published cadence** ("Astragal Hour": a LIVE round opens on the cadence below while the budget guard allows; LAB fault/control rounds on their own cadence). **Idle cadence 60 min; burst cadence 20 min for a configurable number of rounds after any OUTSIDE commit or router request.** The cadence is data in `ops/budget.json`, shown on `/` as a LIVE "next scheduled open" estimate. Block time makes it approximate. The cadence tapers (longer interval) automatically when the relayer float falls below the guard (7.4); it never shortens windows.
- The **driver** (`keeper/driver.mjs`, run by a GitHub Actions job that loops about 55 min and is re-triggered hourly, plus runnable from any machine) performs, per tick of about 3 s: `openRound` on cadence, house guest/anchor contributions, house keeper acks and share posts, `closeAcks`, `finalize`, `settleAnchor`, raffle `createRaffle`/`draw`, router `fulfil`, A/B fault rounds on LAB, and health logging. Every step is also permissionless, so a stopped driver stalls liveness only.
- **House contributors** (a bot guest and two bot anchors) run every LIVE round so rounds are never empty; they are labelled TEAM, counted separately from outsiders on every screen, and never described as independence.
- **Keeper independence target (A1):** at most 2 of 5 seats TEAM (so the team alone cannot reach `T = 3`) and at least 3 OUTSIDE; the **computed independence status** and the seat table with funding trace (2.16) are shown on `/judges`. If fewer than 3 outsiders hold seats at submission, ship anyway with the true numbers and the public label “Operator-run on testnet · open to bond” or “Mixed operators · open to bond” (internal TEAM-HEAVY or PARTIAL), and say so.
- **Relay censorship:** reveals are posted by clients through the relayer first; if the reveal is not on chain within 6 blocks the client offers (a) self-relay, if the user's account has its own window, and (b) a **reveal blob** (`{round, guest, s}`, only valid and safe to share once `commitEnd` has passed) that **any** account with a window, including every keeper daemon and the driver, may submit via `revealGuest` (no signature is needed: the preimage authenticates, and a copy-cat posting changes nothing). Anchors that cannot reveal are covered by reconstruction; guests that cannot reveal are dropped without penalty. A malicious relayer can therefore delay or drop individual inputs but cannot forge, cannot learn an unrevealed secret, and cannot choose among outcomes without also censoring every alternative path (documented residual: relayer-plus-all-keepers collusion).

## 2.13 Argument and limits

**Setting.** Random-oracle model for keccak256; ML-KEM-1024 IND-CCA2 (KEM-only sealing, P4); ML-DSA-87 EUF-CMA; Shamir over `GF(P)`. Adversary controls any set of guests, anchors, the relayer, and `K` keepers.

**Assumptions.** (A1) at least one **honest anchor** `h` is certified and included (a guest-only honest participant gives entropy but not the bias claim). (A2) fewer than `T` keepers collude before the reveal windows. (A3) at least `N-A+1` keepers are honest and online during ACK (else honest anchors may be excluded), and at least `T` ackers of any certified anchor are honest and online during RECON (else reconstruction may fail). (A4) the chain orders transactions by block windows (no proposer-timestamp use).

**C1 Unpredictability (until `revealEnd`).** `h`'s secret `s_h` is uniform and hidden: the commit/ack/post-quantum-signed public data reveal `keccak(s_h)`-type hashes (hiding in the ROM since `s_h` has 256 bits of entropy), `N` share hashes of uniform values, `N` ciphertexts (hide shares from non-keepers under IND-CCA2), and `<= T-1` shares (information-theoretically independent of `s_h`). Therefore `acc` is uniform and `value` is uniform, to anyone who does not hold `T` shares of `h`.
**C2 No commit-phase grinding.** A late committer cannot see others' secrets (A2), so it cannot grind its own `s` against the final value. (With `>= T` colluding keepers it can: this is a stated limit, and the consumer rule below makes it harmless for entries closed before `commitEnd`.)
**C3 Abort resistance.** For any anchor `d` the adversary controls, `d` is in exactly one of: *included* (it revealed, or was reconstructed), *excluded-uncertified* (no information was available to it before it committed, and it cannot reveal), *excluded-after-commit* (it chose to abort). The last case requires `d` to be unreconstructable, which requires either inconsistent dealing (reveal reverts; reconstruct proves fraud; bond forfeited) or `>= A-T+1` colluding ackers (each slashed). **So each adversarial bit of bias costs at least one anchor bond** (plus keeper bonds in the colluding-keeper case), versus zero cost for free-abort commit-reveal.
**C4 Guests do not bias.** A guest decides to reveal in `[commitEnd, ackEnd)`, before any anchor reveal, and (A2) cannot know anchor secrets, hence cannot evaluate the effect of dropping itself. A guest that is controlled by the same adversary as all anchors is outside A1.
**C5 Replay and substitution.** All signed digests bind `(chainid, contract, round, signer, content, deadline)`; a signature from another round, instance, kind or signer fails `BadSignature`; a commit hash copied under another address has no known preimage (the dealer address is inside the commitment).

**Stated limits (each appears in THREAT_MODEL.md with a mitigation):** `>= T` colluding keepers learn secrets early (unpredictability and C2 lost; mitigation: seat table, at most 2 TEAM seats, consumers close entries before `commitEnd`); `>= N-A+1` keepers can censor anchors (not bias, not disclosure); sponsored guests are sybil-cheap (they carry no bias claim; capped per round and per IP); the relayer can delay/drop inputs; epoch boundaries block `openRound` for up to `L` blocks; testnet bonds are not money; the contracts are unaudited testnet code; ML-KEM is not an HNDL defence here; one honest **anchor** is required, not one honest "contributor".

**Consumer rule (put in `IAstragal` NatSpec and `AstragalConsumerBase`).** (R1) Choose a round `r` that is `Open` and whose `commitEnd(r) - block.number >= MIN_LEAD` at the moment the consumer's state becomes irreversible; (R2) close every entry/bet **before `commitEnd(r)`**, i.e. before any secret can be revealed or reconstructed; (R3) settle only when `randomness(r)` is ready and, if the use needs bias-resistance, `isStrong(r)`; (R4) if `RoundFailed`, refund. A consumer that follows R1-R4 cannot be steered by anyone who learns the output after entries closed.

## 2.14 Mechanism classes (README, honest)

| Scheme | Free abort? | Needs trusted party? | Post-quantum? | On QoreChain today |
|---|---|---|---|---|
| `blockhash`/`prevrandao` | n/a | proposer | n/a | **constant 0 / constant** (measured) |
| Plain commit-reveal / RANDAO | **yes** (last revealer) | no | hash only | possible, grindable |
| Bonded RANDAO | no, costs a bond; honest failures bias too | no | hash only | possible |
| House + user commit-reveal (commit-reveal house class) | house/user collusion chooses; silence gives a floor | house | hash only; ML-DSA on admin | deployed by an earlier commit-reveal contract |
| drand + provider hash chains (an earlier provider hash-chain contract class) | provider: 1 bit each; late value changes the result | providers, drand League | hash + classical BLS | deployed by an earlier provider hash-chain contract |
| **Astragal** | no; costs a bond; **honest failures are bias-free** | no (committee of 5 bonded keepers, `T=3`, at least 3 targeted OUTSIDE) | commits/acks ML-DSA-87, shares ML-KEM-1024 | deployed in Phase 6 |
| drand alone | n/a | 24+ operators (threshold BLS) | **no** (BLS predictable after a DL break) | via Mode C only |
| Chain VRF / beacon | n/a | validators | depends | **not exposed** (promised, stubbed) |

## 2.15 Crosswalk: every judge risk and where it is answered

| Risk raised | Where answered |
|---|---|
| Verifiable dealing of shares is the largest risk | 2.7 (hash commitments, certification, same-tx dealing check, provable fraud, priced residue), tests 4.2, lab attacks 4.5 |
| Do not seal "to all contributors" (O(N^2), KEM registration rule) | 2.2 committee of 5 |
| Stated security claim must be exact | 2.13 (A1-A4, C1-C5, limits), README "What this does and does not guarantee" |
| Collusion of `t` keypers plus a contributor forces retries / 1-bit bias | 2.5.4, 2.13 C3 and limits |
| ML-KEM is not a HNDL defence here | 2.1, 2.11 (said first) |
| Hash security (Grover, BHT) | 2.11 |
| drand quantum analysis; wrong claims to avoid | 2.10 |
| Academic prior art (Silk); novelty is on QoreChain | 2.7 item 6, README |
| Name collision | name "Astragal" (50 GitHub hits for `in:name`, top 6 stars; 0 hits for `astragal qorechain`; absent from the 227 slugs) |
| "First randomness primitive" claim is disprovable (an earlier commit-reveal contract, an earlier provider hash-chain contract) | claim deleted; comparison table; credit (1.1-1.3) |
| The house runs both sides of the threshold path at launch | TEAM seats target <= 2 and shrink as outsiders arrive (seat rotation); at least 3 OUTSIDE seats targeted; funding trace per seat; computed independence status shown on `/`, `/judges`, README and video; reverify R17 fails if any document claims a status the chain does not show |
| Works margin depends on uncommitted outside seats; guests are sybil-cheap | outside program; guests counted as "addresses, not people", sponsored vs self-funded split; judge button; raffle pays outsiders; consumers via router |
| No independent consumer adoption | callback router with a an earlier provider hash-chain contract-compatible shape; example consumers; outreach to **active** teams |
| Envelope availability (logs may be pruned) | P5 measures; shipped mode stated on `/judges` and README; every finalized round archived in `evidence/rounds/`; `/api/envelopes` is a mirror, never the source of truth |
| Relayer is a choke point | self-relay fallback, reconstruction covers anchors, guests dropped without penalty, reveal blob any account with a window may submit; relayer holds only a classical key scoped by a window |
| Dice wagering and a `HOUSE` role | **removed**: no `bet()`, no house, no payable dice. Dice is free play. Raffle pot is funded by anyone, paid by the contract, no owner |
| Contract size and gas are unmeasured | P6/P7 measured in Phase 0; gas table (3.9) replaced by measured values in Phase 2 |
| Probes unrun; fallbacks untested | Phase 0 runs all of them and records PASS/FAIL with hashes; every fallback chosen is exercised in a test |
| `BLOCKHASH = 0` is inherited from earlier probes, not re-proven | P1 deploys our own RandProbe from the repo and records fresh txs |
| Clarity docked for evidence density | README is short (first screen: pitch, links, one command; at most about 300 lines); evidence lives in `docs/`; one three-screen story; `/judges` for the 60-second path |

## 2.16 Independence, labels and the seat table (A1)

Goal: let anyone see **who operates what and who paid for it**, without claiming more than the chain shows.

**Labels.** `ops/accounts.json` (committed, append-only) lists every address we control with role and label (`deployer`, `relayer`, `sponsor-contract`, `house-guest`, `house-anchor-1/2`, `house-keeper-1..4`, `lab-keeper-1..5`, `lab-anchor-*`, `lab-guest-*`, `attacker-*`, `main-test-wallet`, test recipients). `ops/faucets.json` lists addresses observed as public faucet/funding sources (P19). Classification `classify(address)` (shared library `packages/proto/src/independence.ts`, used by backend, frontend and reverify):

| Class | Rule |
|---|---|
| **TEAM** | address is in `accounts.json` |
| **TEAM-FUNDED** | not in the file, but the first inbound QOR transfer came from a TEAM address, **or** from an address whose own first inbound transfer came from a TEAM address (depth 2) |
| **SPONSORED** | the first inbound transfer came from the `AstragalSponsor` contract (guests only; sybil-cheap; counted separately) |
| **OUTSIDE** | none of the above and the funding trace succeeded |
| **UNTRACED** | the trace failed (API limit, pruned history): displayed as unverified and **not counted** as OUTSIDE (J1-03) |

Funding trace: first inbound native transfer to the address (REST tx search on `transfer.recipient`, ascending, limit 3; the exact query form and a CometBFT `tx_search` fallback through `/rpc` are fixed by probe P19). EVM-only value transfers into a fresh account also appear as bank transfers; if the first inbound credit is an EVM transfer, trace it through the receipt's `from`. **If P19 fails, the fallback is built in from the start: every affected address is UNTRACED, never OUTSIDE (J1-03).**

**Bond funder (on chain).** `KeeperRegistry` records the bond payer per seat (`Seat.funder`, set to `msg.sender` at `claimSeat`, emitted in `SeatClaimed`, returned by `seatInfo`). The seat table shows it next to the keeper, so "who paid for it" is auditable from chain state, not only from the trace: a TEAM address paying the bond transaction directly — the keeper never receiving funds — is visible as the funder even though no transfer TO the keeper exists for the trace to find.

**Counting rules (used on `/judges`, the README and in posts; always "addresses, not people"):**
- *Outside keeper seats* = seats occupied by OUTSIDE keepers with a locked seat bond. *Independent funding groups* = distinct first-funders among them (excluding addresses in `faucets.json`, which are shown as "faucet"). Both numbers are printed.
- *Outside anchors* = distinct OUTSIDE anchors with at least one anchor in state `Revealed` or `Reconstructed` in a Finalized round (committing alone does not count).
- *Outside guests* = distinct OUTSIDE guests with a revealed contribution in a Finalized round; SPONSORED guests are a separate line.
- *Raffles paid to OUTSIDE* = `RafflePaid` events whose winner classifies OUTSIDE.
- **Independence status** (computed by `classify` plus the counts, never typed): `INDEPENDENT` iff (TEAM + TEAM-FUNDED seat holders) <= 2 and OUTSIDE seat holders >= 3; `PARTIAL` iff OUTSIDE seat holders >= 1 otherwise; `TEAM-HEAVY` iff there are no OUTSIDE seat holders. LIVE needs at least `A = 4` occupied seats to freeze an epoch, so before outsiders arrive the team occupies only the minimum needed to run, the internal status is TEAM-HEAVY, and the public wording on `/`, `/judges`, the README and the film is “Operator-run on testnet · open to bond” (J1-02). **Seat rotation:** whenever an outsider wants a seat and none is free, a TEAM keeper runs `leaveSeat` (effective next epoch; bond withdrawable one epoch later) and the outsider claims the seat, until TEAM <= 2. The team never holds more than 4 seats and never more than needed to run. `ops/seat-guard.mjs` prints the status, exits 1 if TEAM + TEAM-FUNDED > 4, and prints the rotation advice when OUTSIDE >= 1 and TEAM > 2; reverify R17 fails if the README, `/judges` data or posts claim a status the chain does not show.
- **The team never lends or gifts a bond to a seat that is meant to count as OUTSIDE.** An operator who accepts a team loan is labelled TEAM-FUNDED and uses one of the TEAM slots. Outside operators fund themselves from the dashboard faucet (100 QOR per 24 h; the seat bond is 1 QOR).
- A handle (GitHub or Telegram name) is displayed only if the operator published it themselves (a PR to `ops/handles.json` or a signed message); it is shown as "claimed handle, unverified".
- **Raffle disclosure (J1-04):** the house guest enters at most one entry per raffle. If no OUTSIDE winner exists in recorded history, every raffle surface says "TEAM entrants only so far" in plain words.

## 2.17 Live A/B fault pair (A3) — independent control round, not a tautology

> **DOCK 1 design (review).** The v2 plan's control arm was rebuilt
> from the preimage of X's commitment — which IS X's secret. That is a
> correctness proof relabelled as a counterfactual, and it does not flip the
> dock. This section replaces it with a genuinely independent control.

Fault rounds run on the **LAB** instance on their own cadence for fast
iteration, and the fault/control pair runs on **LIVE** (the same bytecode as LAB,
operator-run keepers on LAB, honestly labelled). Scenario: two house anchors,
`X` ("aborting") and `Y` ("control"), one guest, five keepers. Both anchors
commit with fully consistent dealing and are certified (`>= A` acks). `Y`
reveals normally. `X` never reveals. After `revealEnd` three keepers post
shares, `reconstruct` runs, `finalize` runs, `settleAnchor(X)` pays the 10%
penalty to the posting keepers. Everything is a mined tx and is archived.

### The evidence is a PAIR of rounds, not one round

| Round | What happens | Anchor X |
|---|---|---|
| **Fault round F** | X commits, is certified, never reveals. Keepers reconstruct, finalize, settle with penalty. | aborts; term included via `AnchorReconstructed` |
| **Control round C** | The SAME anchor X commits a FRESH secret, is certified, and REVEALS normally. A genuinely independent on-chain execution in which X cooperates. | cooperates; term included via `AnchorRevealed` |

The two rounds run back-to-back with the same keeper committee and anchor
set. The lab page shows both rounds side by side (round ids, tx hashes,
inclusion of X's term in both, final values) with this exact claim:
*"Round F finalized with X included via reconstruction; round C finalized
with X included via reveal. The observable outcome — X's term included,
round finalized — is the same in both arms. The values differ because each
round draws fresh secrets."* No byte-equality claim is made between different
rounds. A juror recomputes BOTH rounds' values from public logs in the
browser (`/verify` / `/lab` Recompute) — the recompute is independent of the
contract's stored value.

Ideally the control round's cooperating anchor is an OUTSIDE anchor (when
one exists); otherwise the same TEAM anchor X, honestly labelled. The control
round is a real round, not a simulation.

### LAB-only secret-level cross-execution check

On LAB, the fault/control pair deliberately reuses the SAME secret
`(s, seed)` in both rounds (labelled "LAB-only secret reuse — never on
LIVE"). Then a juror checks byte-for-byte from chain data:
`reconstructed secret (round F) == revealed secret (round C)`. Two
independent executions, one secret, equality verified from logs — not derived
from one commitment. LAB-only because reuse makes the control round's value
predictable once round F publishes `s`; LAB carries no consumers and no
prizes.

### The three-arm recompute is a correctness check, not the counterfactual

The page still computes three arms from chain data only, honestly labelled
as the **recompute check** ("verifies reconstruction returns the committed
secret"):

| Arm | Included terms | Result |
|---|---|---|
| **Treatment (chain)** | all included terms, `X` via `AnchorReconstructed` | the on-chain `value` |
| **Recompute (X cooperates)** | the same terms with `X`'s term built from the preimage of `X`'s commitment (read from the reconstruct event, checked against `secretCommit`) | **identical to the chain value** (shown byte for byte) |
| **Drop (what a scheme without reconstruction does)** | the terms without `X` | **different** (shown) |

No claim is made about other contracts' behaviour beyond their documentation (an earlier commit-reveal contract:
floor result on silence; an earlier provider hash-chain contract: the result changes when a value is late, per
their README tables); those are cited, labelled "per their documentation",
not run.

### What each arm proves / does not prove (stated on `/lab`)

- Treatment (F): proves an aborting anchor's term is still included via
  reconstruction, on chain, with the penalty paid.
- Control (C): proves the same anchor, cooperating, is included via reveal —
  the baseline outcome the fault round matches.
- Drop arm: shows what a scheme without reconstruction would produce (X
  excluded) — an ILLUSTRATION computed from public data, labelled.
- Neither arm proves bias is impossible. Bias is priced, not eliminated (one
  anchor bond per biased bit).

### Implementation hooks

- `packages/proto/src/recompute.ts`: `abArms(round)` keeps the three-arm
  recompute check; new `abPair(faultRound, controlRound)` verifies both
  rounds from logs and reports: X included in both, inclusion path
  (reconstruct vs reveal), values, and (LAB only) secret equality.
- `contracts/lab/attacks.mjs`: A19 runs the fault/control PAIR (fault round
  + control round), records both round ids and all tx hashes in `lab.json`
  (`faultRound`, `controlRound` fields).
- `keeper/driver.mjs --lab --fault-demo`: runs the pair end to end.
- `/lab` A/B panel (frontend): shows the PAIR, not a single round. Recompute
  button recomputes both rounds from logs.
- `ops/reverify.mjs` R19: for every recorded LAB fault round the three-arm
  recompute holds AND a control round is recorded with X included via reveal.

---

## Appendix D (frozen design decisions — change only with a spec version bump)

- `N = 5`, `T = 3`, `A = 4`; keepers are a **committee**, not "all contributors" (no O(N^2) ciphertexts, KEM keys by CLI only); envelopes in event logs (or the P5 fallback, stated); ordered reveal tiers (guests before anchors); uncertified anchors cannot reveal; settler bounty 10%; XOR of per-dealer terms; LIVE and LAB instances share bytecode with different constructor parameters.
- LIVE ack window 60 blocks (outside operators on laptops and Actions need slack); round length about 230 blocks (about 5.5 min).
- Relayer: classical key in a PQ-opened scoped window; **hybrid relay lane not used** (events invisible, no value; P3); sponsored funding through an on-chain contract.
- No dice wagering, no house role, no owner anywhere. Dice is free play.
- drand: off chain (Mode B) by default; on chain (Mode C) only if P18 passed; CLASSICAL label always; **evmnet only, never quicknet** (J1-01).
- Independence: TEAM cap 2 is the **target**; the system can run with internal status TEAM-HEAVY when outsiders have not joined, **labelled “Operator-run on testnet · open to bond”**; as outsiders arrive, TEAM seats are vacated (seat rotation); the team never lends bonds to counted OUTSIDE seats. Funding-trace failure means UNTRACED, never OUTSIDE (J1-03).
- A/B fault pair: fault/control PAIR on LIVE (independent control round) + LAB-only secret-reuse byte check; three-arm recompute is a correctness check only (DOCK 1).
- Cadence: idle 60 min, burst 20 min; windows are never shortened to save gas.
- No predicted scores, no "first", no "unbiasable" in any public document.
- Contract size split (registry + core + settlement + views; Shamir/PqLib as linked
  libraries; the core's storage layout is frozen for the views) stays; consumers are separate contracts.
- Repo `mohamedwael201193/astragal`, MIT, identity DEVMO, no AI/co-author text outside `AI_USAGE.md`.
