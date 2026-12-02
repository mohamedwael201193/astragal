# Astragal — Threat model (Phase 8, plan §8.3)

Scope: the Astragal beacon as built and live on QoreChain Diana testnet
(EVM chain id 9800, RPC `https://evm-testnet.qore.host`). Contracts are
unaudited testnet code; every bond is testnet QOR with no monetary value.
This document states what the contracts enforce, what process enforces,
and what is still open. A judge must be able to check every mitigation
claim below against the repo or the chain: each row cites the code and,
where one exists, the live proof (tx hash or measured value). A row with
no live proof says so; it never invents one.

Live contracts (deployments `contracts/deployments/diana.json`,
source commit `15f6327be5a23399643ba64e7c25dc4d788b74de`):
`Astragal 0x30bc333b19ad70d485ed7526443b0fb530980e37`,
`KeeperRegistry 0x3eff1e73cd3982ec38fb7bf3de8b8e6346d206cc`,
`AstragalSettlement 0x6d0498ce2025391a8409bfe8b74a9566ca35ea90`,
`AstragalViews 0xf8ed91e26ab5e7c38860240517e55b90e21dd8bb`,
`AstragalRouter 0x95cc698a05927ed1a6544b4dff7bb6b01388cc5d`,
`AstragalRaffle 0x67e79f32f152fccd674ad7f9a99110019e3a47c8`,
`AstragalSponsor 0xf4b2eced684e63b8653b80af4f8e6c57ff57b667` (the sponsor the API drips through; the Phase 6 deployment also deployed `0x4f8b362be3c6cf1c9aaa4ae7c99ad5024edb6eaf` at block 10,993,622, but its `OPERATOR()` is the deployer, so the relayer cannot drip it and it has never been used).

Live state snapshot (read 2026-11-30 14:25Z, head block 11,032,953):
`lastRound` 34, status Finalized (ackSeats 15, anchorsIncluded 1); rounds 27
through 34 all Finalized on this stack; router `nextId()` 3 on LIVE, request 3
fulfilled (see the open items); the sponsor the API drips through is
`0xf4b2eced…` (above).

Parameters (LIVE): `N = 5` keeper seats, threshold `T = 3`, acks needed
`A = 4`, `ANCHOR_BOND = 0.2 QOR`, windows COMMIT 100 / ACK 60 / REVEAL 30 /
RECON 40 blocks, `OPEN_GAP = 30`, epoch `EPOCH_BLOCKS = 2400`
(`contracts/deployments/diana.json`, `SPEC.md §2.3`).

## 1. Assets

| Asset | Why it matters |
|---|---|
| Integrity of the round `value` (32 bytes, `randomness(round)`) | the product: any contract or browser reads it and acts on it |
| Secrecy of unrevealed anchor secrets until `commitEnd` | whoever learns a secret early can grind or choose the outcome |
| Bonds (anchor 0.2 QOR, keeper 1 QOR per seat) | the price of bias and of withholding; forfeits are the enforcement |
| Liveness (rounds open, finalize, settle on cadence) | a beacon that stalls is useless even if it is honest |
| Envelope availability (sealed shares in chain logs) | without the envelopes, reconstruction cannot run and an abort wins |
| Seat independence (who holds keeper seats, who funded them) | the threshold argument collapses if one party holds `T` seats |
| Registration fees and sponsor funds | sybil resistance for guests is paid for, not free-for-all |

Non-goals, stated here first (SPEC §2.1): bias is **priced, not
eliminated** — one anchor bond per biased bit; guests add entropy but
carry no bias claim; ML-KEM-1024 protects shares against a quantum
adversary **at round time only** — every secret becomes public minutes
later, so this is not a harvest-now-decrypt-later defence; testnet
bonds demonstrate the mechanism, they are not economic security in
money terms.

## 2. Actors — what each can and cannot do

| Actor | Can | Cannot (enforced) |
|---|---|---|
| Guest (unbonded contributor, phone) | `commitGuest` a secret hash with an ML-DSA-87 signature; `revealGuest` the preimage later | move bonds; bias the value (reveals before any anchor reveal, SPEC §2.13 C4); commit twice (`AlreadyCommitted`, `Astragal.sol`) |
| Anchor (bonded dealer) | `commitAnchor` with sealed envelopes + 0.2 QOR bond; `revealAnchor` the secret | reveal without certification (`_closeAcks` certifies by ack count); withdraw another anchor's bond (`refundTo` is bound in the signed digest) |
| Keeper (committee seat holder) | decrypt its own sealed envelopes; `ack` anchors whose share matches the on-chain share commitment; `postShare` when an anchor aborts | read another seat's shares (envelopes are sealed to its own ML-KEM-1024 key); ack for a seat it does not hold (`keeperOf(epoch, seat)` check, `Astragal.sol:373-374`); forge an ack for another keeper (ML-DSA-87 signature over the ack digest, checked unless `msg.sender` is the keeper itself, `Astragal.sol:382-384`) |
| Relayer (Vercel backend, one secp256k1 key) | submit signed payloads inside a scoped EVM window; pay gas | forge a commit or ack (every payload is ML-DSA-87-signed by its author or a hash preimage, `backend/src/relayer.mjs`); move bonds; sign native Cosmos messages (unregistered classical key, plan pitfall 10) |
| Driver (GitHub Actions, hourly) | call permissionless `openRound`, `closeAcks`, `finalize`, `settleAnchor` | change any round outcome; spend beyond its budget guard (`keeper/driver.mjs`, budget gate on opening only — finalizing existing rounds is never gated) |
| Consumer (contract or dApp) | read `randomness(round)`; request a callback through `AstragalRouter` | force a round to finalize; get a value before the round is Finalized (`fulfil` reverts `NotReady`, `AstragalRouter.sol`) |
| Chain proposer | order transactions inside a block; set `block.timestamp` | influence the value: all windows are block numbers, `BLOCKHASH` and `PREVRANDAO` are never read (both are degenerate on Diana — `BLOCKHASH` is zero and `PREVRANDAO` is constant inside real transactions, plan §1.2) |
| Quantum adversary (post-quantum) | break secp256k1 (Shor) and therefore the relayer key and EVM account keys; read any public chain data | forge an ML-DSA-87 signature or decrypt an ML-KEM-1024 envelope without the keeper key (see §5); the relayer key alone buys only spam/censorship inside its scoped window |
| Outside parties (judges, rival builders, the public) | read every round from chain logs; recompute any value in the browser (`/verify`); run any permissionless call | see a secret before it is revealed or reconstructed; claim a seat that is not theirs (seat claims are ML-DSA-87-signed, `KeeperRegistry.sol`) |

