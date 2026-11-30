# Proof links — root cause, fix, live verification (Builder 1 #1, 2026-11-29)

## Verdict

The flagship defect was real, and the data was never wrong. The
**links** were wrong, in two independent ways — both confirmed from the
explorer's own shipped JavaScript, not guessed:

- **(b) CONFIRMED — the explorer indexes Cosmos hashes only.** The
  `/tx/[hash]` page fetches `cosmos/tx/v1beta1/txs/<hash>` on the
  selected network (chunk `2c60c2_5766-9.js`: `async function d(e){
  return i(await t('cosmos/tx/v1beta1/txs/${e}'))}`). An EVM hash can
  never resolve there. The page contains **zero** EVM fallback
  (`eth_getTransactionByHash` / `eth_getTransactionReceipt`: 0 hits in
  the tx-page and home chunks), and its own `/api/evm` proxy answers
  for **mainnet** (`eth_chainId` → `0x2649` = 9801; `eth_blockNumber` →
  `0x443a22`) and returns `result: null` for our Diana hashes.
- **(a) CONFIRMED — the link lands on Mainnet by default, and there is
  no testnet URL form.** Verified 30 Nov 2026 in a real browser on a
  real Diana tx: the explorer's network choice is a **cookie**
  `qore-network`, default `"mainnet"` (chunk `1gwcc07-mdtin.js`:
  `c="qore-network", d="mainnet"`). It is set by the explorer's own
  Testnet button — absent before the click, present after, and the same
  tx renders on a reload. (An earlier reading of that chunk took the
  store for `localStorage`; it is the cookie: same name, same default,
  same effect.) No `?network=` / `?net=` / `?chain=` parameter and no
  path form changes the tab; `https://explore.qore.network/testnet/tx/<hash>`
  → **404**. A fresh visitor therefore looks every Diana hash up on
  mainnet and gets the page's `Transaction not found: …` banner.
- **(b) CONFIRMED — this explorer renders Cosmos hashes only.** An EVM
  `0x` hash cannot be opened there even with the testnet cookie: the
  page answers `Transaction not found: encoding/hex: invalid byte:
  U+0078 'x'`, because it hex-decodes the hash as a Cosmos tx hash.
  Verified 30 Nov 2026 on three real Diana EVM txs (`0x0b14c4e9…`,
  `0xf9c1aed8…`, and the round-36 open `0x339eeba2…`) with the cookie
  present, and on the same hash without it. So any EVM-hash entry needs
  another link: our own check/proof page that reads the chain RPC, or
  the explorer's `/address/<0x…>` page, which does work on the selected
  network. The Cosmos-form hash of the same tx (`cosmos-hashes.json`)
  does render, which is what `explorerTxUrl` returns.
- **(c) REJECTED — the testnet index is not stale or broken.** The
  Diana Cosmos REST answers correctly for every Cosmos hash we derived
  (code 0, right heights — see below).

## The re-test's "different txs", explained

Block 10943817 holds **one** tx. Its EVM hash is
`0x22bceb…57c33`; its Cosmos hash is `9EC09492FD73…` — the exact hash
the re-test reported as "a different tx". Same tx, two hashes: the
re-test read the block's Cosmos tx list, the site cited the EVM hash.
Block 10958833 holds two Cosmos txs: `2324AEE2…` (our finalize,
`MsgEthereumTx`, `ethereumTxHash 0x333221…fd9df`) and `AB308D5F…` (a
`MsgOpenEVMWindow`, unrelated).

## Chain verification (Diana EVM RPC `https://evm-testnet.qore.host`, live 2026-11-29)

All five flagship hashes exist with receipts `status 0x1`, in exactly
the claimed blocks; each block contains exactly that tx:

| cited tx | EVM hash | block | Cosmos hash | explorer (Testnet only) |
|---|---|---|---|---|
| RandProbe deploy | `0x85f33b…462c9` | 10943816 | `9A927BC68C5F7730354ECF68D7FEA971F557A431BFAE7408330B6F7669475CD5` | `/tx/9A927BC6…` |
| snap 1 | `0x22bceb…57c33` | 10943817 | `9EC09492FD73F399347E33D531D3481CC0F785EC9C921F40EF0D235AD84D1E32` | `/tx/9EC09492…` |
| snap 2 | `0x38eaa7…2877` | 10943818 | `8E8D4C0123FA312075F2EDE724901D3245E35777A3029CEB01BC8A9366DD67FB` | `/tx/8E8D4C01…` |
| snap 3 | `0x98e30c…7e900` | 10943819 | `E00CDF88D0A13DB77187C1FB15AD4389D08E10CF2F6484FDE2A92F4C0EB985BA` | `/tx/E00CDF88…` |
| round-13 finalize | `0x333221…fd9df` | 10958833 | `2324AEE2B7DFCB1041BFB7913066EB1550BB7AB009FC5361C99A7E226134ADA7` | `/tx/2324AEE2…` |

