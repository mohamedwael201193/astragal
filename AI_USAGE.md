# AI usage

Astragal was built by Mo (DEVMO) with AI agents doing much of the drafting, testing and operations, under his direction. This file says what that means in practice, because the award it matters for is about how the work was made, not only what it does.

## How the work was organised

- Several builder agents worked in parallel, one per area: contracts, backend and relayer, keeper and anchor tooling, frontend, and evidence collection. Each worked in its own copy of the repository and returned a patch.
- A separate reviewer agent read each patch before it reached `main` and answered KEEP or CHANGE. Pushes waited for the KEEP, and several patches were sent back and fixed first, for example the `/api/open` lock and the keeper ack key.
- That reviewer step covered the main build. Later work in December, among it the `/account` page, the step summary, the live-suite card, the README proof-hash record (`evidence/proof-links/readme-hashes.json`) and the CI jobs, was done by a single agent in the main repository and pushed after its own unit tests, the live re-verify script, browser end-to-end runs at 390 and 1440 pixels against the deployed site and a real QoreX wallet session, without a separate reviewer.
- A comparison agent audited the repository against the build plan and listed the claims that had no evidence behind them. That list drove the corrections now recorded in `docs/KNOWN_ISSUES.md`.
- The agents had shell, git, chain RPC and browser tools. They held no keys of their own. The keys they used were supplied at run time from files outside the repository, including the deployer seed the ops scripts read, and no key material is stored in the repository. The dashboard faucet funded the suite runner. Model vendors are not named per change; what is recorded is which agent did what and which reviewer decision let it in.

## What the agents did

- Drafted and changed the contracts, the backend, the keeper worker and the frontend.
- Ran the testnet deploys, funding, rounds and test runs, and recorded the transaction hashes in `evidence/`.
- Wrote and ran the tests. Numbers in the README come from runs recorded in the docs, with the command given, not from estimates.
- Made the demo film from screen recordings of the live site; the narration is a generated voice, not a recording of a person.
- Wrote the docs from measurements rather than from memory, including this file, `docs/AUDIT.md` and `docs/KNOWN_ISSUES.md`.

## What the human did

- Set the goals, the limits and the rules: testnet only, real data only, no invented outside users, no competitor names, no secret in the repository.
- Owns the registration, the video and the submission, and decided when a round counted as evidence.
- No secret is stored in the repository; keys live in files outside it and are read by the scripts at run time.

## Where agent output was wrong, and what caught it

- Keepers acked with the unified key instead of the ML-DSA key they had registered on chain, and the chain answered `BadSignature`. The fix, and the round that proved it, are recorded in `docs/KNOWN_ISSUES.md`.
- A round was described as relayed when two seats had gone through the relayer and two had sent directly during a relayer-window gap. The wording now says exactly that, seat by seat.
- Round 21 failed on expired keeper windows while the keeper log showed only a JSON-RPC error code. The chain's own reason is now surfaced in the log, and a window keeper was added. On the hosted service its renewals currently fail with a PQC signature error, so the five keeper and anchor windows are renewed by hand with a script meanwhile, while the relayer's window is renewed by a scheduled workflow (see `docs/KNOWN_ISSUES.md`).
- Browser tests still expected round 12 of an earlier core after the redeploy, and eight of them failed against the live site; they were moved to a live round. CI also failed for a while because the re-verify script found README hashes that had no recorded status; they are now recorded and checked.

## Limits of this account

- Agent output can be wrong. The on-chain facts (hashes, values, statuses) can be checked by anyone through `/api/proof/tx/<hash>`, `/api/rounds` and the RPC, without trusting this file.
- Commit messages and code comments are not evidence of approval. Approval is recorded outside the repository.
- No outside user, testimonial or competitor comparison was invented for this repository.
