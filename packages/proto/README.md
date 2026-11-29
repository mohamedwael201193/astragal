# @astragal/proto

TypeScript reference implementation of the Astragal protocol math — no
dependencies, pure JS (BigInt field arithmetic, hand-rolled keccak256).

## What it mirrors

| Module | Solidity counterpart |
|---|---|
| `src/keccak.mjs` | the EVM `KECCAK256` opcode |
| `src/abi.mjs` | `abi.encode` / `abi.encodePacked` |
| `src/domains.mjs` | `contracts/src/libs/Domains.sol` |
| `src/shamir.mjs` | `contracts/src/libs/Shamir.sol` (P = 2^256 − 189) |
| `src/digests.mjs` | the digest layouts in `Astragal.sol`, `KeeperRegistry.sol`, `AstragalRaffle.sol`, `AstragalDice.sol` |

## Vectors

`node gen-vectors.mjs` regenerates `vectors/*.json` deterministically
(fixed xorshift seed — same input, same output, every run):

- `shamir.json` — dealing polynomials, share values, Lagrange recovery at
  0, the integer-relation check (true/false), and edge cases (t = 1,
  secret = P − 1, wrong secret).
- `digests.json` — every protocol digest for fixed inputs
  (chainid 9800, fixed placeholder contract addresses).
- `recompute.json` — round-value recomputation from (dealer, secret)
  pairs: terms, accumulator XOR, `DOM_OUT` value, and `derive` outputs.

`contracts/test/Vectors.t.sol` reads these files and asserts the on-chain
libraries reproduce every value — the cross-language proof.

## Use

```js
import { evalAt, interpolateAtZero, secretCommit, derive } from '@astragal/proto/src/index.mjs';
```
