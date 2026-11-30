# Known issues and limits

This file lists what Astragal does not do or has not shown yet. The `/judges` page generates its "what is not done" section from the same facts.

## Participation

- **No outside seats yet.** Every live round so far was served by the four team-run keeper seats and the team anchor. Zero outside guests have committed in a live round. The only live guest commit, in round 3, came from the team live-suite guest wallet `0xeE8FB958e07102B6fC35A74a04F243B8438e2fEb`; the commit and reveal transactions were sent by the suite runner `0xa01E27C6014076C3fbAd10aEE98f5715519D9c82`. The seat table labels each seat TEAM, TEAM-FUNDED, OUTSIDE, SPONSORED or UNTRACED from the seat's address and its on-chain funder, and all four keeper seats read TEAM today. No seat reads OUTSIDE.
- **Rounds can be opened by anyone.** `POST /api/open` is public by design. While the keeper worker is up and no round is open, one new round can be opened per 30 minutes (`OPEN_COOLDOWN_MIN`). A round opened by an outside caller is still served by team keepers, so it is counted as team-run, never as outside participation. The relayer pays the gas for each open (about 0.0568 QOR on testnet).
- **Rounds opened while the worker is off fail.** Round 19 was opened through the public route while the keeper worker was off. It had no keepers and no anchor, and it ended `Failed` with `anchorsIncluded = 0`. The route now answers `503 WorkerOff` in that state.

## Round history

- Finalized on the current stack: rounds 3 (guest-only), 13, 16, 18 and 20 (strong, team-only). The ledger on `/` and `evidence/rounds/` list each one.
- Failed or abandoned (15 of 20 rounds): 1, 2, 4 to 12, 14, 15, 17 and 19. Stale ones were closed through the permissionless `/api/finalize` after their reconstruction window. They stay in the ledger, labelled `Failed`.

## Service

- **Worker state is ephemeral.** The keeper worker and anchor run inside the API process on Render Starter. Their state lives in `0600` files under a temp directory, so a deploy or restart clears it. A round open at that moment may fail.
- **Public RPC limit.** The testnet EVM RPC rate limits per IP. The worker and `/api/health` back off on `429`, and `/api/health` serves a background snapshot and never waits on the chain. A long rate limit can still delay a round.
- **Cold starts.** Render may need a moment to answer after idle time.

## Contracts

- **Raffle:** deployed, not drawn.
- **Audit:** no external audit has been completed.
- **PqLib** is the platform library, used as deployed and not redeployed by us.

## Not claimed

- No mainnet use. Everything is on the Diana testnet.
- No claim about hybrid signing in a wallet beyond what the probes in `docs/PROBES.md` record.
