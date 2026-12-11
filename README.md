<div align="center">

<img src="docs/media/cover.png" alt="Astragal: a post-quantum randomness beacon for QoreChain. Round 69: the QoreX wallet's ML-DSA-87 signature, checked on chain by pqcVerify" width="900">

# Astragal

[![Live demo](https://img.shields.io/badge/live%20demo-astragal--app.vercel.app-1f44c4)](https://astragal-app.vercel.app)
[![CI](https://github.com/mohamedwael201193/astragal/actions/workflows/ci.yml/badge.svg)](https://github.com/mohamedwael201193/astragal/actions/workflows/ci.yml)
[![reverify](https://github.com/mohamedwael201193/astragal/actions/workflows/reverify.yml/badge.svg)](https://github.com/mohamedwael201193/astragal/actions/workflows/reverify.yml)
![Track: Quantum Pass](https://img.shields.io/badge/track-Quantum%20Pass-1f3a8a)
![Chain: QoreChain Diana testnet 9800](https://img.shields.io/badge/chain-Diana%20testnet%209800-0b7a5a)
[![QCAI: 72 and 75](https://img.shields.io/badge/QCAI-72%20%2F%2075%20MEDIUM-a16207)](docs/AUDIT.md)
![Foundry: 226 tests](https://img.shields.io/badge/foundry-226%20tests%20pass-4b5563)
![Signatures: ML-DSA-87](https://img.shields.io/badge/signatures-ML--DSA--87-6d28d9)
![License: MIT](https://img.shields.io/badge/license-MIT-lightgrey)
![Testnet only](https://img.shields.io/badge/testnet-only-b45309)

**A many-party, post-quantum randomness beacon for QoreChain.**
Anyone adds entropy from a phone. Bonded anchors deal verifiable shares to a keeper committee. A sealed round yields one 32-byte value that no single party can predict, that an aborting anchor cannot withhold, that any contract reads with one call, and that a browser recomputes.

Scaffolded with `npx create-qorechain-dapp apps/web --template viem-wagmi --network testnet` (folder [`apps/web`](apps/web)). What every round proves on chain: each contribution carries an ML-DSA-87 signature that the core checks with pqcVerify, a late or forged one is refused, a silent anchor's secret is rebuilt by the keepers, and the final 32 bytes recompute in a browser from the chain's logs. The limit: today every keeper seat, the anchor and the relayer are run by us ([who and how funded](#at-a-glance)). ML-KEM protects at round time only.

**Track: Quantum Pass** &nbsp;|&nbsp; QoreChain Diana testnet (EVM chain id 9800) &nbsp;|&nbsp; MIT License

[Live app](https://astragal-app.vercel.app) &nbsp;|&nbsp; [Join with QoreX](https://astragal-app.vercel.app/add) &nbsp;|&nbsp; [For judges](https://astragal-app.vercel.app/judges) &nbsp;|&nbsp; [Live API health](https://astragal-api.onrender.com/api/health) &nbsp;|&nbsp; [Demo film (2:59)](docs/media/astragal-demo.mp4)

</div>

## Contents

1. [Astragal in 60 seconds](#astragal-in-60-seconds)
2. [At a glance](#at-a-glance)
3. [Verify it in two minutes](#verify-it-in-two-minutes)
4. [Quantum Pass checklist](#quantum-pass-checklist)
5. [The problem](#the-problem)
6. [The solution](#the-solution)
7. [How a round works](#how-a-round-works)
8. [Why an aborting anchor cannot withhold](#why-an-aborting-anchor-cannot-withhold)
9. [Deep QoreChain integration](#deep-qorechain-integration)
10. [QoreX and the create-qorechain-dapp starter](#qorex-and-the-create-qorechain-dapp-starter)
11. [Contracts and addresses](#contracts-and-addresses)
12. [Testnet addresses](#testnet-addresses)
13. [Proofs, each with a link](#proofs-each-with-a-link)
14. [Verify it yourself](#verify-it-yourself)
15. [Use the randomness in a contract](#use-the-randomness-in-a-contract)
16. [The app](#the-app)
17. [What we used](#what-we-used)
18. [Run and test](#run-and-test)
19. [Repository map](#repository-map)
20. [Credits](#credits)
21. [License](#license)

More documents: the [documentation index](docs/README.md), [troubleshooting and re-checking](docs/TROUBLESHOOTING.md), [contributing](CONTRIBUTING.md) and [security reports](SECURITY.md).

## Astragal in 60 seconds

| Question | Short answer | Check it |
|---|---|---|
| What is it? | A post-quantum randomness beacon for QoreChain, where `BLOCKHASH` is 0. Anyone adds entropy from a phone; any contract reads the 32-byte value. | [Live app](https://astragal-app.vercel.app) |
| What does a round prove on chain? | Every commit carries an ML-DSA-87 signature that the core verifies with `pqcVerify`; a late or forged commit reverts; the value recomputes in your browser. | [/verify](https://astragal-app.vercel.app/verify), [`docs/THREAT_MODEL.md`](docs/THREAT_MODEL.md) |
| Who runs what today? | We do. 4 of 5 keeper seats, the anchor and the relayer are ours; no outside party has joined yet. The beacon is not yet independent of us. | [/judges](https://astragal-app.vercel.app/judges), [`evidence/funding-trace.json`](evidence/funding-trace.json) |
| What does ML-KEM protect? | Keeper shares while a round is open. Secrets become public minutes later, so this is not a harvest-now-decrypt-later defence. | [Known issues](docs/KNOWN_ISSUES.md) |
| How do I re-check it myself? | `node ops/reverify.mjs` (Node 20, no install, read-only): code hashes, recorded txs, and R6 to R8 re-deal shares, re-hash envelope roots and recount acks from the core's logs. | [`ops/reverify.mjs`](ops/reverify.mjs) |
| Tests? | 226 Foundry tests pass, including attack-lab cases. | [`docs/COVERAGE.md`](docs/COVERAGE.md) |
| Audit status? | No human audit. QCAI ran twice on 2 Dec 2026: 72/100 and 75/100 with 11 findings; we checked each against the code: 9 false positives or not applicable, 2 real limits, documented with tests and not fixed in the deployed contracts. | [`docs/AUDIT.md`](docs/AUDIT.md) |
| Where is it live? | Diana testnet, EVM chain 9800, core `0x30bc333b19ad70d485ed7526443b0fb530980e37`. Testnet only. | [Live API health](https://astragal-api.onrender.com/api/health) |

<div align="center">

[![Demo film: a real QoreX wallet adds randomness to a live Astragal round on Diana testnet (2:59, narrated)](docs/media/astragal-demo-thumb.jpg)](docs/media/astragal-demo.mp4)

**Demo film, 2:59, narrated, captions in [`astragal-demo.srt`](docs/media/astragal-demo.srt).** Recorded in Chromium on the live app (deployment of commit 58ef35c), with the browser window on the left and an explanation panel on the right. First a scroll through the home page: the problem, the four windows, the signature check, the 32-byte value, abort resistance and who operates what. Then the full flow with the real QoreX 0.4.6 extension on 2 Dec 2026: connect (ML-DSA-87 public key, 2,592 bytes), hybrid tx [`7C061F81…FCFFE53E`](https://explore.qore.network/tx/7C061F8150C17C75118BC9D1CD01BC39856C0D5610DA64B39B08F239FCFFE53E) (block 11,134,884, fee 0.045 QOR, read back as verified, marked quantum-safe on the explorer), a QoreX-signed commit to live round 126 [`0x7949ef97…38854e`](https://astragal-app.vercel.app/tx/0x7949ef97618536298ec8da409a0e27970c1e7033735461d8bde9e3ac3838854e) (block 11,134,908; QoreX signs only the digest of the commitment hash, the secret stays on the device until the reveal), the automatic reveal [`0x1bfb950d…8ecb5f`](https://astragal-app.vercel.app/tx/0x1bfb950d3ad6ba0ec7777f971f4a57f64b845716c405b49955025ab27e8ecb5f), the in-browser recompute of round 126 on /verify (value 0x5fad…b2f0), and the live checks on /judges. Every hash on screen is real.

</div>

---

## At a glance

- **Starter, checked by hand:** [`apps/web`](apps/web) is the output of `npx create-qorechain-dapp apps/web --template viem-wagmi --network testnet`, structure kept. It lists QoreX first (`@qorechain/qorex-rainbowkit`) and sends the hybrid transaction through `window.qorex.native.signAndBroadcast`. Run it: `cd apps/web && npm ci && npm run dev`. The main app in [`frontend/`](frontend) does the same on [`/add`](https://astragal-app.vercel.app/add).
- **What a round proves today, checked on chain:** every commit is signed with ML-DSA-87 and verified by the core through pqcVerify against the signer's registered key; a commit after the deadline reverts before any signature is read ([round 28](evidence/live-suite/Q14_Q15.md)); an anchor that goes silent after committing cannot withhold its secret, because three keeper shares rebuild it ([fault and control pair](#the-fault-and-control-pair-earlier-deployment-core-0xd800512a7a9437d5645102310f84c5d6a4c09a74)); and the final value is the XOR of the revealed secrets, recomputed in your browser on [`/verify`](https://astragal-app.vercel.app/verify).
- **Who runs every actor today: us.** All four occupied keeper seats (seat 5 is empty) are operator-run seats, each bonded with 1 QOR from the deployer `0x8ab5CE4fcd45cC69FEe31Ea6E9e6222C1e18bBDd` ([funding trace](evidence/funding-trace.json), [live seats](https://astragal-api.onrender.com/api/seats)). The one bonded anchor `0x00631C02180B765846C1be71E1B58Bf5AC92688c` and the relayer `0xafeA4993Ad72CE1b8f48C4a07842f25CaD7c75BE` are ours, and so are the named guests (the live-suite guest and both QoreX wallets). Three more guest keys committed in rounds 34, 36 and 65; they were made in a browser on `/add`, which asks nobody who they are, so we do not count them as outside participants. No outside anchor or keeper exists. This testnet is operator-run and open to bond, shown live on [`/judges`](https://astragal-app.vercel.app/judges). The threshold argument only holds once seats are held by independent parties; until then bias is priced, not removed.
- **ML-KEM protects at round time only.** Keeper shares are sealed with ML-KEM-1024 so nobody can read them while the round is open. Every secret becomes public minutes later, when it is revealed or reconstructed. This is not a harvest-now-decrypt-later defence.

**What each part binds**

| Property | Bound by | Where |
|---|---|---|
| Content: which secret | the commit hash `keccak256(DOM_SECRET, chainid, core, round, account, s)`; the reveal must match it | `contracts/src/Astragal.sol`, `packages/proto/src/digests.mjs` |
| Authorship: who committed | an ML-DSA-87 signature over a 99-byte digest message, verified on chain by `pqcVerify` (0x0A01) against the key `pqcKeyStatus` (0x0A02) returns; the core requires registered, ML-DSA-87, 2,592 bytes and possession proven | `contracts/src/PqBase.sol` `_requireSig` |
| Ordering: when | block-number windows (commit, ack, reveal, reconstruct); a late call reverts `Expired` before any signature check. The core contracts read `block.number` and no other block field (the probe in `contracts/src/probe/` reads the others on purpose, for [`/broken`](https://astragal-app.vercel.app/broken)) | `Astragal.sol`, `KeeperRegistry.sol` |
| Confidentiality of shares, during the round only | ML-KEM-1024 envelopes to each keeper's registered key | `keeper/lib/seal.mjs` |

Sizes are paid in full: each signature is 4,627 bytes and each key 2,592 bytes; one on-chain verify measured a minimum of 315,130 gas ([`evidence/p6-verify-gas.json`](evidence/p6-verify-gas.json)).

**The relayer's window is a budget.** The relayer sends only payloads that already carry an ML-DSA-87 signature or a hash preimage, inside a scoped EVM authorization window. Read at block 11,116,322 from [`/api/health`](https://astragal-api.onrender.com/api/health): 12,928 blocks left (expiry near block 11,129,250), 481 transactions left, about 2 QOR of value left. A scheduled job ([`renew-window.yml`](.github/workflows/renew-window.yml)) checks it every two hours and opens a new 17,280-block, 500-transaction window when fewer than 8,000 blocks are left. Expiry is a real failure mode here: when the keeper windows lapsed at block ~11,012,490, the chain refused their sends (`-32602`) and round 21 ended `Failed` ([known issues](docs/KNOWN_ISSUES.md)).

**Failure cases**

| Case | What happens | Shown by |
|---|---|---|
| An anchor goes silent after committing | Keepers post 3 of 5 shares, the contract reconstructs its secret, the value still finalizes | Live pair, [fault and control rounds](#the-fault-and-control-pair-earlier-deployment-core-0xd800512a7a9437d5645102310f84c5d6a4c09a74) |
| A commit arrives after the deadline | Reverts `Expired` before the signature is read, even with a garbage signature | Live, round 28: [`0xbb04fda8…a1e7`](https://astragal-app.vercel.app/tx/0xbb04fda89eb78a87ac662de00fb59b524b949aade3f502083e31fd226752a1e7), [`0x986da68b…9a76`](https://astragal-app.vercel.app/tx/0x986da68bd0235e43cb1a9783edfc54fbcc0303346b5db5ad95148c57e7fc9a76) |
| The relayer's secp256k1 key leaks | The thief can spend the window's budget on gas, censor or spam; it cannot forge a commit, ack or reveal, because each is checked against an ML-DSA-87 key or a preimage | Foundry attack lab A1 (forged commit reverts `BadSignature`); not run live |
| A keeper window expires | The chain refuses the keeper's sends; the round cannot certify and ends `Failed` | Recorded, round 21 ([known issues](docs/KNOWN_ISSUES.md)) |
| A keeper is offline | An anchor is certified only with 4 acks, so with four seats occupied one keeper missing in the ack window leaves it uncertified. After certification any 3 of 5 shares reconstruct a silent anchor, so two offline keepers would stop reconstruction | Recorded: round 21, no keeper could ack. Reconstruction: `Shamir.t.sol` (all 10 three-subsets) |
| A consumer's callback fails | The router records the result anyway; the consumer's own gas cap bounds the call | Live, round 26 with too little callback gas ([live suite](evidence/live-suite/Q14_Q15.md)) |

Full threat model: [`docs/THREAT_MODEL.md`](docs/THREAT_MODEL.md).

## Verify it in two minutes

No keys, no funds. From a clone of this repo (Node 20+). The last recorded run, with `API_URL` set, is in [`evidence/reverify/latest.txt`](evidence/reverify/latest.txt): 21 passed, 0 failed, 0 skipped.

```bash
node ops/reverify.mjs        # R6-R8 re-deal shares, re-hash envelope roots and recount acks from the core's logs; 12 contracts: runtime code vs recorded keccak; every README tx re-read with its recorded status; the fault and control values vs the chain
curl -s https://astragal-api.onrender.com/api/health   # head block, relayer, the window's remaining blocks, transactions and value
curl -s https://api-testnet.qore.host/cosmos/tx/v1beta1/txs/E195234BD04024FB3BB02311586C02843EAA7358CC3C80A5C7C8A1E37C799124 | grep -o '"pqc_hybrid_verify".\{0,300\}'   # the QoreX hybrid tx, as the validators recorded it
```

Or in the browser:

1. **Watch** the [2:59 demo film](docs/media/astragal-demo.mp4): a real QoreX wallet, one hybrid transaction read back, a QoreX-signed commit to live round 126, its reveal and the browser recompute.
2. **Open [`/judges`](https://astragal-app.vercel.app/judges)** and press **Check on chain** and **Re-read the receipts**: every Quantum Pass item and the live-suite results are re-read from Diana now, nothing is hard-coded to pass.
3. **Open [`/add`](https://astragal-app.vercel.app/add) with QoreX** on Diana: connect, approve one 1 uqor self-send, and the page reads the same hash back from the chain with `pqc_hybrid_verify`.
4. **Open [`/account`](https://astragal-app.vercel.app/account?a=qor1m9rrmauflh7lkgh2fnpp3q5ggs7vlkf6xz76j6)** with any address: the page checks its key with the core's own gate and lists every round its entropy went into.
5. **Open [`/verify?round=69`](https://astragal-app.vercel.app/verify?round=69)**: the browser recomputes the finalized value of the QoreX round from public logs, step by step.

## Quantum Pass checklist

Each line is a requirement from the Build Before Q-Day rules, prizes and FAQ, with the evidence that meets it. Every hash opens the in-app proof page, which reads the transaction live from Diana.

| Requirement | Evidence |
|---|---|
| Use `create-qorechain-dapp` | `apps/web` is the scaffolder's output, structure kept: `npx create-qorechain-dapp apps/web --template viem-wagmi --network testnet` ([section](#qorex-and-the-create-qorechain-dapp-starter)) |
| Connect QoreX | [`/add`](https://astragal-app.vercel.app/add) opens on a QoreX path when the extension is present: connect, then sign. `apps/web` lists QoreX first through `@qorechain/qorex-rainbowkit` |
| Deploy on testnet | 12 contracts on Diana (EVM chain id 9800), [table below](#contracts-and-addresses) |
| One hybrid-signed transaction through QoreX | [`67E65E3F…01D7`](https://astragal-app.vercel.app/tx/67E65E3FB248F56CD6D072BB5B1E11D9B41B34CECAE567347B7F18D078FE01D7), block 11,109,965, sent from `/add` with QoreX 0.4.6, code 0, `pqc_hybrid_verify` = verified, algorithm dilithium5 (ML-DSA-87), `PQCHybridSignature` extension present |
| "Sends a hybrid post-quantum transaction and reads it back from the chain" | After QoreX replies, `/add` fetches the same hash from Diana REST (`/cosmos/tx/v1beta1/txs/<hash>`) and shows the code, block, the `pqc_hybrid_verify` event and the extension. It does not trust the wallet's reply alone |
| QoreX key used by the app itself | The same QoreX wallet joined live round 69: QoreX signed the round digest with ML-DSA-87 (`signArbitrary`, 4,627-byte signature), the core checked it on chain with the PQC precompile. Commit [`0xd83c67e4…91c1`](https://astragal-app.vercel.app/tx/0xd83c67e43553822e68aac62ee2b5a89c11f0466e3e03ae6f3b337c74098891c1), reveal [`0xaa270676…3319`](https://astragal-app.vercel.app/tx/0xaa270676aa7584b0e9e294119da855a73fdc95da3309890952e8263be0883319), round 69 finalized with `guestsIncluded` = 1 |
| Testnet addresses | [Testnet addresses](#testnet-addresses), including both QoreX wallets |
| Licence, kits credited | MIT ([`LICENSE`](LICENSE)); [Credits](#credits) |

---

## The problem

Onchain randomness has to survive three attacks at once.

- **Prediction.** Block fields such as `blockhash` or `prevrandao` are visible to the party that produces the block. A game that reads them can be steered.
- **The last revealer.** In plain commit-reveal, the final party sees every other secret, then chooses to reveal or to walk away. Walking away is free, so one bit of the result is theirs.
- **The signature gap.** A beacon whose inputs are signed with classical keys can be hijacked the day those keys fall. A randomness source that outlives its signatures needs post-quantum authentication from the first block.

## The solution

Astragal is a shared round value built so that each of those attacks has a price or a dead end.

| Attack | What Astragal does |
|---|---|
| Prediction | The value is `keccak256` over a XOR of hidden 256-bit secrets. No block field is read anywhere in the logic. All windows are block numbers. |
| The last revealer | Every anchor deals a Shamir 3-of-5 sharing of its secret, each share sealed with ML-KEM-1024 to a bonded keeper committee. If an anchor goes silent, three keepers post shares and the contract reconstructs the secret on chain. The output is unchanged. The anchor loses 10% of its bond. |
| The signature gap | Every commit, ack and seat claim is an ML-DSA-87 signature, checked on chain by QoreChain's PQC precompile against a key with proven possession. The relayer holds a classical key, but it only forwards payloads that are already authenticated, so a broken relayer key cannot forge anything. |

Two kinds of contributor feed a round:

- **Guests** add entropy from a phone in one tap. The key is made in the browser, the relayer pays gas, no QOR is needed.
- **Anchors** are bonded dealers. They carry the bias-resistance claim. One honest anchor is what the guarantee rests on, and `isStrong(round)` tells a consumer whether a round had one.

Everything is public chain data. The `/verify` page rebuilds the 32-byte value in your browser from the logs.

![Astragal architecture](docs/diagrams/astragal-architecture.svg)

## How a round works

![Round lifecycle](docs/diagrams/astragal-round-lifecycle.svg)

LIVE windows are read from the deployed core: commit 100 blocks, ack 60, reveal 30, reconstruct 40, minimum 30 blocks between two `openRound` calls. A block is about 1.4 seconds.

1. **Commit.** A guest signs `digestGuest` with ML-DSA-87 and posts a commit hash. An anchor posts a bond (0.2 QOR on LIVE), a commit hash, a hash of five share commitments, and five sealed envelopes of 1,848 bytes. `envelopesRoot` binds the envelopes on chain.
2. **Ack.** Each keeper opens its envelope, checks the share against the on-chain share commitment, and acks only on a match. Four acks certify an anchor. Guests reveal their preimages in this window.
3. **Reveal, or reconstruct.** An honest anchor calls `revealAnchor`. A silent anchor is rebuilt by three keepers calling `postShare`, and the contract interpolates and checks the secret against its commit. Inconsistent dealing is provable on chain and forfeits the whole bond.
4. **Finalize.** `finalize` is permissionless. The value is

   `keccak256(abi.encode(DOM_OUT, chainid, core, round, acc, anchorsIncluded, guestsIncluded))`

   where `acc` is the XOR of one domain-separated term per included contributor. The XOR is order independent, so there is no ordering game. Each term is bound to the dealer address and the round.

Digests bind domain, chain id, contract, round, signer and content. A signature from another round, another instance or another message kind fails `BadSignature`.

## Why an aborting anchor cannot withhold

![Abort resistance](docs/diagrams/astragal-abort-resistance.svg)

The A/B fault pair is two real rounds on the same chain. In the first, a bonded anchor commits, is acked, and then never reveals. Keepers post shares and the contract reconstructs. In the second, the same anchor, in the same position, reveals its own secret normally. Both rounds count one anchor and one guest, both end `Finalized`, and in both the recompute from public logs matches the chain value byte for byte. See the [proof table](#proofs-each-with-a-link) for every transaction hash.

Bias costs money. Each adversarial bit needs an anchor to forfeit its bond. In plain commit-reveal the same bit is free.

Bond accounting at settlement, from `SPEC.md` section 2.8:

| Anchor state | Bond result |
|---|---|
| Revealed, or not certified | refunded in full |
| Reconstructed | refunded minus 10%; the 10% goes to the keepers that posted valid shares |
| Fraud (inconsistent dealing proven) | forfeited; 10% to the settler, the rest burned |
| Certified, never revealed, reconstruction fails | forfeited; every acking keeper that did not post is slashed 0.5 QOR |

## Deep QoreChain integration

Astragal is built on QoreChain primitives, not around them.

**Post-quantum signatures on chain.**
- ML-DSA-87 (FIPS 204, level 5): public key 2,592 bytes, signature 4,627 bytes, algorithm id 1.
- The core calls the PQC verify precompile at `0x0000000000000000000000000000000000000a01` and the key-status precompile at `0x0000000000000000000000000000000000000a02`. Both addresses are constructor immutables and appear as lowercase literals in the runtime code. They are readable from the deployed core: `VERIFY_PC()` and `KEYS_PC()`.
- `PqLib` decodes `keyStatus` as the full four-field tuple and accepts only `registered && algoId == 1 && possessionProven && pubkey.length == 2592`. Length checks run before any precompile call. Both static calls fail closed.
- The signed message is the exact 99-byte QoreSign form: `qorechain-msg-v1|qorechain-diana|0x` followed by 64 lowercase hex characters of the digest.
- Keys are registered with proof of possession (`MsgRegisterPQCKeyV2`) through `@qorechain/sdk`.

**Post-quantum key exchange.**
- Keepers register ML-KEM-1024 keys in QoreChain's on-chain KEM registry. The keeper CLI performs the registration, and the app pins each seat to its registered key hash (`kemPinOk` in `/api/seats`).
- Shares are sealed with `@qorechain/qoreseal` in KEM-only mode to the keeper's registered key. A 160-byte share plaintext becomes a 1,848-byte envelope (56 + 1,632 + 160).

**EVM windows and the relayer.**
- The relayer opens an EVM window through the PQC module and pays gas inside it. The window is capped by transaction count, maximum value and blocks. It carries no target allow-list; the backend relays calls only to the fixed Astragal contract addresses in its config. `/api/health` reports it live: remaining blocks, remaining transactions, remaining value.
- Every payload the relayer forwards is authenticated by an ML-DSA-87 signature or a hash preimage.

**Addresses and proof links.**
- QoreChain accounts are bech32 `qor1...`. The backend derives `qor1` addresses from `0x` addresses with the SDK-verified encoder and checks them against five oracle vectors.
- The Diana explorer indexes Cosmos transaction hashes. The backend proof endpoint returns, for any EVM hash, the live receipt, the derived Cosmos hash and the explorer link: `/api/proof/tx/<evm-hash>` and `/api/proof/address/<0x-address>`. All 127 cited transactions in `evidence/proof-links/cosmos-hashes.json` were derived and matched. For the EVM hash itself, QoreChain's Dashboard explorer renders it at `https://dashboard.qorechain.io/explorer/tx/<evm-hash>` after one Testnet click in its header.

**Contract size.** Diana enforces the 24,576-byte contract limit at execution. The core was split into core, settlement, views and two linked libraries. The live core is 22,045 bytes. The split is documented as a measured probe in `docs/PROBES.md` (P7).

**Chain-first engineering.** Twenty-five probes (`docs/PROBES.md`) measured the real chain before any contract was written: window limits, gas for 4,627-byte signature checks, log retention, rate limits, contract-size behavior, and the real API names in the PQC and seal packages.

## QoreX and the create-qorechain-dapp starter

The Quantum Pass asks the app to connect QoreX itself. That connection lives in `apps/web`, which is the output of the official scaffolder, kept in its own folder with its structure intact:

```bash
npx create-qorechain-dapp apps/web --template viem-wagmi --network testnet
cd apps/web && npm ci && npm run dev
```

It lists QoreX first (through `@qorechain/qorex-rainbowkit`) and any other injected wallet second, defaults to QoreChain testnet (EVM 9800), reads the account's EVM authorisation window over the native-lane REST API, and sends one native-lane transaction through `window.qorex.native.signAndBroadcast` on `qorechain-diana`.

The main app goes further. On [`/add`](https://astragal-app.vercel.app/add), QoreX is the default path when the extension is installed, and each step is a stepper that moves only on real chain data (waiting, signing, confirmed):

1. **Connect.** `window.qorex.native.enable` and `getKey` return the `qor1` account. The app decodes it to its `0x` form and reads its PQC key status from the key-status precompile.
2. **Hybrid transaction, read back.** A 1 uqor self-send with memo `astragal:qorex` goes through `signAndBroadcast`. The app prints the wallet's reply (hash, code, `shield`), then fetches the same hash from Diana REST and shows the `pqc_hybrid_verify` event (status, algorithm) and whether the `PQCHybridSignature` extension is in the body. Shield `shielded` is the only reply called hybrid.
3. **Join the live round with the QoreX key.** QoreX `signArbitrary` signs `qorechain-msg-v1|qorechain-diana|0x<digest>`, the exact 99-byte message the core's `PqLib` passes to the PQC verify precompile. The 4,627-byte ML-DSA-87 signature goes into `commitGuest`, and the core checks it on chain against the wallet's registered key. No contract change and no browser-made key: the wallet's own post-quantum key enters the round.
4. **Reveal.** The app reveals automatically when the commit window closes and shows the reveal hash.

Recorded run, QoreX 0.4.6, wallet `qor1m9rrmauflh7lkgh2fnpp3q5ggs7vlkf6xz76j6`:

| Step | Transaction | Block | Result |
|---|---|---|---|
| Register the wallet's ML-DSA-87 key (QoreX) | [`AF471F8C…833E`](https://astragal-app.vercel.app/tx/AF471F8C563CD8B463EBA8AB19332F58D93049E2111FFE133F9F5C3B905C833E) | 11,109,708 | code 0 |
| Hybrid transaction from `/add`, read back | [`67E65E3F…01D7`](https://astragal-app.vercel.app/tx/67E65E3FB248F56CD6D072BB5B1E11D9B41B34CECAE567347B7F18D078FE01D7) | 11,109,965 | code 0, `pqc_hybrid_verify` verified, dilithium5 |
| Round 69 commit signed by QoreX | [`0xd83c67e4…91c1`](https://astragal-app.vercel.app/tx/0xd83c67e43553822e68aac62ee2b5a89c11f0466e3e03ae6f3b337c74098891c1) | 11,110,458 | status 1 |
| Round 69 reveal | [`0xaa270676…3319`](https://astragal-app.vercel.app/tx/0xaa270676aa7584b0e9e294119da855a73fdc95da3309890952e8263be0883319) | 11,110,567 | status 1, round finalized with the guest included |

Filmed run (the demo film), same wallet:

| Step | Transaction | Block | Result |
|---|---|---|---|
| Hybrid transaction from `/add`, read back | [`7914F2D6…4C78`](https://astragal-app.vercel.app/tx/7914F2D65E5D4086D205470E800EE1910C43783B41C968E0D1F7DE20E36A4C78) | 11,111,972 | code 0, `pqc_hybrid_verify` verified, dilithium5 |
| Round 71 opened from `/add` | [`0x92ccfc9c…bbb2`](https://astragal-app.vercel.app/tx/0x92ccfc9c8d7f38cee9d23cff5a204f0b74c3b38878ca1a95165b8c1e8e40bbb2) | 11,112,929 | status 1 |
| Round 71 commit signed by QoreX | [`0xb9cd589d…f857`](https://astragal-app.vercel.app/tx/0xb9cd589df0d8955f589864b88a1ca0b13c64b05acb31e3750beb3f05a524f857) | 11,112,946 | status 1 |
| Round 71 reveal | [`0x1c17832f…3d03`](https://astragal-app.vercel.app/tx/0x1c17832ffe43c1f2cb4840fee86418a20b3fc0f0c832f3bfe527dc884d053d03) | 11,113,065 | status 1, round finalized, value `0x346063bd…9060`, 1 guest + 1 anchor |
| Round 73 commit signed by QoreX (live re-test, 2 Dec) | [`0x0ac9da41…5a73`](https://astragal-app.vercel.app/tx/0x0ac9da4133ed71fcda2d1de30a31dc8299cc4ab89ee62397d7e72cd067755a73) | 11,115,431 | status 1 |
| Round 73 reveal | [`0x96440340…278f`](https://astragal-app.vercel.app/tx/0x96440340735b4da480040cc682bf1a56aa9e358b8d9136308e19b5a6ac17278f) | 11,115,527 | status 1, round finalized with the guest included; `/verify?round=73` PASS on steps 1–6 |
| Hybrid transaction, live re-test | [`E195234B…9124`](https://astragal-app.vercel.app/tx/E195234BD04024FB3BB02311586C02843EAA7358CC3C80A5C7C8A1E37C799124) | 11,114,511 | code 0, `pqc_hybrid_verify` verified, dilithium5 |

An earlier QoreX wallet, `qor1ua6wuxnavvyhlmq0nq0sec0yj3d3m2rwthyyya`, sent hybrid transactions from the live `/add` with memo `astragal:qorex-check`, all code 0 and verified: [`2527500D…7557`](https://astragal-app.vercel.app/tx/2527500DA39A7E6C5A79C40EAABDDF9758624C2B6C29DA598477DCB9F9167557) (block 11,101,660), [`8D41C8C4…8ED5`](https://astragal-app.vercel.app/tx/8D41C8C404123CCA89760C2CCF7759CF4D42B5AB8FFE602DB2AC1F5CE5478ED5), [`AC7C4EE0…E558`](https://astragal-app.vercel.app/tx/AC7C4EE0238889D9D5BAA66FD606830F673F3D95C17387C6DA10BEC28967E558).

## Contracts and addresses

Chain: QoreChain Diana testnet, chain id 9800, RPC `https://evm-testnet.qore.host`. Deployer: `0x8ab5CE4fcd45cC69FEe31Ea6E9e6222C1e18bBDd`. Addresses below match the live `/api/health` response and the wiring read from the core (`SETTLEMENT()`, `REGISTRY()`, `VERIFY_PC()`, `KEYS_PC()`) and from the Router, Raffle, Dice and CoinFlip (`CORE()` or `VIEWS()`). Each deploy transaction has status `0x1` in the stated block. Click a transaction for its live receipt and explorer link.

### Current stack

| Contract | Address | Deploy transaction | Block |
|---|---|---|---|
| Astragal (core) | `0x30bc333b19ad70d485ed7526443b0fb530980e37` | [`0xa9a25c52a062acd5f3628761f3e92f17363061d86c25b6b51e81faeaf599b55a`](https://astragal-app.vercel.app/tx/0xa9a25c52a062acd5f3628761f3e92f17363061d86c25b6b51e81faeaf599b55a) | 10993608 |
| KeeperRegistry | `0x3eff1e73cd3982ec38fb7bf3de8b8e6346d206cc` | [`0xb68e1773f705210ec051049613ee304c3d9803ce615027c25c05f9b800ce12c9`](https://astragal-app.vercel.app/tx/0xb68e1773f705210ec051049613ee304c3d9803ce615027c25c05f9b800ce12c9) | 10993604 |
| AstragalSettlement | `0x6d0498ce2025391a8409bfe8b74a9566ca35ea90` | [`0xb375f98bc5a8e697abd5036318a60709f262347e2516a4d4e785ee75a6eca617`](https://astragal-app.vercel.app/tx/0xb375f98bc5a8e697abd5036318a60709f262347e2516a4d4e785ee75a6eca617) | 10993606 |
| AstragalViews | `0xf8ed91e26ab5e7c38860240517e55b90e21dd8bb` | [`0x99ce390baa50d2aac1133437eae590df5fc3318b3b96ffc8d6c36ef7cc4c599e`](https://astragal-app.vercel.app/tx/0x99ce390baa50d2aac1133437eae590df5fc3318b3b96ffc8d6c36ef7cc4c599e) | 10993612 |
| AstragalRouter | `0x95cc698a05927ed1a6544b4dff7bb6b01388cc5d` | [`0xba8687ebfc76daf077b686c01c29eca76eb21c247fc6ccca8f17410ea8819cdc`](https://astragal-app.vercel.app/tx/0xba8687ebfc76daf077b686c01c29eca76eb21c247fc6ccca8f17410ea8819cdc) | 10993614 |
| AstragalRaffle | `0x67e79f32f152fccd674ad7f9a99110019e3a47c8` | [`0x9d62309965cf3324867b675933202e52deac0f504c9433b3f16dc8a12eeff8dd`](https://astragal-app.vercel.app/tx/0x9d62309965cf3324867b675933202e52deac0f504c9433b3f16dc8a12eeff8dd) | 10993616 |
| AstragalDice | `0xedb5d6a33a643c5d510925e08706009381073595` | [`0xe78698375620b71ca0d3eb9fc7d48a85b36f1491b9eed926313b05210e3e7a2c`](https://astragal-app.vercel.app/tx/0xe78698375620b71ca0d3eb9fc7d48a85b36f1491b9eed926313b05210e3e7a2c) | 10993618 |
| ExampleCoinFlip | `0x32ad4498b1510e9fa8e1519c9fde64f00f160a31` | [`0x2880834ff254a39053f35ec66c343acf63c42ce7d7e79fecc6882bb17655a0f6`](https://astragal-app.vercel.app/tx/0x2880834ff254a39053f35ec66c343acf63c42ce7d7e79fecc6882bb17655a0f6) | 10993620 |
| AstragalSponsor (the one the API uses) | `0xf4b2eced684e63b8653b80af4f8e6c57ff57b667` | [`0x723a7370dc566276ce38984fdc070c17fd8513bf86f6090c9ed749158a5cc94b`](https://astragal-app.vercel.app/tx/0x723a7370dc566276ce38984fdc070c17fd8513bf86f6090c9ed749158a5cc94b) | 10952258 |
| PqLib (linked library) | `0xe1814c1b0a289ed93fa8ab3d3d1ce3f3cb8a9346` | [`0x6963e24f4b849a380143512d2253d0330df4f2236613a0e37212950df10592e4`](https://astragal-app.vercel.app/tx/0x6963e24f4b849a380143512d2253d0330df4f2236613a0e37212950df10592e4) | 10993600 |
| Shamir (linked library) | `0x9a94a1700252f8a283091e682dc82c292c39be99` | [`0x09790623b7b56f1c828b070e1a727ac1e92cd18a6115900e901317f23f6f720c`](https://astragal-app.vercel.app/tx/0x09790623b7b56f1c828b070e1a727ac1e92cd18a6115900e901317f23f6f720c) | 10993602 |

The core's LIVE parameters, read from the chain: N=5 seats, T=3 threshold, A=4 acks, anchor bond 0.2 QOR, keeper slash 0.5 QOR, 8 anchors and 64 guests per round, 4,096-byte envelope limit, 10% settler share, 10% reconstruction penalty.

### Earlier deployment (still on chain, source of the fault/control pair)

The first deployment of the same contract set carries the paired fault and control rounds. Its five contract addresses are in [`docs/PROOFS.md`](docs/PROOFS.md#earlier-deployment).

## Testnet addresses

Every account the project uses on Diana, in `0x` and `qor1` form (derived with the SDK-verified encoder through `/api/proof/address/<0x-address>`). Test QOR has no value.

| Role | 0x address | qor1 address |
|---|---|---|
| Deployer | `0x8ab5CE4fcd45cC69FEe31Ea6E9e6222C1e18bBDd` | `qor1326uun7dghxxnlhrr6nwne3z9s0p3w7a6frcus` |
| Relayer | `0xafeA4993Ad72CE1b8f48C4a07842f25CaD7c75BE` | `qor14l4ynyadwt8phr6gcjs8sshjtjkhcad76vjz4f` |
| Keeper, seat 1 | `0xE46331Eda764C98aad17165F8884Ced5D772E745` | `qor1u33nrmd8vnyc4tghze0c3pxw6hth9e69skrqv6` |
| Keeper, seat 2 | `0x12cf591C3F84cE88B7b6E702fa2d89987EFa2117` | `qor1zt84j8plsn8g3dakuup05tvfnpl05gghg8fuad` |
| Keeper, seat 3 | `0x78E45e416184F508D3923489d34196241D0E58d5` | `qor10rj9ustpsn6s35ujxjyaxsvkyswsukx4tnrg28` |
| Keeper, seat 4 | `0xeEe926B436b5FcBb6BB399bF961dCb7506C0c41f` | `qor1am5jddpkkh7tk6annxlev8wtw5rvp3qlajr9nm` |
| Anchor (rounds 7 to 13) | `0x00631C02180B765846C1be71E1B58Bf5AC92688c` | `qor1qp33cqscpdm9s3kphec7rdvt7kkfy6yvmy0pcc` |
| Guest (round 3) | `0xeE8FB958e07102B6fC35A74a04F243B8438e2fEb` | `qor1a68mjk8qwyptdlp45a9qfujrhppcutlt870y4y` |
| QoreX wallet (recorded run above) | `0xd9463df789fdfdfb22ea4cc2188288443ccfd93a` | `qor1m9rrmauflh7lkgh2fnpp3q5ggs7vlkf6xz76j6` |
| QoreX wallet (earlier checks) | `0xe774ee1a7d63097fec0f981f0ce1e4945b1da86e` | `qor1ua6wuxnavvyhlmq0nq0sec0yj3d3m2rwthyyya` |
| Sponsor contract (in use) | `0xf4b2eced684e63b8653b80af4f8e6c57ff57b667` | `qor17jewemtgfe3msefmszh5lrnv2ll40dn8z2rl52` |

The two QoreX wallets sign the Quantum Pass hybrid transactions. Deployer and Relayer sign the stack's own native-lane transactions, such as EVM window renewals.

**Earlier deployment (fault/control pair, core `0xd800512a7a9437d5645102310f84c5d6a4c09a74`)**

| Role | 0x address | qor1 address |
|---|---|---|
| Fault/control anchor | `0xE173cA067F5D13F8F07FB1c6C2fb7cD3b02f1c4d` | `qor1u9eu5pnlt5fl3urlk8rv97mu6wcz78zdkgp2vs` |
| Fault/control guest | `0x463D25991dc1c4191a5EC8e93C87516FB1367F16` | `qor1gc7jtxgac8zpjxj7er5nep63d7cnvlckq0d4ak` |
| House keeper, seat 1 | `0xc4CEaB8F52BeC501C08Fe55753a722B690f94eC6` | `qor1cn82hr6jhmzsrsy0u4t48fezk6g0jnkx9ptu4z` |
| House keeper, seat 2 | `0xAE188b1763d7affE39E68224e495aBb58008C6A1` | `qor14cvgk9mr67hluw0xsgjwf9dtkkqq334ppjpuqn` |
| House keeper, seat 3 | `0x3b353FF621B8eFdFFAE410d661a338b077adf2BC` | `qor18v6nla3phrhal7hyzrtxrgeckpm6mu4u8nwc95` |
| House keeper, seat 4 | `0x07BeBBE48C33bF51a724dD6b2eeA11EC7ae1C5fE` | `qor1q7ltheyvxwl4rfeym44ja6s3a3awr307dhew7r` |

## Proofs, each with a link

Every hash below is an EVM transaction hash with status `0x1`. Each link opens the app's proof page (`https://astragal-app.vercel.app/tx/<hash>`), which reads the receipt live, names the contract and the function called, and gives the Cosmos hash that the Diana explorer needs. The raw JSON is at `https://astragal-api.onrender.com/api/proof/tx/<hash>`. On the explorer, switch the header network to Testnet first. An EVM hash also renders directly on QoreChain's Dashboard explorer at https://dashboard.qorechain.io/explorer/tx/<0x hash> once its header is on Testnet (verified 30 Nov 2026 on the RandProbe deploy, block 10,943,816); the standalone explore.qore.network answers a `0x` hash with an encoding error.

### Finalized rounds on the current stack

| Round | What it shows | Value | Transaction |
|---|---|---|---|
| 3 | Guest-only round: ML-DSA-87 commit and reveal, finalized | `0x85feeb060c3b6f5a0869d476fac4989dc599a887aa6db7155a96acc01b57fbef` | commit [`0xbef16f1cae7f774d0e81a8c0ad4c015c77e2b3f2f14b499cec4db2e00a2f5348`](https://astragal-app.vercel.app/tx/0xbef16f1cae7f774d0e81a8c0ad4c015c77e2b3f2f14b499cec4db2e00a2f5348), reveal [`0xf6f136d3a9e672e3c5229112e35dfb332e6390fa99f96069d2ad92c952ee7156`](https://astragal-app.vercel.app/tx/0xf6f136d3a9e672e3c5229112e35dfb332e6390fa99f96069d2ad92c952ee7156), finalize [`0xd63edf16a0d138081f49d36ed2376fa96d82aba920994d18623cc008c4299c0c`](https://astragal-app.vercel.app/tx/0xd63edf16a0d138081f49d36ed2376fa96d82aba920994d18623cc008c4299c0c) |
| 13 | Strong round: one bonded anchor, sealed shares, revealed, finalized | `0x11119369c889f93f70bf15c33b570dcb5e7acd0488bd3867cba9e0f60da036b7` | anchor commit [`0x477da87cd2ce2b073d368b6050cf1b3648a6c75c1fee163e4692b5175f0065d2`](https://astragal-app.vercel.app/tx/0x477da87cd2ce2b073d368b6050cf1b3648a6c75c1fee163e4692b5175f0065d2), anchor reveal [`0x7d4faf7a45808d51aadcc913351427f2623b0c8221d41e354a2fc021c0144380`](https://astragal-app.vercel.app/tx/0x7d4faf7a45808d51aadcc913351427f2623b0c8221d41e354a2fc021c0144380), finalize [`0x446b0f0e489fe1af1dd3dacda077e64d61690f09057f5e8de96dcc0e66b6a4ef`](https://astragal-app.vercel.app/tx/0x446b0f0e489fe1af1dd3dacda077e64d61690f09057f5e8de96dcc0e66b6a4ef) |
| 16 | Strong round: one bonded anchor, four keeper acks, revealed, finalized | `0x38f2539f1b3d7d11162cf8cc72e125c652ee48dd33a4d55f2898db4478243a71` | open [`0x0761cc83bac34d9d3e7aad40542622e2665f061281db70e66a5f8b9735f8ddc5`](https://astragal-app.vercel.app/tx/0x0761cc83bac34d9d3e7aad40542622e2665f061281db70e66a5f8b9735f8ddc5), anchor commit [`0x3cdb6db25fc3dc0721dcda707aef21b73affa7f937da0e483cdd33cb37a7cc45`](https://astragal-app.vercel.app/tx/0x3cdb6db25fc3dc0721dcda707aef21b73affa7f937da0e483cdd33cb37a7cc45), anchor reveal [`0x0676a2ff9721d7722d17e4a67e28738a6e9c4e6e9d1bcbc4cbf95696e3a7e423`](https://astragal-app.vercel.app/tx/0x0676a2ff9721d7722d17e4a67e28738a6e9c4e6e9d1bcbc4cbf95696e3a7e423), finalize [`0xeb80598beadaefab89be2df06c64cdbc3ec790056738facb167d00bb75a56924`](https://astragal-app.vercel.app/tx/0xeb80598beadaefab89be2df06c64cdbc3ec790056738facb167d00bb75a56924) |
| 18 | Strong round, team-only: one bonded anchor, four team keeper acks, revealed, finalized | `0x60dd49a208c8ef982ad670a379c916849be4f81fc13c087bb17fd73d95b0d8e5` | open [`0xf513b4d444e082e9b2b089ee119c15d0b226b41e1672c6ed13556b1cea54ec72`](https://astragal-app.vercel.app/tx/0xf513b4d444e082e9b2b089ee119c15d0b226b41e1672c6ed13556b1cea54ec72), anchor commit [`0x1cb5c7fc09d895a25a701cecbd2b2a5e826025c89f3b7590c4569d11722b6547`](https://astragal-app.vercel.app/tx/0x1cb5c7fc09d895a25a701cecbd2b2a5e826025c89f3b7590c4569d11722b6547), close acks [`0xfbd6f7700767dd05d56b3dfb884a9cece4215dd708782fab547770e8b21080c2`](https://astragal-app.vercel.app/tx/0xfbd6f7700767dd05d56b3dfb884a9cece4215dd708782fab547770e8b21080c2), anchor reveal [`0xd284c182d9f7e368f1af82631716facf137bfcb4fd0ccdc59787ba9d0073255f`](https://astragal-app.vercel.app/tx/0xd284c182d9f7e368f1af82631716facf137bfcb4fd0ccdc59787ba9d0073255f), finalize [`0xf2f947097b382e8b23f17fd7b1bf70decd8871c256e42eba535e7c2b19d7391c`](https://astragal-app.vercel.app/tx/0xf2f947097b382e8b23f17fd7b1bf70decd8871c256e42eba535e7c2b19d7391c) |
| 20 | Strong round, team-only, opened through the public route and served by the unattended worker: one bonded anchor, four team keeper acks, revealed, finalized | `0xb1ac30781971de202b0b721e107658863ccb3b7bb6a44e5e71c01463f734b21a` | open [`0x59158fa00fa6f15242ceb03575b18300b802f65d080edaf15c5324eecb68725f`](https://astragal-app.vercel.app/tx/0x59158fa00fa6f15242ceb03575b18300b802f65d080edaf15c5324eecb68725f), anchor commit [`0x26f5328e8ba8c332fc4cd907b1fe6c9b6757105587606629f72e811af51f35ab`](https://astragal-app.vercel.app/tx/0x26f5328e8ba8c332fc4cd907b1fe6c9b6757105587606629f72e811af51f35ab), anchor reveal [`0x12b38851cb1aa6e7337b4be25de5d031980b698dacd12bf52ef6ca73dc59cbf1`](https://astragal-app.vercel.app/tx/0x12b38851cb1aa6e7337b4be25de5d031980b698dacd12bf52ef6ca73dc59cbf1), finalize [`0x8567a2a165f07524ad2a216d5f3399b070035cacb4a5e8ad89ef2d2b5d73c09a`](https://astragal-app.vercel.app/tx/0x8567a2a165f07524ad2a216d5f3399b070035cacb4a5e8ad89ef2d2b5d73c09a) |

The values are the ones `AstragalViews` returns from `randomness(round)`, also served by [`/api/rounds`](https://astragal-api.onrender.com/api/rounds). Rounds 13, 16, 18, 20, 22, 23 and 24 have `anchorsIncluded = 1`, so `isStrong` is true for each. Rounds 18, 20, 22, 23 and 24 were run by the team keepers with zero outside guests; round 19 was opened while the worker was off and failed, and round 21 failed on expired keeper windows (both in `docs/KNOWN_ISSUES.md`). Round 24 is also the ack-relay evidence: after the keeper learned to sign with the registered keygen key, two seats acked through the relayer with real hashes and none hit `BadSignature`, while two fell back to a direct send during a relayer-window gap.

### Consumer contracts in use

Both items below were run by the team's own keys against the live testnet stack. They show the consumers working; they are not counted as outside addresses.

| What | When | Transaction | Block |
|---|---|---|---|
| Router request 3 fulfilled on LIVE: consumer `0x2a55363d8159a2fc8cc13a00ef4bdc8a88623097` received the round-3 randomness, result `0x3fa4d831e90ad0f92557eff56120fe948e0246ee3ea12699026c2f21162ff5fa` | 2026-11-29 22:42Z | [`0x79b08120cca275dcf092bf3b4acc8f9c43371721de8db3240407a854c8a49f21`](https://astragal-app.vercel.app/tx/0x79b08120cca275dcf092bf3b4acc8f9c43371721de8db3240407a854c8a49f21) | 10,994,238 |
| Raffle 2 on round 31, drawn and paid out (one entrant, keeper 1) | 2026-11-30 | create [`0x80cac15b9c77321061a01c83e68ae01e499ab2ce0ea313a3ed19f47c2973ac1e`](https://astragal-app.vercel.app/tx/0x80cac15b9c77321061a01c83e68ae01e499ab2ce0ea313a3ed19f47c2973ac1e), enter [`0x6fd2236f06b11544246e9eab15dd2299ba8273a285e0b4c7f6c786584d85f22f`](https://astragal-app.vercel.app/tx/0x6fd2236f06b11544246e9eab15dd2299ba8273a285e0b4c7f6c786584d85f22f), draw [`0xc857631e9d4eedcace516bd7b573236dc03d964e1921e4a16d81561775495090`](https://astragal-app.vercel.app/tx/0xc857631e9d4eedcace516bd7b573236dc03d964e1921e4a16d81561775495090), withdraw [`0x987bd963eecebb0ab1cf98ae61d5555e6e5872f7e80b09cfad42e26bd5db9494`](https://astragal-app.vercel.app/tx/0x987bd963eecebb0ab1cf98ae61d5555e6e5872f7e80b09cfad42e26bd5db9494) | 11,031,523 / 11,031,536 / 11,031,743 / 11,031,747 |

### Guest commits and guest inclusion, round 34

Round 34 shows the difference the contract makes between a guest committing and a guest counting, and it is worth stating plainly because the two numbers differ.

| Guest | Commit | Reveal | Counted as |
|---|---|---|---|
| `0xF10Cc82ee6408b0431DF9EC2bb60F725f0c9726a` | [`0xbd0f435f7683f0273a41aafcd07fb1505772bcfac6da850aaf73fda3735a083c`](https://astragal-app.vercel.app/tx/0xbd0f435f7683f0273a41aafcd07fb1505772bcfac6da850aaf73fda3735a083c) (block 11,032,462) | none | committed only |
| `0x4E73ca098d2AF020b05C1f1bb48195B19602e0B3` | [`0x87931dfa494c601991dfb7fa78fe09cc2cc639debc81dfd765d64d5c8d4fc228`](https://astragal-app.vercel.app/tx/0x87931dfa494c601991dfb7fa78fe09cc2cc639debc81dfd765d64d5c8d4fc228) (block 11,032,489) | [`0x5e29f101a140d031b7e9caff6f504a8fc0f5263cb9141583764a54d932726929`](https://astragal-app.vercel.app/tx/0x5e29f101a140d031b7e9caff6f504a8fc0f5263cb9141583764a54d932726929) (block 11,032,575) | committed and included |

`AstragalViews.round(34)` returns `guestCount` 2 and `guestsIncluded` 1. A commit is counted as soon as it lands; an inclusion needs the guest's reveal after the commit window closes and before the ack window ends (round 34: blocks 11,032,555 to 11,032,614); a commit with no reveal stays in `guestCount` and never enters `guestsIncluded`, which is exactly what the first row did.

### The fault and control pair (earlier deployment, core `0xd800512a7a9437d5645102310f84c5d6a4c09a74`)

Two real rounds on the same chain, same anchor, one position apart. In the first the anchor commits, is acked, and then never reveals: keepers post shares and the contract reconstructs the secret. In the second it reveals normally. Both count one anchor and one guest, both end `Finalized`, and in both the recompute from public logs matches the chain value byte for byte. Every hash in the pair is in [`docs/PROOFS.md`](docs/PROOFS.md#the-fault-and-control-pair).

### Consumer callback and late-entry refusal (live suite)

`contracts/live/run.mjs` drove both checks on Diana with two fresh accounts; the record is [`evidence/live-suite/Q14_Q15.json`](evidence/live-suite/Q14_Q15.json).

| Check | Transaction | Block | Result |
|---|---|---|---|
| Consumer request through the router, round 27 | [`0xd71b33e0…fc2c`](https://astragal-app.vercel.app/tx/0xd71b33e03c40d0cd0b201bfde1b15147446bbab1db2af4ad929bbc504303fc2c) | 10,982,619 | status 1, request 4 bound to round 27 |
| Router fulfils the consumer | [`0xedc11329…e7ff`](https://astragal-app.vercel.app/tx/0xedc11329a5e6b757910e642362e7871a897dd01822cae83f17d4a3166ba2e7ff) | 10,982,808 | status 1, result equals the locally derived value, callback ran |
| Validly signed commit after the deadline, round 28 | [`0xbb04fda8…a1e7`](https://astragal-app.vercel.app/tx/0xbb04fda89eb78a87ac662de00fb59b524b949aade3f502083e31fd226752a1e7) | 10,982,811 | reverted (status 0), `Expired` |
| Garbage-signed commit after the deadline, round 28 | [`0x986da68b…9a76`](https://astragal-app.vercel.app/tx/0x986da68bd0235e43cb1a9783edfc54fbcc0303346b5db5ad95148c57e7fc9a76) | 10,982,812 | reverted (status 0), `Expired` before any signature check |

Rounds 24 to 26 stay on chain as dead rounds: the first attempt set `callbackGas` to 50,000, too low for the callback, and the suite raised it to 150,000. Details in [`evidence/live-suite/Q14_Q15.md`](evidence/live-suite/Q14_Q15.md).

### Proof records in the repo

Deployment records, every round's transactions and recompute, the EVM to Cosmos hash map (127 of 127 derived), the precompile gas measurement and the funding trace are listed in [`docs/PROOFS.md`](docs/PROOFS.md#proof-records-in-the-repo).

QCAI, QoreChain's AI contract auditor, ran twice on 2 Dec 2026 (150 testnet QOR each, 300 in all): [`Astragal.flat.sol` scored 72/100, MEDIUM](https://dashboard.qorechain.io/audits/QCAIA-1796178514400-7566592B) and [`AstragalConsumers.flat.sol` 75/100, MEDIUM](https://dashboard.qorechain.io/audits/QCAIA-1796178572204-D0AB9E87) ([PDF](docs/audit/QoreChain_Audit_AstragalConsumers_1796178585564.pdf)). We checked all 11 findings against the code and tests: 9 are false positives or not applicable, and 2 are real limits, both documented and covered by tests with no contract changed (a raffle refund whose gas grows with the number of funders, and a callback that a fulfiller can under-gas when it needs about 540k gas). There is no human third-party audit. [`docs/AUDIT.md`](docs/AUDIT.md) has every verdict and the test that backs it.

## Verify it yourself

Two ways.

1. **From the API.** `GET https://astragal-api.onrender.com/api/rounds` for round values and phases. `GET /api/seats` for the keeper seat table, with each seat's funder and KEM key pin. `GET /api/proof/tx/<hash>` for any transaction.
2. **From the chain.** Read `randomness(round)` and `isStrong(round)` on `AstragalViews` at `0xf8ed91e26ab5e7c38860240517e55b90e21dd8bb` over RPC `https://evm-testnet.qore.host`. The core at `0x30bc333b19ad70d485ed7526443b0fb530980e37` holds the state; the Views contract serves the reads.

The seat table carries a computed independence label for every seat (TEAM, TEAM-FUNDED, OUTSIDE, SPONSORED or UNTRACED), derived from the on-chain seat funder and a traced funding path. The label is shown the same way on every screen and on `/judges`.

## Use the randomness in a contract

One call on `AstragalViews` reads a round. A consumer that follows four rules cannot be steered by anyone who learns the output after entries closed, and `contracts/src/consumers/AstragalConsumerBase.sol` implements them. Working examples on chain: the Raffle, the Dice game and `ExampleCoinFlip` in the table above. [`docs/INTEGRATION.md`](docs/INTEGRATION.md) has the four rules and the Router's per-consumer derivation.

## The app

Nine routes, mobile first, built for 390 px and 1440 px:

| Route | Purpose |
|---|---|
| `/` Roll | The current round and its phases, the keeper seat table, and the ledger of finalized rounds with proof links |
| `/add` | Add entropy. With QoreX: connect, send the hybrid transaction and read it back, then join the live round with the wallet's own ML-DSA-87 key. Without it: make a key in the browser, sign, commit and reveal. The keeper path sits alongside |
| `/verify` | Recompute any round in the browser |
| `/account` | Paste any 0x or qor1 account, no wallet: its ML-DSA-87 key checked with the core's own gate (same checks, order and error names as `PqBase._requireSig`), then a search of the core's whole life in 10,000-block ranges for its commits and reveals, and each round's status and value read from the views contract. A progress bar moves one step per range read |
| `/broken` | The experiment behind the problem: a probe contract and a live in-browser opcode scan that show why block-field randomness fails |
| `/judges` | The seat table, funding trace and computed independence status |
| `/lab` | The fault and control pair, with recompute |
| `/compare` | Side-by-side mechanics, every cell with a source |
| `/tx/<hash>` | Proof page for any EVM or native hash: live receipt or REST record, decoded call, `pqc_hybrid_verify` for native transactions, explorer link |

Every number on screen is tagged LIVE (read from the chain now), RECORDED (read earlier, with its source) or ILLUSTRATION (drawn, not measured).

## What we used

| Layer | Stack |
|---|---|
| Chain | QoreChain Diana testnet, EVM chain id 9800 |
| Contracts | Solidity 0.8.28, Foundry; linked libraries `PqLib` and `Shamir`; no `block.timestamp` in logic |
| Post-quantum | ML-DSA-87 and ML-KEM-1024 through `@qorechain/pqc` 0.2.x, `@qorechain/qoreseal` 0.1.x and `@qorechain/sdk` 0.14.x; `@noble/post-quantum` 0.7.1 in the browser |
| Shared protocol code | `packages/proto`: digests, Shamir, recompute, with cross-language vectors against Solidity |
| Keeper, anchor, guest bot, driver | Node 20+, `viem` 2.x, in `keeper/` |
| Backend | Node HTTP relayer and proof API on Render, in `backend/` |
| Frontend | React 18, Vite 5, TypeScript, Tailwind, Framer Motion, Lenis, TanStack Query, Playwright and Vitest |
| Hosting | Vercel (app), Render (API) |

## Run and test

Requirements: Node 20 or newer. Foundry for the contracts.

```bash
git clone <this repository>
cd astragal

# Frontend
cd frontend
npm ci
npm run dev          # local app
npm run typecheck
npm test             # vitest
npm run build        # type-check and production build
npx playwright test  # end-to-end, 390 px and 1440 px projects

# Backend
cd ../backend
npm ci
npm test
npm start            # relayer and proof API

# Keeper, anchor, guest bot
cd ../keeper
npm ci
npm test
node keeper.mjs init --secrets keeper-secrets.json   # prints addresses only

# Contracts
cd ../contracts
forge build
forge test
FOUNDRY_PROFILE=coverage forge coverage --ir-minimum --report summary
FOUNDRY_PROFILE=realcrypto forge test               # real ML-DSA signature suite
```

The Foundry suite covers the Shamir library across every three-share subset, fuzzed interpolation, the attack lab (forged signatures, replay across rounds, inconsistent dealing, oversized envelopes), the paired fault and control rounds, invariants, and cross-language digest vectors. `docs/COVERAGE.md` has the per-file numbers and a mutation check.

Run a keeper seat in 15 minutes: see `keeper/README.md`.

## Repository map

```
contracts/   Solidity sources, ABIs, tests, deployments, flat builds
keeper/      keeper daemon, anchor CLI, guest bot, driver
backend/     relayer, proof endpoints, round archive
frontend/    the app, generated art, end-to-end tests
packages/    shared protocol code (digests, Shamir, recompute)
evidence/    round records, proof-link map, probe outputs
docs/        probes, threat model, checklist, coverage, diagrams
ops/         deployment, funding trace and verification scripts
SPEC.md      the frozen protocol specification (astragal-spec-1)
```

## Credits

- **QoreChain** for the QoreX wallet, the `create-qorechain-dapp` scaffolder (in `apps/web`) and `@qorechain/qorex-rainbowkit`, the Diana testnet, the PQC and KEM modules, the verify and key-status precompiles, EVM windows, the explorer, the faucet, and the `@qorechain/pqc`, `@qorechain/qoreseal`, `@qorechain/sdk` and `@qorechain/evm` packages.
- **NIST** for FIPS 204 (ML-DSA) and FIPS 203 (ML-KEM).
- **Paul Miller** for `@noble/post-quantum`, used for in-browser key generation and signing.
- **Adi Shamir** for secret sharing.
- **drand** for the evmnet beacon used by the optional `/verify` classical mixing panel.
- **Foundry**, **viem**, **React**, **Vite**, **Tailwind CSS**, **Framer Motion**, **Lenis**, **TanStack Query** and **Playwright** for the tooling.
- Typefaces: Fraunces, Inter and JetBrains Mono, via Fontsource, under the SIL Open Font License.

## License

MIT. See `LICENSE`.
