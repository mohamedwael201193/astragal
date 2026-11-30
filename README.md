<div align="center">

<img src="frontend/public/art/hero.webp" alt="Astragal: a many-party post-quantum randomness beacon for QoreChain" width="900">

# Astragal

**A many-party, post-quantum randomness beacon for QoreChain.**
Anyone adds entropy from a phone. Bonded anchors deal verifiable shares to a keeper committee. A sealed round yields one 32-byte value that no single party can predict, that an aborting anchor cannot withhold, that any contract reads with one call, and that a browser recomputes.

**Track: Quantum Pass** &nbsp;|&nbsp; QoreChain Diana testnet (EVM chain id 9800) &nbsp;|&nbsp; MIT License

[Live app](https://astragal-ten.vercel.app) &nbsp;|&nbsp; [Alternate app URL](https://astragal-app.vercel.app) &nbsp;|&nbsp; [Live API health](https://astragal-api.onrender.com/api/health) &nbsp;|&nbsp; Demo video (3 min): <!-- VIDEO_URL_SLOT: paste the unlisted video link here -->

</div>

---

## Contents

1. [The problem](#the-problem)
2. [The solution](#the-solution)
3. [How a round works](#how-a-round-works)
4. [Why an aborting anchor cannot withhold](#why-an-aborting-anchor-cannot-withhold)
5. [Deep QoreChain integration](#deep-qorechain-integration)
6. [Contracts and addresses](#contracts-and-addresses)
7. [Testnet addresses](#testnet-addresses) and [proofs, each with a link](#proofs-each-with-a-link)
8. [Verify it yourself](#verify-it-yourself)
9. [Use the randomness in a contract](#use-the-randomness-in-a-contract)
10. [The app](#the-app)
11. [What we used](#what-we-used)
12. [Run and test](#run-and-test)
13. [Repository map](#repository-map)
14. [Credits](#credits)
15. [License](#license)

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

The fault demo is a pair of real rounds on the same chain. In the first, a bonded anchor commits, is acked, and then never reveals. Keepers post shares and the contract reconstructs. In the second, the same anchor, in the same position, reveals its own secret normally. Both rounds count one anchor and one guest, both end `Finalized`, and in both the recompute from public logs matches the chain value byte for byte. See the [proof table](#proofs-each-with-a-link) for every transaction hash.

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
- The Diana explorer indexes Cosmos transaction hashes. The backend proof endpoint returns, for any EVM hash, the live receipt, the derived Cosmos hash and the explorer link: `/api/proof/tx/<evm-hash>` and `/api/proof/address/<0x-address>`. All 113 cited transactions in `evidence/proof-links/cosmos-hashes.json` were derived and matched.

**Contract size.** Diana enforces the 24,576-byte contract limit at execution. The core was split into core, settlement, views and two linked libraries. The live core is 22,045 bytes. The split is documented as a measured probe in `docs/PROBES.md` (P7).

**Chain-first engineering.** Twenty-five probes (`docs/PROBES.md`) measured the real chain before any contract was written: window limits, gas for 4,627-byte signature checks, log retention, rate limits, contract-size behavior, and the real API names in the PQC and seal packages.

## Contracts and addresses

Chain: QoreChain Diana testnet, chain id 9800, RPC `https://evm-testnet.qore.host`. Deployer: `0x8ab5CE4fcd45cC69FEe31Ea6E9e6222C1e18bBDd`. Addresses below match the live `/api/health` response and the wiring read from the core (`SETTLEMENT()`, `REGISTRY()`, `VERIFY_PC()`, `KEYS_PC()`) and from the Router, Raffle, Dice and CoinFlip (`CORE()` or `VIEWS()`). Each deploy transaction has status `0x1` in the stated block. Click a transaction for its live receipt and explorer link.

### Current stack

| Contract | Address | Deploy transaction | Block |
|---|---|---|---|
| Astragal (core) | `0x30bc333b19ad70d485ed7526443b0fb530980e37` | [`0xa9a25c52a062acd5f3628761f3e92f17363061d86c25b6b51e81faeaf599b55a`](https://astragal-api.onrender.com/api/proof/tx/0xa9a25c52a062acd5f3628761f3e92f17363061d86c25b6b51e81faeaf599b55a) | 10993608 |
| KeeperRegistry | `0x3eff1e73cd3982ec38fb7bf3de8b8e6346d206cc` | [`0xb68e1773f705210ec051049613ee304c3d9803ce615027c25c05f9b800ce12c9`](https://astragal-api.onrender.com/api/proof/tx/0xb68e1773f705210ec051049613ee304c3d9803ce615027c25c05f9b800ce12c9) | 10993604 |
| AstragalSettlement | `0x6d0498ce2025391a8409bfe8b74a9566ca35ea90` | [`0xb375f98bc5a8e697abd5036318a60709f262347e2516a4d4e785ee75a6eca617`](https://astragal-api.onrender.com/api/proof/tx/0xb375f98bc5a8e697abd5036318a60709f262347e2516a4d4e785ee75a6eca617) | 10993606 |
| AstragalViews | `0xf8ed91e26ab5e7c38860240517e55b90e21dd8bb` | [`0x99ce390baa50d2aac1133437eae590df5fc3318b3b96ffc8d6c36ef7cc4c599e`](https://astragal-api.onrender.com/api/proof/tx/0x99ce390baa50d2aac1133437eae590df5fc3318b3b96ffc8d6c36ef7cc4c599e) | 10993612 |
| AstragalRouter | `0x95cc698a05927ed1a6544b4dff7bb6b01388cc5d` | [`0xba8687ebfc76daf077b686c01c29eca76eb21c247fc6ccca8f17410ea8819cdc`](https://astragal-api.onrender.com/api/proof/tx/0xba8687ebfc76daf077b686c01c29eca76eb21c247fc6ccca8f17410ea8819cdc) | 10993614 |
| AstragalRaffle | `0x67e79f32f152fccd674ad7f9a99110019e3a47c8` | [`0x9d62309965cf3324867b675933202e52deac0f504c9433b3f16dc8a12eeff8dd`](https://astragal-api.onrender.com/api/proof/tx/0x9d62309965cf3324867b675933202e52deac0f504c9433b3f16dc8a12eeff8dd) | 10993616 |
| AstragalDice | `0xedb5d6a33a643c5d510925e08706009381073595` | [`0xe78698375620b71ca0d3eb9fc7d48a85b36f1491b9eed926313b05210e3e7a2c`](https://astragal-api.onrender.com/api/proof/tx/0xe78698375620b71ca0d3eb9fc7d48a85b36f1491b9eed926313b05210e3e7a2c) | 10993618 |
| ExampleCoinFlip | `0x32ad4498b1510e9fa8e1519c9fde64f00f160a31` | [`0x2880834ff254a39053f35ec66c343acf63c42ce7d7e79fecc6882bb17655a0f6`](https://astragal-api.onrender.com/api/proof/tx/0x2880834ff254a39053f35ec66c343acf63c42ce7d7e79fecc6882bb17655a0f6) | 10993620 |
| AstragalSponsor | `0x4f8b362be3c6cf1c9aaa4ae7c99ad5024edb6eaf` | [`0xd73b380f6d449ec7268a45214a9616e83b2e79045de589ec91f760b4aac38ace`](https://astragal-api.onrender.com/api/proof/tx/0xd73b380f6d449ec7268a45214a9616e83b2e79045de589ec91f760b4aac38ace) | 10993622 |
| PqLib (linked library) | `0xe1814c1b0a289ed93fa8ab3d3d1ce3f3cb8a9346` | [`0x6963e24f4b849a380143512d2253d0330df4f2236613a0e37212950df10592e4`](https://astragal-api.onrender.com/api/proof/tx/0x6963e24f4b849a380143512d2253d0330df4f2236613a0e37212950df10592e4) | 10993600 |
| Shamir (linked library) | `0x9a94a1700252f8a283091e682dc82c292c39be99` | [`0x09790623b7b56f1c828b070e1a727ac1e92cd18a6115900e901317f23f6f720c`](https://astragal-api.onrender.com/api/proof/tx/0x09790623b7b56f1c828b070e1a727ac1e92cd18a6115900e901317f23f6f720c) | 10993602 |

The core's LIVE parameters, read from the chain: N=5 seats, T=3 threshold, A=4 acks, anchor bond 0.2 QOR, keeper slash 0.5 QOR, 8 anchors and 64 guests per round, 4,096-byte envelope limit, 10% settler share, 10% reconstruction penalty.

### Earlier deployment (still on chain, source of the fault-demo pair)

The first deployment of the same contract set carries the paired fault and control rounds below. Its records live in `evidence/rounds/previous-deployment/`.

| Contract | Address |
|---|---|
| Astragal (core) | `0xd800512a7a9437d5645102310f84c5d6a4c09a74` |
| AstragalViews | `0x9e9ef0e039e1cd60ec15934ffc8bb7979e91430d` |
| KeeperRegistry | `0xf837f71c4b1af661ff4781cdf4331efe1200a9e3` |
| AstragalSettlement | `0x4206d3247bce0c80ef6b4a69493234b3606e4254` |
| AstragalRouter | `0x48e0209f8a1a47788c0a789fb068d35c7773866e` |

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
| Sponsor contract | `0x4f8b362be3c6cf1c9aaa4ae7c99ad5024edb6eaf` | `qor1f79nv2lrcm83ex42ftnunxk4qf8dkm40hph5he` |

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

Every hash below is an EVM transaction hash with status `0x1`. Each link opens the live proof endpoint for that transaction: the receipt, the block, and the Cosmos hash that the Diana explorer needs. On the explorer, switch the header network to Testnet first.

### Finalized rounds on the current stack

| Round | What it shows | Value | Transaction |
|---|---|---|---|
| 3 | Guest-only round: ML-DSA-87 commit and reveal, finalized | `0x85feeb060c3b6f5a0869d476fac4989dc599a887aa6db7155a96acc01b57fbef` | commit [`0xbef16f1cae7f774d0e81a8c0ad4c015c77e2b3f2f14b499cec4db2e00a2f5348`](https://astragal-api.onrender.com/api/proof/tx/0xbef16f1cae7f774d0e81a8c0ad4c015c77e2b3f2f14b499cec4db2e00a2f5348), reveal [`0xf6f136d3a9e672e3c5229112e35dfb332e6390fa99f96069d2ad92c952ee7156`](https://astragal-api.onrender.com/api/proof/tx/0xf6f136d3a9e672e3c5229112e35dfb332e6390fa99f96069d2ad92c952ee7156), finalize [`0xd63edf16a0d138081f49d36ed2376fa96d82aba920994d18623cc008c4299c0c`](https://astragal-api.onrender.com/api/proof/tx/0xd63edf16a0d138081f49d36ed2376fa96d82aba920994d18623cc008c4299c0c) |
| 13 | Strong round: one bonded anchor, sealed shares, revealed, finalized | `0x11119369c889f93f70bf15c33b570dcb5e7acd0488bd3867cba9e0f60da036b7` | anchor commit [`0x477da87cd2ce2b073d368b6050cf1b3648a6c75c1fee163e4692b5175f0065d2`](https://astragal-api.onrender.com/api/proof/tx/0x477da87cd2ce2b073d368b6050cf1b3648a6c75c1fee163e4692b5175f0065d2), anchor reveal [`0x7d4faf7a45808d51aadcc913351427f2623b0c8221d41e354a2fc021c0144380`](https://astragal-api.onrender.com/api/proof/tx/0x7d4faf7a45808d51aadcc913351427f2623b0c8221d41e354a2fc021c0144380), finalize [`0x446b0f0e489fe1af1dd3dacda077e64d61690f09057f5e8de96dcc0e66b6a4ef`](https://astragal-api.onrender.com/api/proof/tx/0x446b0f0e489fe1af1dd3dacda077e64d61690f09057f5e8de96dcc0e66b6a4ef) |
| 16 | Strong round: one bonded anchor, four keeper acks, revealed, finalized | `0x38f2539f1b3d7d11162cf8cc72e125c652ee48dd33a4d55f2898db4478243a71` | open [`0x0761cc83bac34d9d3e7aad40542622e2665f061281db70e66a5f8b9735f8ddc5`](https://astragal-api.onrender.com/api/proof/tx/0x0761cc83bac34d9d3e7aad40542622e2665f061281db70e66a5f8b9735f8ddc5), anchor commit [`0x3cdb6db25fc3dc0721dcda707aef21b73affa7f937da0e483cdd33cb37a7cc45`](https://astragal-api.onrender.com/api/proof/tx/0x3cdb6db25fc3dc0721dcda707aef21b73affa7f937da0e483cdd33cb37a7cc45), anchor reveal [`0x0676a2ff9721d7722d17e4a67e28738a6e9c4e6e9d1bcbc4cbf95696e3a7e423`](https://astragal-api.onrender.com/api/proof/tx/0x0676a2ff9721d7722d17e4a67e28738a6e9c4e6e9d1bcbc4cbf95696e3a7e423), finalize [`0xeb80598beadaefab89be2df06c64cdbc3ec790056738facb167d00bb75a56924`](https://astragal-api.onrender.com/api/proof/tx/0xeb80598beadaefab89be2df06c64cdbc3ec790056738facb167d00bb75a56924) |
| 18 | Strong round, team-only: one bonded anchor, four team keeper acks, revealed, finalized | `0x60dd49a208c8ef982ad670a379c916849be4f81fc13c087bb17fd73d95b0d8e5` | open [`0xf513b4d444e082e9b2b089ee119c15d0b226b41e1672c6ed13556b1cea54ec72`](https://astragal-api.onrender.com/api/proof/tx/0xf513b4d444e082e9b2b089ee119c15d0b226b41e1672c6ed13556b1cea54ec72), anchor commit [`0x1cb5c7fc09d895a25a701cecbd2b2a5e826025c89f3b7590c4569d11722b6547`](https://astragal-api.onrender.com/api/proof/tx/0x1cb5c7fc09d895a25a701cecbd2b2a5e826025c89f3b7590c4569d11722b6547), close acks [`0xfbd6f7700767dd05d56b3dfb884a9cece4215dd708782fab547770e8b21080c2`](https://astragal-api.onrender.com/api/proof/tx/0xfbd6f7700767dd05d56b3dfb884a9cece4215dd708782fab547770e8b21080c2), anchor reveal [`0xd284c182d9f7e368f1af82631716facf137bfcb4fd0ccdc59787ba9d0073255f`](https://astragal-api.onrender.com/api/proof/tx/0xd284c182d9f7e368f1af82631716facf137bfcb4fd0ccdc59787ba9d0073255f), finalize [`0xf2f947097b382e8b23f17fd7b1bf70decd8871c256e42eba535e7c2b19d7391c`](https://astragal-api.onrender.com/api/proof/tx/0xf2f947097b382e8b23f17fd7b1bf70decd8871c256e42eba535e7c2b19d7391c) |
| 20 | Strong round, team-only, opened through the public route and served by the unattended worker: one bonded anchor, four team keeper acks, revealed, finalized | `0xb1ac30781971de202b0b721e107658863ccb3b7bb6a44e5e71c01463f734b21a` | open [`0x59158fa00fa6f15242ceb03575b18300b802f65d080edaf15c5324eecb68725f`](https://astragal-api.onrender.com/api/proof/tx/0x59158fa00fa6f15242ceb03575b18300b802f65d080edaf15c5324eecb68725f), anchor commit [`0x26f5328e8ba8c332fc4cd907b1fe6c9b6757105587606629f72e811af51f35ab`](https://astragal-api.onrender.com/api/proof/tx/0x26f5328e8ba8c332fc4cd907b1fe6c9b6757105587606629f72e811af51f35ab), anchor reveal [`0x12b38851cb1aa6e7337b4be25de5d031980b698dacd12bf52ef6ca73dc59cbf1`](https://astragal-api.onrender.com/api/proof/tx/0x12b38851cb1aa6e7337b4be25de5d031980b698dacd12bf52ef6ca73dc59cbf1), finalize [`0x8567a2a165f07524ad2a216d5f3399b070035cacb4a5e8ad89ef2d2b5d73c09a`](https://astragal-api.onrender.com/api/proof/tx/0x8567a2a165f07524ad2a216d5f3399b070035cacb4a5e8ad89ef2d2b5d73c09a) |

The values are the ones `AstragalViews` returns from `randomness(round)`, also served by [`/api/rounds`](https://astragal-api.onrender.com/api/rounds). Rounds 13, 16, 18, 20, 22, 23 and 24 have `anchorsIncluded = 1`, so `isStrong` is true for each. Rounds 18, 20, 22, 23 and 24 were run by the team keepers with zero outside guests; round 19 was opened while the worker was off and failed, and round 21 failed on expired keeper windows (both in `docs/KNOWN_ISSUES.md`). Round 24 is also the ack-relay evidence: after the keeper learned to sign with the registered keygen key, two seats acked through the relayer with real hashes and none hit `BadSignature`, while two fell back to a direct send during a relayer-window gap.

### The fault and control pair (earlier deployment, core `0xd800512a7a9437d5645102310f84c5d6a4c09a74`)

| Step | Round 9, fault: anchor goes silent | Round 11, control: anchor reveals |
|---|---|---|
| Open | [`0xb01af5fe16bcd2cad281ef061d7f04e93c1e3fb64c27833baac06cf1c4f1eea6`](https://astragal-api.onrender.com/api/proof/tx/0xb01af5fe16bcd2cad281ef061d7f04e93c1e3fb64c27833baac06cf1c4f1eea6) | [`0x95dfbcc42bcebde55c01e38c106671fb782b0597b6f4964dfc6b89d5552a81d0`](https://astragal-api.onrender.com/api/proof/tx/0x95dfbcc42bcebde55c01e38c106671fb782b0597b6f4964dfc6b89d5552a81d0) |
| Anchor commit | [`0x1d00a8a54927158a91df1b8587d646deeed9fbd929f9c5b81e8a90f96864be94`](https://astragal-api.onrender.com/api/proof/tx/0x1d00a8a54927158a91df1b8587d646deeed9fbd929f9c5b81e8a90f96864be94) | [`0xd9495887fbd0c3eb401543b00d5d0214102ae328893b3737be01a754ecfa448b`](https://astragal-api.onrender.com/api/proof/tx/0xd9495887fbd0c3eb401543b00d5d0214102ae328893b3737be01a754ecfa448b) |
| Guest commit | [`0x684c59e850494bb3894036fd4115cc8cdfe27d421fb2ee003a7991622dd2e3a5`](https://astragal-api.onrender.com/api/proof/tx/0x684c59e850494bb3894036fd4115cc8cdfe27d421fb2ee003a7991622dd2e3a5) | [`0xcc6d3f09a6c71e8c591f5cc24887c5d7df359494131eceda0d1cf5e6be9fc658`](https://astragal-api.onrender.com/api/proof/tx/0xcc6d3f09a6c71e8c591f5cc24887c5d7df359494131eceda0d1cf5e6be9fc658) |
| Guest reveal | [`0xaf97ec175a5f256e395832eb1cc43f4980faf768f775b3ec4802e42b820d9cd4`](https://astragal-api.onrender.com/api/proof/tx/0xaf97ec175a5f256e395832eb1cc43f4980faf768f775b3ec4802e42b820d9cd4) | [`0x7ed1e14f2dd3fe694f6ed3586bf125eb259c47729376473bffe03341d78d4547`](https://astragal-api.onrender.com/api/proof/tx/0x7ed1e14f2dd3fe694f6ed3586bf125eb259c47729376473bffe03341d78d4547) |
| Close acks | [`0xb8f090eebf260d528253c9388a75974702f6742cf2531e5bb1b2adf22c1213da`](https://astragal-api.onrender.com/api/proof/tx/0xb8f090eebf260d528253c9388a75974702f6742cf2531e5bb1b2adf22c1213da) | [`0x05e6ebc66097513a841cd3633772092100c619c0baf4d353092859f510ff7498`](https://astragal-api.onrender.com/api/proof/tx/0x05e6ebc66097513a841cd3633772092100c619c0baf4d353092859f510ff7498) |
| Keeper path | reconstruct [`0x41309afef56e29076aaf8bcedf2935300113a1523ea185e936f3f909cc70d5ab`](https://astragal-api.onrender.com/api/proof/tx/0x41309afef56e29076aaf8bcedf2935300113a1523ea185e936f3f909cc70d5ab) | anchor reveal [`0xc8974f28c3466dba63d4d38d13d710ab69625d3eaaa2a2815e038265bbf240e9`](https://astragal-api.onrender.com/api/proof/tx/0xc8974f28c3466dba63d4d38d13d710ab69625d3eaaa2a2815e038265bbf240e9) |
| Finalize | [`0xbf6ebcea62b331a4fc9a880d23aeb648ea2869ffa64638a52fbb863cf97a98f1`](https://astragal-api.onrender.com/api/proof/tx/0xbf6ebcea62b331a4fc9a880d23aeb648ea2869ffa64638a52fbb863cf97a98f1) | [`0xc7318bba9caad993b915414e42964ff66253f3309c20ca6a2d0e63f8e5e06331`](https://astragal-api.onrender.com/api/proof/tx/0xc7318bba9caad993b915414e42964ff66253f3309c20ca6a2d0e63f8e5e06331) |
| Settle anchor | [`0x510fcef078b5933a4aef512c6340676a1f686abfbc46b83000a66c50e6a37e5d`](https://astragal-api.onrender.com/api/proof/tx/0x510fcef078b5933a4aef512c6340676a1f686abfbc46b83000a66c50e6a37e5d) | [`0x51ff22a7efc25cc0579f20458cbdf288f247a91aad9b699ee578f2fc68101ab3`](https://astragal-api.onrender.com/api/proof/tx/0x51ff22a7efc25cc0579f20458cbdf288f247a91aad9b699ee578f2fc68101ab3) |
| Value | `0x0e6bc2dc7e6b0e25cab8731bc093b52d14a6a3cd3cff8948cc1a61cad4f6764c` | `0x9e3eda5316a9385857f713f460b5db869686ed796624540f428640fbaea18908` |

In both rounds the recompute from public logs equals the chain value (`valueOk` is true in `evidence/rounds/previous-deployment/`), the same anchor is used in both, with its own secret per round (reconstructed in round 9, revealed in round 11), and both have one anchor and one guest included. Withdrawal of the settled refunds: [`0x1b7eb33b12114a3f4396e29e5f5747e069802e4c946a3a83854e7ff36f46940e`](https://astragal-api.onrender.com/api/proof/tx/0x1b7eb33b12114a3f4396e29e5f5747e069802e4c946a3a83854e7ff36f46940e).

### Proof records in the repo

| Evidence | File |
|---|---|
| Deployment records and constructor arguments | `contracts/deployments/diana.json` (first deployment); current stack in the tables above |
| Every round's transactions, blocks and recompute | `evidence/rounds/` |
| EVM hash to Cosmos hash map, 113 of 113 derived | `evidence/proof-links/cosmos-hashes.json` |
| Live PQC precompile gas and conformance | `evidence/p6-verify-gas.json` |
| Funding trace for every seat | `evidence/funding-trace.json` |
| Probe results P1 to P25 | `docs/PROBES.md` |
| Rule-by-rule post-quantum checklist | `docs/PQ_CHECKLIST.md` |
| Coverage and mutation report | `docs/COVERAGE.md` |
| Threat model | `docs/THREAT_MODEL.md` |

## Verify it yourself

Two ways.

1. **From the API.** `GET https://astragal-api.onrender.com/api/rounds` for round values and phases. `GET /api/seats` for the keeper seat table, with each seat's funder and KEM key pin. `GET /api/proof/tx/<hash>` for any transaction.
2. **From the chain.** Read `randomness(round)` and `isStrong(round)` on `AstragalViews` at `0xf8ed91e26ab5e7c38860240517e55b90e21dd8bb` over RPC `https://evm-testnet.qore.host`. The core at `0x30bc333b19ad70d485ed7526443b0fb530980e37` holds the state; the Views contract serves the reads.

The seat table carries a computed independence label for every seat (TEAM, TEAM-FUNDED, OUTSIDE, SPONSORED or UNTRACED), derived from the on-chain seat funder and a traced funding path. The label is shown the same way on every screen and on `/judges`.

## Use the randomness in a contract

One call on `AstragalViews` reads a round. A consumer that follows four rules cannot be steered by anyone who learns the output after entries closed:

1. Pick a round that is `Open` and whose `commitEnd` is at least `MIN_LEAD` blocks away when your state becomes irreversible.
2. Close every entry before `commitEnd`.
3. Settle only when `randomness(round)` is ready. If you need the bias-resistance claim, also require `isStrong(round)`.
4. If the round failed, refund.

`contracts/src/consumers/AstragalConsumerBase.sol` implements these rules. Working examples on chain: the Raffle, the Dice game and `ExampleCoinFlip` in the table above. `AstragalRouter` offers a request and fulfil flow with a per-consumer derivation, `derive(round, consumer, salt)`, so two consumers of one round get separate values.

## The app

Seven routes, mobile first, built for 390 px and 1440 px:

| Route | Purpose |
|---|---|
| `/` Roll | The current round and its phases, the keeper seat table, and the ledger of finalized rounds with proof links |
| `/add` | Add entropy: make an ML-DSA-87 key in the browser, sign, commit and reveal; with the keeper path alongside |
| `/verify` | Recompute any round in the browser |
| `/broken` | The experiment behind the problem: a probe contract and a live in-browser opcode scan that show why block-field randomness fails |
| `/judges` | The seat table, funding trace and computed independence status |
| `/lab` | The fault and control pair, with recompute |
| `/compare` | Side-by-side mechanics, every cell with a source |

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

- **QoreChain** for the Diana testnet, the PQC and KEM modules, the verify and key-status precompiles, EVM windows, the explorer, the faucet, and the `@qorechain/pqc`, `@qorechain/qoreseal` and `@qorechain/sdk` packages.
- **NIST** for FIPS 204 (ML-DSA) and FIPS 203 (ML-KEM).
- **Paul Miller** for `@noble/post-quantum`, used for in-browser key generation and signing.
- **Adi Shamir** for secret sharing.
- **drand** for the evmnet beacon used by the optional `/verify` classical mixing panel.
- **Foundry**, **viem**, **React**, **Vite**, **Tailwind CSS**, **Framer Motion**, **Lenis**, **TanStack Query** and **Playwright** for the tooling.
- Typefaces: Fraunces, Inter and JetBrains Mono, via Fontsource, under the SIL Open Font License.

## License

MIT. See `LICENSE`.