Full map: `cosmos-hashes.json` — **113 cited EVM txs, 113 derived,
0 failed** (`ops/derive-cosmos-hashes.mjs`, run 2026-11-29T15:21Z;
method: receipt → Cosmos block txs → `sha256(raw tx bytes)` →
`cosmos/tx` → `ethereum_tx` event `ethereumTxHash` match; fail-closed,
exits non-zero on any miss). Sources: `snapshot.json` (snap txs +
deploy tx), `rounds.json`, `lab.json` (30 rows), `deployments.json`
(deploy txs), `evidence/rounds/**/*.json` (including `previous-deployment/`).

## Addresses

`/address/<0x…>` is accepted by the explorer (it converts to `qor1`
and queries `cosmos/auth` + `cosmos/bank`), but on the **selected
network** — so address links were dead for fresh visitors for the same
mainnet-default reason. Verified live: RandProbe
`0xa00d598526cacf9029d0d5e6fdab2c66f6fa5ca0` →
`qor15qx4npfxet8eq2ws6hn0m2evvmm05h9qgkhc0c`, testnet auth account
**20723, sequence 1, HTTP 200**; mainnet **404** for the same `qor1`.
(Correction, owned: an earlier check used a hand-computed `qor1`
with a segwit-style leading-0 word — `qor1qzsq6k…` — which 404s on
both networks. The repo's SDK-verified encoder in
`backend/src/health.mjs` (`qor1From0x`, 5 oracle vectors) gives the
`qor15qx4…` value above; the proof endpoint reuses it.)

## Fix

No `explore.qore.network` link can be guaranteed to resolve for a
fresh visitor — there is no testnet deep-link — so the site no longer
links there directly. Every proof link site-wide now points at the
backend proof endpoint, which resolves always:

- `GET /api/proof/tx/<evm-hash>` (`backend/src/proof.mjs`) — live
  Diana receipt + `eth_getTransactionByHash` + derived Cosmos hash +
  `explorerTxUrl` (Cosmos form, UPPERCASE) + the Testnet-switch note.
  400 on a malformed hash, 404 `TxNotFound` when no receipt exists.
- `GET /api/proof/address/<0x-address>` — live `eth_getCode` /
  `eth_getBalance` / `eth_getTransactionCount`, `qor1`, Cosmos auth
  account when one exists, `explorerAddressUrl` + note.

Frontend (`frontend/src/lib/labels.tsx`): `PROOF_TX` / `PROOF_ADDR`
replace `EXPLORER_TX` / `EXPLORER_ADDR` at **every** call site
(AbPanel, ThrowLedger, Lab, Roll incl. marquee outside counters, Broken,
SeatTable — 35 uses, 0 remaining `EXPLORER_TX` uses). The old
bare-hex `EXPLORER_TX` is deleted; `EXPLORER_TX_COSMOS` /
`EXPLORER_ADDR` remain exported as the correct explorer forms for
secondary use. Docs fixed the same way (`docs/PROBES.md`,
`docs/QOREX_PROBE.md`, `docs/THREAT_MODEL.md`,
`frontend/src/data/results.json` explorer field). `/verify`,
`/judges`, `/add` untouched.

## Live verification

Local backend (no env secrets; default testnet URLs), 2026-11-29:

| check | result |
|---|---|
| `GET /api/proof/tx/0x22bceb…57c33` | 200, block 10943817, status `0x1`, from `0x8ab5…`, to RandProbe, gas `0x186a0`, cosmos `9EC09492…` |
| `GET /api/proof/tx/0x333221…fd9df` | 200, block 10958833, status `0x1`, to core `0xd800…`, cosmos `2324AEE2…` |
| `GET /api/proof/tx/0x1234` | 400 `BadHash` |
| `GET /api/proof/tx/0x0000…0001` | 404 `TxNotFound` |
| `GET /api/proof/address/0xa00d…5ca0` | 200, `isContract true`, code 422 B (matches the recorded 422 B runtime), balance 0 QOR, nonce 1, `qor1…5qgkhc0c`, cosmos account 20723/seq 1 |
| `GET /api/proof/address/0x1234` | 400 `BadAddress` |
| `npx vitest run` (backend) | 35/35 pass (incl. 5 new proof tests, offline) |

Deployed-backend verification — `https://astragal-api.onrender.com`
(Render auto-deploy of push 90c0666, live 2026-11-29 ~15:28 UTC):

- `GET /api/proof/tx/0x22bceb…57c33` → **200** (404 on tries 1–2 while
  the old deploy still served; 200 from try 3), cosmos
  `9EC09492FD73…`, block 10943817, status `0x1`
- `GET /api/proof/tx/0x333221…fd9df` → **200**, block 10958833,
  cosmos `2324AEE2B7DF…`
- `GET /api/proof/address/0xa00d…5ca0` → **200**, `isContract true`,
  code 422 B, `qor15qx4npfxet8eq2ws6hn0m2evvmm05h9qgkhc0c`, cosmos
  account 20723 / sequence 1
- `GET /api/health` → still `ok:true`, headBlock 10976421, relayer
  22.56 QOR, window live
