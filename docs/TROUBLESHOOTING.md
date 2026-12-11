# Troubleshooting and re-checking Astragal

All of this is Diana testnet (EVM chain id 9800). None of the read-only checks below needs a key.

## Re-check the recorded claims

```bash
git clone https://github.com/mohamedwael201193/astragal
cd astragal
API_URL=https://astragal-api.onrender.com node ops/reverify.mjs
```

`ops/reverify.mjs` needs Node 20 or newer and no install. It prints one line per check, `PASS`, `FAIL` or `SKIP`, and exits 1 if any check fails.

| Line | Meaning |
|---|---|
| `SKIP R12 API_URL unset` or `SKIP R15 API_URL unset` | Run it again with `API_URL` set as above. Without it the relayer health and stuck-round checks cannot read the API |
| `SKIP R12 API unreachable` | The API did not answer. The hosted API can take a short while to wake up; wait a minute and run it again |
| `FAIL R12 window live=... balance=...` | The relayer's EVM window is not live, or the relayer holds less than 20 QOR. Compare with [`/api/health`](https://astragal-api.onrender.com/api/health) |
| `SKIP R6`, `SKIP R7` or `SKIP R8` with "no anchor commit in the last N blocks" | No anchor commit fell inside the log window that these checks re-deal from. They are skipped, not passed. `REVERIFY_LOG_BLOCKS` widens the window |
| `SKIP R8 no closed round fully inside the log window` | Same idea: no closed round sits fully inside the scanned range |

The scheduled [`reverify`](../.github/workflows/reverify.yml) workflow runs the same script every day at 03:23 UTC with `API_URL` set, and writes the full output to its job summary.

## The live API

```bash
curl -s https://astragal-api.onrender.com/api/health
```

| Field | What to look at |
|---|---|
| `ok` | `true` when there are no warnings |
| `warnings` | `relayer-balance` means the relayer is under its low-balance mark; `relayer-window` means its EVM window is not live; `driver-stale` means the driver has not reported recently |
| `relayer.balanceQor` | The relayer's testnet balance |
| `window.live`, `window.remainingBlocks`, `window.remainingTxs` | The relayer's EVM authorization window. The scheduled [`renew-window`](../.github/workflows/renew-window.yml) job checks it every two hours and opens a new one when fewer than 8,000 blocks are left |
| `stale`, `ageSeconds` | Whether the cached health answer is old |

`/api/health` is cached for a short while, so a change on chain can take a few reads to show.

## Sending a transaction fails

**"Missing or invalid parameters" from the EVM RPC.** On QoreChain this usually hides an EVM authorization window problem: the window expired, or ran out of transactions or value. Read the window:

```bash
curl -s https://api-testnet.qore.host/qorechain/pqc/v1/evm_window/<qor1 address>
```

`live: false` or `remaining_blocks: 0` means the window needs to be opened again. Opening a window is a hybrid-signed transaction and advances the account sequence, so read the EVM nonce after it opens. More keeper-side answers are in the [`keeper FAQ`](../keeper/docs/FAQ.md).

**`eth_getLogs` returns an error about the block range.** The RPC allows at most 10,000 blocks per `eth_getLogs` call. Split a longer range into chunks of 10,000 blocks or fewer.

## Local setup

| Symptom | Check |
|---|---|
| `npm ci` fails | Use Node 20 or newer, and run it inside the folder that holds the `package-lock.json` (`frontend`, `backend`, `keeper` or `apps/web`) |
| `forge: command not found` | Install Foundry. The contracts pin solc 0.8.28 in `contracts/foundry.toml` |
| `forge test` cannot find `forge-std` | Run `git submodule update --init --recursive` so `contracts/lib/forge-std` is present |
| The driver should stop | Commit an empty `ops/PAUSE` file; see [`ops/PAUSE.md`](../ops/PAUSE.md) |