Seat independence as it stands (LIVE, `frontend/src/data/seats.json`,
as of block 10957774, epoch 3): seats 1–4 held by TEAM addresses
(`0xc4CE…`, `0xAE18…`, `0x3b35…`, `0x07Be…`), all funded by the deployer
`0x8ab5…` (one funding group), all `kemPinOk: true`; seat 5 empty.
Reverify R20 computes OUTSIDE seats = 0, funding groups = 0, team = 4.
The public label is “Operator-run on testnet · open to bond” (internal
status TEAM-HEAVY): we operate 4 of 5 keeper seats, above the target of
at most 2 TEAM seats (SPEC §2.16). The threshold argument (fewer than
`T = 3` colluding keepers) therefore rests on process honesty today,
not on the seat distribution. `docs/OUTSIDE_ANCHOR.md` defines the
outside-seat bar (independent party, own funding traceable on chain,
own keys the team never sees, not team-operated); no outside anchor or
keeper exists yet. Any claim of independence while the seats are operator-run (internal
status TEAM-HEAVY) is false, and reverify R17 fails the build if a document
claims a status the chain does not show (`ops/reverify.mjs`).

## 3. Trust assumptions

From SPEC §2.13, restated with what enforces each:

- **A1 — at least one honest anchor is certified and included.**
  Enforced by nothing in code: it is an assumption about the world.
  Process enforces the observable half: certification is public
  (`certifiedMask` in `AcksClosed`), so anyone can see whether a round
  had a certified anchor at all. A guest-only honest participant gives
  entropy, not the bias claim.
- **A2 — fewer than `T = 3` keepers collude before the reveal windows.**
  Enforced by the seat distribution (process: seat table, TEAM cap,
  outside recruitment) and by the bond (a colluding keeper that posts a
  bad share is slashable). Today the seat distribution does NOT support
  it (see §2): the team holds 4 seats. Mitigation in force: the seat
  table is public, the status is computed, and consumers must close
  entries before `commitEnd` (consumer rule R2, SPEC §2.13), so early
  disclosure cannot steer entries that are already closed.
- **A3 — at least `N - A + 1 = 2` keepers are honest and online during
  ACK, and at least `T` ackers of any certified anchor are honest and
  online during RECON.** Enforced by bonds (withholding keepers are
  slashed, `KeeperRegistry.sol:330-341` `slash`, settler share to the
  reporter, remainder burned) and by tolerance: certification needs
  `A = 4` of 5 acks, so one withholding keeper is tolerated.
- **A4 — the chain orders transactions by block windows.** Enforced by
  the chain itself: every deadline is a block number
  (`Astragal.sol`, `deadline` checks); `block.timestamp` is never used.

What the contracts enforce vs what process enforces, in one line:
contracts enforce authentication (ML-DSA-87 + PoP + domain-separated
digests), window discipline (block-number deadlines), bonds and slashing,
and the reconstruction arithmetic; process enforces seat independence,
relayer funding and window renewal, driver operation, and honest
reporting. No contract has an owner, admin, pause switch, or upgrade
path; the only privileged addresses are immutables with narrow powers
(`AstragalSponsor.OPERATOR` / `FUNDER`, plan §0.3 rule 8).

## 4. Attack surface and mitigations

### 4.1 Commit–reveal

