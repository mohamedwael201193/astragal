# Contributing

Thanks for looking at Astragal. It is a post-quantum randomness beacon on QoreChain Diana testnet (EVM chain id 9800). Changes are proposed through pull requests.

## Before you start

- Read the [README](README.md) and the [documentation index](docs/README.md).
- The protocol is frozen as `astragal-spec-1` in [`SPEC.md`](SPEC.md). A change to protocol behaviour needs a spec version bump and new test vectors.
- Testnet only. Never commit private keys, seed phrases, mnemonics or API tokens. Local key files stay outside the repository.

## Checks to run locally

The [`ci`](.github/workflows/ci.yml) workflow runs these on every push and pull request:

| Area | Commands |
|---|---|
| Backend | `cd backend && npm ci && npm test && npm run typecheck` |
| Keeper | `cd keeper && npm ci && npm test` |
| Frontend | `cd frontend && npm ci && npx tsc --noEmit -p . && npx vitest run && npx vite build` |
| Starter (`apps/web`) | `cd apps/web && npm ci && npm run build` |
| Contracts | `cd contracts && forge test` (run `git submodule update --init --recursive` first) |
| Recorded claims | `API_URL=https://astragal-api.onrender.com node ops/reverify.mjs` and `node ops/seat-guard.mjs` |

## Pull requests

- Keep each change small and describe what it does and how you checked it.
- If a change affects a recorded claim, proof link or address, update the matching document and say which check confirms it.
- Do not weaken or remove a check to make it pass. If a check fails because of a stale record, fix the record and explain why.
- Report security problems privately, as described in [`SECURITY.md`](SECURITY.md), not in a public pull request.
