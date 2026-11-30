# AI usage

Astragal was built by Mo (DEVMO) with AI agents doing much of the drafting, testing and operations, under his direction.

## What the agents did

- Drafted and changed the contracts, backend, keeper worker and frontend.
- Ran the testnet deploys, funding, rounds and test runs, and recorded the transaction hashes in `evidence/`.
- Wrote and ran the tests. Every number in the README comes from a run, with the command given in the docs.
- Reviewed each change before it reached `main`. A separate reviewer agent read each patch and answered KEEP or CHANGE. Nothing was pushed without a KEEP, and several patches were sent back and fixed (for example the `/api/open` lock).

## What the human did

- Set the goals, limits and rules (testnet only, real data only, no invented outside users).
- Owns the registration, the video and the submission.
- Holds the accounts and keys. No secret is stored in the repository.

## Limits of this account

- Agent output can be wrong. The on-chain facts (hashes, values, statuses) can be checked by anyone through `/api/proof/tx/<hash>`, `/api/rounds` and the RPC, without trusting this file.
- Commit messages and code comments are not evidence of approval. Approval is recorded outside the repository.
