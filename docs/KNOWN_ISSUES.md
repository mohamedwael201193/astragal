# Known issues and limits

This file lists what Astragal does not do or has not shown yet. The `/judges` page generates its "what is not done" section from the same facts.

## Participation

- **No outside seats yet.** Every live round so far was served by the four team-run keeper seats and the team anchor. Zero outside guests have committed in a live round. The only live guest commit, in round 3, came from the team live-suite guest wallet `0xeE8FB958e07102B6fC35A74a04F243B8438e2fEb`; the commit and reveal transactions were sent by the suite runner `0xa01E27C6014076C3fbAd10aEE98f5715519D9c82`. The seat table labels each seat TEAM, TEAM-FUNDED, OUTSIDE, SPONSORED or UNTRACED from the seat's address and its on-chain funder, and all four keeper seats read TEAM today. No seat reads OUTSIDE.
- **Rounds can be opened by anyone.** `POST /api/open` is public by design. While the keeper worker is up and no round is open, one new round can be opened per 30 minutes (`OPEN_COOLDOWN_MIN`). A round opened by an outside caller is still served by team keepers, so it is counted as team-run, never as outside participation. The relayer pays the gas for each open (about 0.0568 QOR on testnet).
- **Rounds opened while the worker is off fail.** Round 19 was opened through the public route while the keeper worker was off. It had no keepers and no anchor, and it ended `Failed` with `anchorsIncluded = 0`. The route now answers `503 WorkerOff` in that state.

## Round history

- Finalized on the current stack: round 3 (guest-only) and rounds 13, 16, 18, 20, 22, 23 and 24 (strong, team-only: `ackSeats = 15`, `anchorsIncluded = 1`, `certifiedMask = 1` on each). The ledger on `/` and `evidence/rounds/` list each one.
- **Round 24 is the ack-relay evidence, and it is partial.** The keeper used to sign acks with the unified key while the chain holds the keygen ML-DSA key, so every relayed ack failed `BadSignature` (round 23: four `ack-relay-failed` with `SimulationReverted: BadSignature`, then four `acked-direct`). The keeper now reads the registered account key and picks the keygen or unified key to sign with (`keeper/keeper.mjs`, `pickSigningKeyName`, 5-minute cache). Round 24 proves the fix: seat 1 `acked-via-relay` `0xfdeb31a99f89be9e03ea73097cde7e5561898a36cc438f159e9b54fe0fc7dac7` and seat 3 `acked-via-relay` `0x5ef7854178ce811a60a9fd0532edab8e9683c821c18e3f7fc244971dbe50a04f`, with zero `BadSignature` lines. Seats 2 and 4 did not relay: `/api/ack` answered `503 RelayerWindowUnavailable` at 08:28:15Z (the relayer window was between windows at that moment) and the direct send went out a fraction of a second later, `0x7c3ec74a8b5e4bdc1ab182d3550bbccff5a19f2cf55e82e315d95ff203148e00` and `0x90c2082b3fa78cabba8d3f1c703d375e053e147e47286fdf63afe622de76ef53`. So the relay path is proven, and a round where all four seats relay has not happened yet.
- **Round 21 Failed on an expired keeper window.** The four keeper EVM authorisation windows expired at block ~11012490. A send from a dead window is refused by the chain with JSON-RPC `-32602` ("Missing or invalid parameters"), and the keeper's log line cut the message before the chain's own words, so the cause was invisible. Round 21 (opened at block 11013657) got no keeper acks, could not certify, and `finalize` marked it `Failed` with `anchorsIncluded = 0`. The fix is in the repo, not in the ledger: the windows are renewed in place by the in-process window keeper, and round 22 (opened at block 11015734) finalized with `ackSeats = 15`, `anchorsIncluded = 1`, `certifiedMask = 1`.
- Failed or abandoned (16 of 24 rounds): 1, 2, 4 to 12, 14, 15, 17, 19 and 21. Stale ones were closed through the permissionless `/api/finalize` after their reconstruction window. They stay in the ledger, labelled `Failed`.

## Service

- **Worker state is ephemeral.** The keeper worker and anchor run inside the API process on Render Starter. Their state lives in `0600` files under a temp directory, so a deploy or restart clears it. A round open at that moment may fail.
- **The relayer's window is renewed from outside the service, by a scheduled GitHub Action.** The keepers' and the anchor's windows renew themselves in place (`keeper/window-keeper.mjs`, every 5 minutes; held back while a round is open, for at most 30 minutes), and their renewal transactions carry the memo `astragal window keeper`. The relayer's window cannot renew in process: the API holds the relayer's classical key only, and opening a window is a hybrid-signed cosmos transaction, so it needs the relayer's PQ secret, which the service does not have. It is renewed by the repo's `renew-window` workflow (`.github/workflows/renew-window.yml`, cron `17 */2 * * *`, `ops/window.mjs`, memo `astragal window`, 500 transactions per window). Measured on chain: the live window opened at block 11,018,420 and expires at 11,035,700, and the open transaction is the only transaction in that block, sent by the relayer account `qor14l4ynyadwt8phr6gcjs8sshjtjkhcad76vjz4f` with that memo; GitHub Actions run `46382263424` started at 08:30:17Z and finished successfully at 08:30:52Z, which is that block. Between windows `/api/ack` answers `503 RelayerWindowUnavailable` and keeper acks go out directly from the keeper's own window, which is what happened to seats 2 and 4 in round 24. What this costs if it lapses: the driver's `openRound`, `closeAcks`, `finalize` and `settleAnchor` are permissionless and are then sent from a keeper's own EVM account instead (`pickDriverSender` in `backend/src/relayer.mjs`), so rounds keep running; guest and anchor payload relays then leave from a keeper's window instead, and only `ack` needs the relayer (a keeper-sent ack would skip the chain's ML-DSA check), so the keeper seats send their acks directly from their own windows.
- **Public RPC limit.** The testnet EVM RPC rate limits per IP. The worker and `/api/health` back off on `429`, and `/api/health` serves a background snapshot and never waits on the chain. A long rate limit can still delay a round.
- **Cold starts.** Render may need a moment to answer after idle time.

## Contracts

- **Raffle:** deployed, not drawn.
- **Audit:** no external audit has been completed and QCAI has not run. `docs/AUDIT.md` records that status, what has been checked instead, and what a run would be pasted from.
- **PqLib** is the platform library, used as deployed and not redeployed by us.

## Not claimed

- No mainnet use. Everything is on the Diana testnet.
- No claim about hybrid signing in a wallet beyond what the probes in `docs/PROBES.md` record.
