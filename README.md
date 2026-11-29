# Astragal

Live site: https://astragal-ten.vercel.app

Repo: https://github.com/mohamedwael201193/astragal

A many-party, post-quantum randomness beacon for QoreChain: anyone adds
entropy from a phone with an ML-DSA-87 key, bonded anchors deal verifiable
Shamir shares sealed with ML-KEM-1024 to a bonded keeper committee, so a
sealed round yields a 32-byte value that no single party can predict, an
aborting anchor cannot withhold (its secret is reconstructed and the output
is unchanged), any contract reads it with one call, and a browser recomputes
it.

Testnet only (QoreChain Diana, EVM chain id 9800). Test QOR has no value.

Bias is priced, not eliminated. Guests add entropy; one honest anchor is
what carries the bias-resistance claim. ML-KEM here is not a
harvest-now-decrypt-later defence.

Full specification: `SPEC.md` (Phase 1). Build plan and probes:
`docs/PROBES.md`.
