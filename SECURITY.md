# Security

Astragal runs on QoreChain Diana testnet only. It holds no mainnet funds, and the testnet QOR it uses has no monetary value.

## Reporting a problem

If you find a security problem in the contracts, the relayer API, the keeper or the app, please report it privately before publishing it:

- Open a private report through GitHub's [security advisory form](https://github.com/mohamedwael201193/astragal/security/advisories/new) for this repository.

Please include the affected file or endpoint, the steps to reproduce it on Diana testnet, and the transaction hashes if a transaction is involved. Please do not test against mainnet, and do not include private keys, seed phrases or other secrets in a report.

## Scope notes

- The contracts are deployed on Diana testnet. Addresses are listed in the [README](README.md#contracts-and-addresses).
- The known limits, including the two real findings from the QCAI runs, are listed in [`docs/KNOWN_ISSUES.md`](docs/KNOWN_ISSUES.md) and [`docs/AUDIT.md`](docs/AUDIT.md).
- The threat model, including residual risks, is in [`docs/THREAT_MODEL.md`](docs/THREAT_MODEL.md).
- Secrets are never committed. Local key files belong outside the repository, and the repository ignores `.secrets/`.