| Attack | Precondition | Effect | Defence (implemented) | Residual |
|---|---|---|---|---|
| Forged commit or ack | no valid ML-DSA-87 key | none | `PqBase._requireSig` verifies through `pqcVerify` (`0x...0a01`) + `pqcKeyStatus` (`0x...0a02`); `PqLib.checkKey` accepts only `registered && algoId == 1 && possessionProven && pubkey.length == 2592` (`contracts/src/libs/PqLib.sol:150-165`); lengths checked BEFORE any precompile call (`:62`, `:155`); both staticcalls fail closed (`:64-76`, `:78-127`). Attack-lab A1 (forged commit → `BadSignature`), A2 (unregistered), A3 (legacy) in `contracts/test/attack/AttackLab.t.sol` | none beyond ML-DSA-87 signature security |
| Replayed commit/ack across rounds, instances, or kinds | a valid signature from another context | none | digests bind domain + chainid + contract + round + signer + content + deadline (`SPEC.md §2.4`; `digestGuest` / `digestAnchor` / `digestAck` in `Astragal.sol`; cross-language vectors in `contracts/test/Vectors.t.sol`); A12 replay-across-rounds in the attack lab | none |
| Legacy (PoP-false) commit accepted | account registered with the old v1 message | none | `checkKey` requires `possessionProven` (above); the main test wallet reads `possessionProven=false` live (docs/PROBES.md P20) and is used as funder only | **UNVERIFIED live:** no refused legacy commit has been mined yet (Q3 A3, see §7) |
| Copy-cat commit (same hash under another address) | observe a commit in the mempool | none | the dealer address is inside the commitment (`secretCommit = keccak256(DOM_SECRET, chainid, this, round, dealer, s)`, SPEC §2.4 Q10); a copied hash has no known preimage for the copier | none |
| Early reveal / copy-cat reveal | observe the mempool | none | reveal windows are enforced (`WrongWindow` before `commitEnd`); the reveal is a preimage, so copying it reveals the same secret to the same round — harmless by design | none |
| Front-run reveal | faster transaction | none | reveals are ordered by window, not by arrival inside it; the value is fixed once the window closes | none |
| Commit-phase grinding | `>= T` colluding keepers learn secrets early | attacker chooses its secret against the final value | seat table + TEAM cap + consumer rule R2 (close entries before `commitEnd`); the attack needs the §2 seat failure to be real | **stated limit:** with `>= T` colluding keepers, grinding works; today the team holds 4 seats, so this rests on process honesty |
| Last-revealer abort (anchor) | controls an anchor | 1 bit of bias per anchor | reconstruction keeps the output: keepers post shares, `reconstruct` recovers the secret, the round finalizes with the same value. Live proof: fault round 9 reconstructed on chain (`reconstruct 0x41309afe…`, value `0x0e6bc2dc…`, recompute == treatment) and fault round 12 reconstructed (`reconstruct 0x7becfc4b…`, block 10958602); the aborting anchor pays a 10% reconstruction penalty (`reconPenaltyBps = 1000`) and the control arm (round 13 on the earlier deployment, core `0xd800512a7a9437d5645102310f84c5d6a4c09a74`, revealed) matches | **priced, not eliminated:** each biased bit costs one anchor bond (0.2 QOR testnet) |
| Inconsistent dealing (garbage envelopes) | controls a certified anchor | anchor excluded, round proceeds without it | same-tx dealing check (`envelopesRoot` bound in the commit); acks certify share-hash consistency; `reconstruct` proves fraud on chain and the bond is forfeited (attack-lab A6 → `DealingFraudProven`) | **priced, not eliminated:** the contract cannot check that an envelope decrypts — no ML-KEM precompile exists (Q20). The residue is attribution + forfeit, not prevention |
| Uncertified reveal | anchor never certified | none | uncertified anchors cannot reveal and are refunded in full (round 6 bond refunded; rounds 7/8 bonds forfeited by design — certified anchor never revealed) | none |

### 4.2 Reconstruction and settlement

