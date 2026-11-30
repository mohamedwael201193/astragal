# Proof records

Every transaction hash in this file is status `0x1`. The two entries in the
Value row are round values, not transactions. Each link opens the live proof
endpoint for that transaction: the receipt, the block, and the Cosmos hash the
Diana explorer needs. On the explorer, switch the header network to Testnet
first. The EVM hash itself also renders on QoreChain's Dashboard explorer at
`https://dashboard.qorechain.io/explorer/tx/<0x hash>` once its header is on
Testnet; the standalone explore.qore.network cannot render a `0x` hash.

## Earlier deployment

The first deployment of the same contract set carries the paired fault and
control rounds below. Its records live in `evidence/rounds/previous-deployment/`.

| Contract | Address |
|---|---|
| Astragal (core) | `0xd800512a7a9437d5645102310f84c5d6a4c09a74` |
| AstragalViews | `0x9e9ef0e039e1cd60ec15934ffc8bb7979e91430d` |
| KeeperRegistry | `0xf837f71c4b1af661ff4781cdf4331efe1200a9e3` |
| AstragalSettlement | `0x4206d3247bce0c80ef6b4a69493234b3606e4254` |
| AstragalRouter | `0x48e0209f8a1a47788c0a789fb068d35c7773866e` |


## The fault and control pair

The pair runs on the earlier deployment, core `0xd800512a7a9437d5645102310f84c5d6a4c09a74`.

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

The earlier deployment's own round numbers are separate from the current
stack's. Read from `AstragalViews` at `0x9e9ef0e039e1cd60ec15934ffc8bb7979e91430d`
on 2026-11-30: round 24 `Open`, round 25 `Failed`, round 26 `Finalized`, round
27 `Finalized` (the Q14 fulfil), round 28 `Failed` (the Q15 round, after both
after-deadline attempts reverted). A "round 24" in the current stack's tables is
a different round from the earlier deployment's round 24.

In both rounds the recompute from public logs equals the chain value (`valueOk` is true in `evidence/rounds/previous-deployment/`), the same anchor is used in both, with its own secret per round (reconstructed in round 9, revealed in round 11), and both have one anchor and one guest included. Withdrawal of the settled refunds: [`0x1b7eb33b12114a3f4396e29e5f5747e069802e4c946a3a83854e7ff36f46940e`](https://astragal-api.onrender.com/api/proof/tx/0x1b7eb33b12114a3f4396e29e5f5747e069802e4c946a3a83854e7ff36f46940e).

## Proof records in the repo

| Evidence | File |
|---|---|
| Deployment records and constructor arguments, current stack | `contracts/deployments/diana.json` (`live` and `lab` sections); the first deployment's records are in `evidence/rounds/previous-deployment/` |
| Every round's transactions, blocks and recompute | `evidence/rounds/` |
| EVM hash to Cosmos hash map, 127 of 127 derived (generated 2026-11-30T00:13Z) | `evidence/proof-links/cosmos-hashes.json` |
| Live PQC precompile gas and conformance | `evidence/p6-verify-gas.json` |
| Funding trace for every seat | `evidence/funding-trace.json` |
| Probe results P1 to P25 | `docs/PROBES.md` |
| Rule-by-rule post-quantum checklist | `docs/PQ_CHECKLIST.md` |
| Coverage and mutation report | `docs/COVERAGE.md` |
| Threat model | `docs/THREAT_MODEL.md` |

