// @astragal/proto — the TypeScript reference implementation of the Astragal
// protocol math: keccak256, abi.encode helpers, domain tags, Shamir sharing
// over GF(2^256-189), and every protocol digest (Spec 2.4, 2.9, 3.4).
// It mirrors contracts/src/libs/* exactly; shared vectors in ./vectors
// prove the two sides agree, and test/Vectors.t.sol checks them on chain.
export * from './keccak.mjs';
export * from './abi.mjs';
export * from './domains.mjs';
export * from './shamir.mjs';
export * from './digests.mjs';
export * from './independence.mjs';
export * from './recompute.mjs';