| Attack | Precondition | Effect | Defence (implemented) | Residual |
|---|---|---|---|---|
| Keeper censorship (refuse acks) | `>= N - A + 1 = 2` keepers refuse | honest anchors excluded | ack bitmaps are public (`Acked` events, `ackedMask`); exclusion is visible, not silent; outside seats dilute it | liveness only: exclusion is visible but the round still loses the anchor |
| Withholding keepers (ack, then silent in RECON) | `>= A - T + 1 = 2` ackers silent | reconstruction fails, round fails or the anchor is excluded | withholding keepers are slashed (`KeeperRegistry.slash`, settler share to the reporter); the anchor forfeits its bond | bias is not gained by this attack — only liveness is lost |
| Bad posted share | controls a keeper seat | wrong reconstructed secret | `reconstruct` verifies interpolation against the on-chain share commitments (`Shamir.checkInterpolation`); a bad share fails the check and the round does not finalize on a wrong value | none for correctness; liveness depends on `T` good shares existing |
| Settlement theft / double withdraw | any caller | none | settlement is pull-based: `settleAnchor` credits `_claimable`, `withdraw()` pays the credited amount once; pair 12/13 executed end-to-end twice live (`withdraw 0xc4d006c3…` block 10958638, `0x6db57b75…` block 10958874) with the anchor balance reconciled exactly to the wei (1.27704323625 → 0.81984685 QOR, delta −0.45719638625 = gas 0.43719638625 + net bond 0.02; `ops/spend.json` entry `A19-pair-live-2`) | none |
| Reentrancy through settlement or router callback | malicious consumer or reentrant call | none | `nonReentrant` locks on `AstragalRouter` and settlement paths; the router calls the consumer with a bounded gas limit and a reverting consumer only sets `callbackOk = false`, never blocks fulfilment (`AstragalRouter.sol` `fulfil`) | none |
| Expired-deadline transaction mined as valid | stale signed payload submitted late | none | every signed entry point checks `cur > deadline → Expired()` BEFORE signature verification (`Astragal.sol:273` vs `:277` for `commitGuest`; same order in `ack` `:371` vs `:383`) — even a garbage signature reverts `Expired`, so a late payload can never be smuggled in on a valid signature | **PROVEN live** (Q15, 2026-11-29, round 28 on core `0xd800…9a74`): a validly signed and a garbage-signed commit sent after the deadline both reverted on chain, status 0 ([`0xbb04fda8…a1e7`](https://astragal-app.vercel.app/tx/0xbb04fda89eb78a87ac662de00fb59b524b949aade3f502083e31fd226752a1e7) block 10,982,811, [`0x986da68b…9a76`](https://astragal-app.vercel.app/tx/0x986da68bd0235e43cb1a9783edfc54fbcc0303346b5db5ad95148c57e7fc9a76) block 10,982,812); record `evidence/live-suite/Q14_Q15.json` |

### 4.3 Relayer, driver, frontend data

| Attack | Precondition | Effect | Defence (implemented) | Residual |
|---|---|---|---|---|
| Relayer forges or alters a payload | compromised relayer key | none | payloads are signed by their authors (ML-DSA-87) or are hash preimages; the relayer only submits (`backend/src/relayer.mjs`) | none for correctness |
| Relayer censors or delays inputs | compromised or down relayer | delay; a commit that misses its window is lost | self-relay fallback (any account with a live window may submit directly — `keeper/anchor.mjs`, `keeper/guest-bot.mjs`, `keeper/keeper.mjs` send direct); the reveal blob may be submitted by any account once the reveal window is open (the preimage authenticates it); reconstruction covers aborting anchors; guests dropped without penalty | liveness only: a censored commit inside a short window may still miss it |
| Relayer sends a reverting transaction and burns gas | bad payload reaches the relayer | gas burned on a mined revert | simulate-first: `eth_call` simulation runs before any send; a revert answers 422 `SimulationReverted` and nothing is sent (`backend/src/relayer.mjs:39-60`). Live proof: P15 job `2af7c29e…` (round 999999 → 202, then failed `SimulationReverted UnknownRound`, `txHash: null`, 0 QOR spent; the reviewer re-ran it fresh with the same outcome) | the simulation estimates gas; the sent transaction uses an explicit limit from `backend/src/config.mjs`, so a limit below the true cost still reverts on chain (see the two incidents below) |
| Gas-limit under-estimate (relayed call reverts out of gas) | explicit limit below true cost | gas burned, round stalls | limits are measured, not guessed, and raised after each incident: `GAS_FINALIZE` 49,500 → 150,000 after two relayed `finalize(7)/(8)` reverted out of gas live (txs `0x79255dab…`, `0x3774ff37…`, gasUsed == limit 49,500, 0.00724 QOR burned each); `GAS_REVEAL` 66,000 → 300,000 after a relayed `revealGuest` reverted out of gas (round 4, tx `0x550975df…`); Builder 2 #2 (2026-11-29) audited ALL relayer limits against live receipts + `eth_estimateGas` replays and raised the seven thin ones to ≥50% headroom — `GAS_RECONSTRUCT` 88,000 → 250,000 (measured 80,384, was 9.5%), `GAS_COMMIT_GUEST` 297,000 → 450,000 (271,812, was 9.3%), `GAS_COMMIT_ANCHOR` 682,000 → 1,000,000 (608,499, was 12.1%), `GAS_ACK` 319,000 → 450,000 (relayer-path 267,662, was 19.2% — the audit found ack cost is sender-dependent: keeper-sent skips `_requireSig`, relayer-sent pays the +60,242 ML-DSA verify), `GAS_SETTLE` 209,000 → 300,000 (192,265, was 8.7%), `GAS_OPEN` 363,000 → 500,000 (290,903 first-freeze-of-epoch, was 24.8%), `GAS_POST_SHARE` 82,500 → 100,000 (63,153, was 30.6%), `GAS_CLOSE_ACKS` 66,000 → 100,000 (38,937 at 1 anchor; the loop scales with anchorCount, unmeasured multi-anchor). Unchanged: `GAS_REVEAL` 300,000 (78,300), `GAS_FINALIZE` 150,000 (55,129). The audit also found Diana enforces an EIP-7623-style floor on the gas LIMIT itself (21,000 + 10/zero-byte + 40/non-zero-byte of calldata; a tx below it is refused before execution) — every limit clears its calldata floor, and `eth_estimateGas` returns that floor (not execution cost) when the floor binds, which is why keeper-sent ack estimates read 207,420 while receipts charge the 159,500 limit-floor. New `GET /api/gas-limits` exposes the deployed limits, and backend tests pin ≥50% headroom over the measured costs | **live proof owed:** no relayer-driven reconstruct (or ack/settle/open at the new limits) has run yet — the next relayer-driven call per op is the proof event. Unmeasured: raffle `enterSigned`, dice `play`, router `fulfil` (no live txs; they share `GAS_COMMIT_GUEST` / `GAS_REVEAL` / `GAS_SETTLE`); multi-anchor `closeAcks`; 5-share `reconstruct`; 5-active-seat first-freeze `openRound` (~345,000 extrapolated, inside the 500,000 limit) |
| Gas-limit over-estimate (floor overcharge) | loose explicit limit | overpay: Diana floors `gasUsed` at 50% of the limit | measured and tightened where proven: the lab runner `reconstruct` limit was 500,000 and both live reconstructs were charged exactly the floor, 250,000 gas (0.0365625 QOR each — txs `0x41309afe…`, `0x7becfc4b…`). The true cost measured by historical estimation at the parent block of the round-12 reconstruct is 80,384 gas (`eth_estimateGas` at block 10958601, `eth_call` succeeds there). The runner limit is halved to 250,000 (floor charge 125,000, saving 0.01828125 QOR per reconstruct, 3.1× headroom over the measured cost) in `contracts/lab/attacks.mjs` | **live saving unproven:** no live reconstruct has run at the 250,000 limit yet — the next pair run must show a 125,000-gas receipt. The runner comment that claimed "unused gas is refunded" was wrong on Diana and is corrected with the limit change |
| Driver opens rounds at the wrong time | stale local pause flag; cron jitter | empty or overlapping rounds | durable pause: a COMMITTED `ops/PAUSE` file gates the workflow (`drive.yml` skips the run) and the driver itself (startup check `keeper/driver.mjs:144`, in-loop check `:167`, exits 0 `driver-paused`). Proven by the reviewer dry-run in both arms. The old failure (round 10 opened mid-pair while the pause existed only on the builder's machine; zero commits; finalized Failed) is recorded in `rounds.json` round 10 with its cause | **residual — PAUSE semantics:** the flag does not finalize or settle rounds that are already open (rounds 7/8 sat Open past `reconEnd` while paused); it does not stop direct relayer calls (`POST /api/open`, `/api/finalize`); it does not cancel a run already executing (`ops/PAUSE.md`). A pause is a stop-the-driver control, not a stop-the-system control |
| Driver or relayer runs dry | unfunded relayer / expired window | rounds stall; commits rejected "Missing or invalid parameters" | the in-process window keeper (`keeper/window-keeper.mjs`, started by `backend/src/worker.mjs` every 300 s) is meant to renew any house account whose window is dead, under 3,000 blocks or under 40 txs, signing with the PQ key that account actually registered on chain. On the hosted service its renewals currently fail with a PQC signature error (a dated observation of the hosted log, cause not found), so the keeper and anchor windows are renewed by hand with `ops/renew-windows.mjs`, which uses the same code and secrets and renews any window under its `--below-blocks` threshold (3,000 by default); a window is 17,280 blocks, about seven hours at the measured block rate. Measured: all four keeper windows expired at block ~11012490 and round 21 Failed with zero acks (the chain's reason, "the EVM authorisation window … exhausted", was hidden behind JSON-RPC -32602 in the keeper log); after renewal round 22 finalized with ackSeats 15. If the relayer's window is not live, the driver sends the same permissionless calls (`openRound`, `closeAcks`, `finalize`, `settleAnchor`) from a keeper's own EVM account (`pickDriverSender` in `backend/src/relayer.mjs`), so a dead relayer window no longer stops rounds. The fallback is limited to what is safe: `ack` is never sent from a keeper (on chain, `ack` skips its ML-DSA check when msg.sender is the seat's keeper, so `/api/ack` is relayer-only and answers 503 while the relayer window is down; the keeper then sends its ack directly from its own window, signed with its own key), the fallback only admits the targets the keeper windows were opened for (core `0x30bc333b…` and registry `0x3eff1e73…`, so raffle, dice, router and sponsor relays fail honestly while the relayer window is down), and `settleAnchor` credits the settler share to msg.sender, so a keeper-sent settle pays that keeper account, not the relayer. Health endpoint still reports relayer balance and window state (`backend/src/health.mjs`); driver budget guard on opening only | **residual — the relayer's own window cannot be renewed by the service:** the API holds the relayer's classical key only and a window open is a hybrid-signed cosmos tx, so its renewal needs the relayer's PQ secret from outside the service. The relayer window is renewed by the scheduled `renew-window` GitHub Action (every 2 hours, only when under 8,000 blocks remain), and the keeper-window fallback carries the driver while it is down. An expired window is still silent until a call fails; the keeper log now carries the chain's own reason instead of only the JSON-RPC code |
| Envelope mirror lies or goes stale | compromised backend | wrong data shown; chain unaffected | `/api/envelopes/:round/:dealer` is labelled `source: 'chain-logs-mirror'` (`backend/src/server.mjs:133-138`) — a mirror, never the source of truth; every finalized round is archived in `evidence/rounds/<core8>-<instance>-<n>.json`; `/verify` recomputes from logs | **retention:** `eth_getLogs` ranges are capped at 5,000 blocks and logs older than a retention horizon were pruned for another team (blocks before 8,790,799, plan pitfall 16). If the mirror and the archives both lag, old envelopes are recoverable only from the archives |
| Frontend shows stale or contradictory data | generated data not regenerated after a round | a juror cross-checks a timeline transaction against its heading and finds a mismatch | data files are generated from the archives (`frontend/src/data/rounds.json`, `lab.json`); reverify R19 checks the live pair against the chain | **open at writing:** the `/lab` page still carries hardcoded round 9/11 copy against `lab.json` 12/13 data (the reviewer finding J1-16, deploy-blocking, owned by Builder 3); `rounds.json` stops at 13 while round 14 already Failed on chain (J1-16b) |
| RPC rate limit / endpoint outage | burst traffic | reads fail; UI degrades | 150 ms spacing + jitter retry (`keeper/lib/chain.mjs` `spaced`); server-cached `/api/round/:id` (30 s); never poll faster than 3 s (plan pitfall 15) | a Cloudflare 1015 burst block stalls the server for minutes; the chain itself is unaffected |

### 4.4 Router and consumers

| Attack | Precondition | Effect | Defence (implemented) | Residual |
|---|---|---|---|---|
| Consumer accepts entries after `request` and is steered by a late value | consumer ignores the consumer rule | entries priced on a known outcome | consumer rule R1–R4 (SPEC §2.13): bind a round with `>= MIN_LEAD` blocks of commit window left, close entries before `commitEnd`, settle only when `randomness` is ready and `isStrong` where bias-resistance is needed, refund on `RoundFailed`. `openRoundFor` enforces the lead on chain (`AstragalRouter.sol` `request`) | **consumer's duty:** the router cannot enforce R2–R4 inside the consumer's own logic. The example consumer base documents them (`contracts/src/consumers/AstragalConsumerBase.sol`) |
| Malicious or buggy consumer callback | consumer reverts or burns gas | none for the beacon | `fulfil` calls the consumer with the consumer-chosen `callbackGas` cap; a revert only sets `callbackOk = false`; `nonReentrant` on `fulfil`; the fee goes to the fulfiller and excess escrow returns to the consumer (pull) | gas griefing is bounded by the escrow the consumer itself posted (`quote = callbackGas × FEE_RATE`, LIVE `FEE_RATE = 1000` wei/unit, so `quote(100000) = 0.0001 QOR`) |
| Request bound to a round that never finalizes | round fails | escrow locked | `rebind` to a fresh round or `refund` in full once the round is Failed (`AstragalRouter.sol`) | none — but **UNVERIFIED live:** no router `request`/`fulfil` has ever run on LIVE or LAB (Q14, `nextId()` 0 on both instances, see §7) |
| Raffle sybils (many free entries) | free entry, one ML-DSA-87 signature each | one address wins more often | entries are one per address (`enterSigned`, `AstragalRaffle.sol:112`); counts are reported as "addresses, not people" (plan §0.2); the pot is capped by what funders put in (`fund`, `:100-108`) and the draw pays the pot on chain (`RafflePaid`, `:130-140`) | **soft counts:** nothing stops one operator holding many addresses. No raffle payout has happened yet — no payout transaction exists to check |
| Sponsor drip farmed | free registration drip | sponsor drained | `AstragalSponsor` drips only to an account once per cap (`dripped[account] + DRIP_AMOUNT > MAX_PER_ACCOUNT` reverts, `AstragalSponsor.sol:54`), operator-only, and only while funded; the old sponsor still holds its 1 QOR (drip-only, no withdraw) | the drip is a deliberate subsidy: sponsored guests are sybil-cheap by design and carry no bias claim |

### 4.5 Seat independence and funding

| Attack | Precondition | Effect | Defence (implemented) | Residual |
|---|---|---|---|---|
| Team holds `>= T` seats | team claims seats faster than outsiders arrive | colluding keepers learn secrets early (§4.1 grinding); the threshold argument is process-only | seat table with funding source (`frontend/src/data/seats.json`, `/judges` seat table); TEAM cap of 2 as a target (SPEC §2.16); seat rotation to outsiders as they come; reverify R17/R20 compute the status from chain data and fail on a mismatch | **OPEN — the live state:** 4 TEAM seats, 0 OUTSIDE, seat 5 empty. The outside program (`docs/OUTSIDE_ANCHOR.md` Path A) has no volunteer yet; the ask must be sent by the project owner (an agent ask carries no weight) |
| Team funds an "outside" seat | team pays the bond for a counted seat | false independence claim | funding trace per seat (`fundedBy` / `fundingGroup` in `seats.json`; `ops/funding-trace.mjs`); the OUTSIDE definition excludes team-funded seats explicitly, and a relabelled team account is recorded as fraud against the jury, not a flip (`docs/OUTSIDE_ANCHOR.md`) | none if the trace is published; the trace itself is only as good as the funding history it shows |
| Seat claimed with a stolen or shared key | key leak (see §6) | attacker holds the seat until the epoch ends | seat claims and leaves are ML-DSA-87-signed with deadlines; the registry freezes epochs (`KeeperRegistry.sol` `freeze`); a seat's bond is slashable | a leaked keeper key is usable until the seat is left or the epoch freezes; keeper keys hold a 1 QOR bond each |

## 5. Quantum table (SPEC §2.11)

| Claim | Status |
|---|---|
| ML-DSA-87 (algo id 1) on every authenticated action: commit, ack, seat claim/leave, raffle entry; pk exactly 2,592 B, sig exactly 4,627 B | enforced (`PqLib.sol:19-21`, length gates); live proof in `docs/PQ_CHECKLIST.md` Q1–Q3, Q8–Q10 (round-2 guest commit tx `0x62c37658…` verified through the live `0x0A01` precompile) |
| `keyStatus` decoded as the full 4-tuple `(registered, algoId, pubkey, possessionProven)` | enforced (`PqLib.sol:77-127`); live vectors in `docs/PROBES.md` P20 |
| QoreSign message exactly 99 bytes (`"qorechain-msg-v1\|qorechain-diana\|0x"` + 64 lowercase hex) | enforced (`PqLib.sol:128-148`); round-2 commit accepted it on chain (Q8) |
| ML-KEM-1024 sealing of shares (KEM-only, 160 B plaintext → 1,848 B envelope) | enforced in the keeper path (`keeper/lib/seal.mjs`); live envelopes exist in rounds 6–13 (Q12) |
| ML-KEM is not a harvest-now-decrypt-later defence here | disclosed in README, SPEC §2.1, and §1 above; enforced by `scripts/claim-lint.sh` (no unqualified quantum-safe-randomness claim) |
| Relayer secp256k1 key broken by Shor | irrelevant to correctness: every relayed payload is authenticated by ML-DSA-87 or by a hash preimage (Q17); a broken relayer key can only spam or censor inside its scoped window |
| drand (BN254, CLASSICAL) mixing | **not shipped:** no Mode C code exists in the repo (Q18); evmnet beacon constants match (P18 INFO) but on-chain verification has not run. Any future mix is labelled CLASSICAL and never in the core path |
| No hybrid-verify precompile, no ML-KEM precompile | the contract cannot check that an envelope decrypts (Q20) — the dealing residue in §4.1 |
| QoreX signing of digests | **UNPROVEN:** the QoreX Chrome extension has no testnet toggle, so browser-held keys sign in practice (`docs/QOREX_PROBE.md`); the live probe is browser-gated (see §7) |

## 6. Failure cases (workshop requirement)

| Case | What happens | Mitigation / recovery |
|---|---|---|
| Key leak (browser master key leaked) | an attacker can sign as that guest or anchor for the rest of the key's life | keys are per-device; no funds sit on guest/anchor signing keys (bonds refund to a separate `refundTo` bound in the signed digest); rotate by registering a fresh key and abandoning the leaked one; a leaked keeper key is usable until the seat is left or the epoch freezes (§4.5) |
| Failed call (relayer simulation refuses) | 422 `SimulationReverted`, nothing sent, 0 QOR spent | the client polls the job (`/api/jobs/:id`); the keeper retries or the payload is fixed and resubmitted. Live proof: P15 (see §4.3) |
| Wrong batch (analogue: inconsistent dealing) | anchor dealt shares inconsistent with its commitments | proven on chain by `reconstruct`; the bond is forfeited; the round proceeds without the anchor (attack-lab A6) |
| Window expiry (EVM window dead) | commits rejected "Missing or invalid parameters" | renewal workflow opens a new window and the client waits ~10 s (`renew-window.yml`); self-relay uses the caller's own window |
| Keeper offline | its acks and shares are missing | `A = 4` of 5 tolerates one withholding keeper; if more are down, the round fails safe (Failed, not a wrong value) |
| All keepers offline | no acks, no reconstruction | rounds finalize Failed or anchors are excluded; no value is produced rather than a bad one; the driver finalizes the stale round on its next sweep |
| Relayer down | relayed commits stop | self-relay (direct sends from `keeper/` scripts); reads still work (`/api/round`, views); rounds already open proceed through their windows |
| RPC rate limit (Cloudflare 1015) | reads and sends stall for minutes | spaced calls + jitter retry; server-cached round data; the chain itself is unaffected |
| Chain upgrade (precompile layout change) | `PqLib` staticcalls return unexpected data | fail-closed: any doubt gives `false` / `KeyUnavailable`, never a pass (`PqLib.sol:64-76`, `:78-127`); nothing passes on a changed precompile |
| Round spam (empty rounds) | an opener creates rounds nobody joins | rounds with zero commits finalize Failed (rounds 1, 10, 14); opening is permissionless by design and costs the opener gas; the driver opens on an hourly cadence only |
| Epoch-boundary stall | `openRound` blocked for up to `L` blocks at an epoch boundary | documented; the UI explains the wait; total round length `L = 230` blocks (~5.5 min) bounds the stall |

## 7. Residual risks — open items

These are open at writing (2026-11-29). None is hidden; each names its
owner or its blocker.

1. **No outside anchor or keeper yet.** The A/B pairs (9/11, 12/13) are
   100% operator-run: same house anchor `0xE173…`, same house guest, TEAM
   keepers, TEAM driver. A hostile reviewer cannot distinguish a genuine
   abort from a staged one. Owner: the project owner must send the
   Path A ask (`docs/OUTSIDE_ANCHOR.md`); fallback is 30 Nov EOD.
2. **Q14 — no router fulfil on LIVE.** This described the router as it
   stood at head 10,960,060 (read 2026-11-29 ~10:50 EET), when LIVE
   `nextId()` was 0; the LAB router was 0 too. The live-stack fulfil that
   closed it is recorded below.
   Attempted 2026-11-29 by Builder 1 #7: no round is open
   (`openRoundFor(30) = 0`, `lastRound` 14 Failed) and no funded signing
   key is available to this session (the house secrets directory from
   the A/B pair run no longer exists on this machine; no key material
   is present in the repo or the environment). `request()` would open
   a fresh round itself, but the round would then need the full
   house-runner lifecycle to finalize, which needs those same keys.
   Blocker: funded sender + house runner keys.
   RESOLVED 2026-11-29 (team run): request 3 on the LIVE router was
   fulfilled. Consumer `0x2a55363d8159a2fc8cc13a00ef4bdc8a88623097`
   received the round-3 randomness, result
   `0x3fa4d831e90ad0f92557eff56120fe948e0246ee3ea12699026c2f21162ff5fa`,
   in tx `0x79b08120cca275dcf092bf3b4acc8f9c43371721de8db3240407a854c8a49f21`
   at block 10,994,238 (requested at block 10,994,046).
   Also proven by the live suite (Q14): request 4 bound to round 27,
   round finalized with the recomputed value, router fulfil
   [`0xedc11329…e7ff`](https://astragal-app.vercel.app/tx/0xedc11329a5e6b757910e642362e7871a897dd01822cae83f17d4a3166ba2e7ff)
   (block 10,982,808): on-chain result equals the locally derived
   `derive(value, consumer, salt)`, `callbackOk` true.
3. **Q15 — no expired-deadline transaction mined.** The ordering is
   confirmed in code (`Astragal.sol:273` `Expired` before `:277`
   `_requireSig`) but no such transaction exists. Attempted 2026-11-29:
   no open round with a usable commit window exists (see item 2), and
   no funded sender is available to this session to submit the
   reverting call. Blocker: open round + funded sender.
   RESOLVED 2026-11-29 (live suite, `contracts/live/run.mjs`): round 28
   was opened, then a validly signed and a garbage-signed `commitGuest`
   were sent after `commitEnd`. Both mined as reverts (status 0):
   [`0xbb04fda8…a1e7`](https://astragal-app.vercel.app/tx/0xbb04fda89eb78a87ac662de00fb59b524b949aade3f502083e31fd226752a1e7)
   (block 10,982,811) and
   [`0x986da68b…9a76`](https://astragal-app.vercel.app/tx/0x986da68bd0235e43cb1a9783edfc54fbcc0303346b5db5ad95148c57e7fc9a76)
   (block 10,982,812). An `eth_call` at the mined block also reverts
   `Expired`. Record: `evidence/live-suite/Q14_Q15.json`.
4. **Q3 A3 — no live refused legacy commit.** The only legacy account
   is the main test wallet (deployer `0x8ab5…`,
   `possessionProven=false`, P20 live read); attempting the refusal
   needs its ML-DSA secret to sign the digest, which lives only in the
   owner's seed material and is not available to this session. No
   legacy-registration tooling (`MsgRotatePQCKey` / v1 registration)
   exists in the repo. Blocker: owner-held legacy key.
5. **Browser-gated probes (not runnable by an agent):** QoreX
   `signArbitrary` live probe (`docs/QOREX_PROBE.md`); P12–P14/P16. The
   QCAI dashboard audits have since run (2 Dec 2026, `docs/AUDIT.md`);
   there is no human audit, so the contracts are testnet code — the
   coverage gate is met in substance (219 tests, 93.57% lines /
   92.87% statements / 93.65% branches / 97.31% functions in
   `docs/COVERAGE.md`; 13 uncovered src branches, 9 attribution
   artifacts + 4 unreachable guards) but not by the literal 100%
   reading of gate 3.G.
6. **Driver PAUSE semantics** (§4.3): pause stops the driver, not the
   system. Open rounds stay open; direct relayer calls continue; an
   in-flight run is not cancelled.
7. **Reconstruct gas:** the runner limit halving (500,000 → 250,000,
   §4.3) is measured but its live saving is unproven until the next
   pair run shows a 125,000-gas receipt. The relayer
   `GAS_RECONSTRUCT` is now also 250,000 (Builder 2 #2, 2026-11-29 —
   was 88,000, 9.5% headroom over the measured 80,384-gas true cost);
   the same audit raised the seven other thin relayer limits to ≥50%
   headroom (see §4.3). Live proof of the relayer path at the new
   limits is still owed: no relayer-driven reconstruct has run yet.
8. **Docs staleness:** `/lab` copy still names rounds 9/11 against
   12/13 data (J1-16, deploy-blocking); `rounds.json` stops at 13
   while round 14 already Failed (J1-16b). The live frontend still
   serves the pre-pair build (Vercel free cap 100/100 until the
   30 Nov reset); the deploy after the reset must be re-checked live.
9. **`contracts/live/run.mjs` does not exist.** The live suite that
   Q14/Q15 were owed with was never written; the attempts in items
   2–3 were manual probes, not a suite run.

## 8. How to check this document

- `node ops/reverify.mjs` (21 passed / 0 failed / 0 skipped with `API_URL` set, 2 Dec 2026) re-checks the pair, the
  archives, and the seat counts from chain data, and since R6 to R8 it
  recomputes share commitments, envelope roots and ack counts for the newest
  rounds from the core's own logs.
- `bash scripts/claim-lint.sh` (normal + `--strict`) must pass on this
  file and the rest of the repo.
- `forge coverage --ir-minimum` reproduces `docs/COVERAGE.md`;
  `FOUNDRY_PROFILE=coverage forge test --via-ir` is 219 passed.
- Every transaction cited here is on Diana (chain id 9800) and
  viewable at the proof endpoint `https://astragal-app.vercel.app/tx/<evm-hash>`
  (live Diana receipt + the explorer's Cosmos hash — the explorer alone cannot resolve an EVM hash; see evidence/proof-links/PROOF_LINKS.md).
