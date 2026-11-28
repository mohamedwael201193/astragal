// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Domains} from "./Domains.sol";

/// @title Shamir
/// @notice Shamir secret sharing over the prime field GF(P), P = 2^256 - 189 (Spec 3.4).
/// @dev Polynomial: f(x) = s + a_1 x + ... + a_{T-1} x^{T-1} mod P, with
///      a_i = uint256(keccak256(abi.encode(DOM_COEF, seed, uint8(i)))) mod P.
///      Interpolation is verified with the integer relation of Spec 3.4 — no modular
///      inverse is needed on chain. The TypeScript reference (packages/proto/src/shamir.ts)
///      implements the same relation; shared vectors prove the two agree.
library Shamir {
    /// @dev Largest 256-bit prime: 2^256 - 189.
    uint256 internal constant P = 0xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF43;

    /// @notice Evaluate the dealing polynomial at x.
    /// @param s Secret (field element; callers enforce s < P).
    /// @param seed Independent 32-byte seed for the coefficients.
    /// @param t Threshold (number of coefficients + 1); t >= 1.
    /// @param x Evaluation point, 1..255.
    /// @return y f(x) mod P.
    function evalAt(uint256 s, bytes32 seed, uint8 t, uint8 x) internal pure returns (uint256 y) {
        require(t >= 1, "Shamir: t");
        require(x >= 1, "Shamir: x");
        // Horner from the top coefficient down: y = a_{t-1}; y = y*x + a_{t-2}; ... y = y*x + s.
        y = 0;
        for (uint256 i = t - 1; i >= 1; i--) {
            uint256 a = uint256(keccak256(abi.encode(Domains.DOM_COEF, seed, uint8(i)))) % P;
            y = addmod(mulmod(y, x, P), a, P);
        }
        y = addmod(mulmod(y, x, P), s, P);
    }

    /// @notice Verify that `sClaim` is the interpolation at 0 of the shares (xs, ys).
    /// @dev Checks sClaim * D == sum_i ys[i] * coef_i (mod P), where num_i = prod_{j != i} xs[j],
    ///      den_i = prod_{j != i} (xs[j] - xs[i]) (signed small integers), D = prod |den_i|,
    ///      coef_i = sign(den_i) * num_i * (D / |den_i|). No modular inverse.
    ///      Returns false for any malformed input or sClaim >= P.
    /// @param xs Share x-coordinates, strictly increasing, each 1..255.
    /// @param ys Share values, each < P, same length as xs.
    /// @param sClaim Claimed secret.
    /// @return ok True iff the relation holds.
    function checkInterpolation(uint8[] memory xs, uint256[] memory ys, uint256 sClaim)
        internal
        pure
        returns (bool ok)
    {
        uint256 n = xs.length;
        if (n == 0 || n != ys.length) return false;
        if (sClaim >= P) return false;
        for (uint256 i; i < n; i++) {
            if (xs[i] < 1) return false;
            if (ys[i] >= P) return false;
            if (i > 0 && xs[i] <= xs[i - 1]) return false;
        }
        // D = prod_i |den_i| and coef_i per share, all in int256 (small: |den_i| <= 255^(n-1)).
        // coef_i = sign(den_i) * num_i * (D / |den_i|); the quotient is computed as a
        // product prod_{k != i} |den_k| instead of a division, so no precision is lost.
        int256 d = 1;
        int256[] memory absDens = new int256[](n);
        int256[] memory signs = new int256[](n);
        for (uint256 i; i < n; i++) {
            int256 den = 1;
            for (uint256 j; j < n; j++) {
                if (j == i) continue;
                den *= int256(uint256(xs[j])) - int256(uint256(xs[i]));
            }
            // den != 0 because xs are distinct.
            absDens[i] = den >= 0 ? den : -den;
            signs[i] = den >= 0 ? int256(1) : int256(-1);
            d *= absDens[i];
        }
        int256[] memory coefs = new int256[](n);
        for (uint256 i; i < n; i++) {
            int256 num = 1;
            int256 q = 1;
            for (uint256 j; j < n; j++) {
                if (j == i) continue;
                num *= int256(uint256(xs[j]));
                q *= absDens[j];
            }
            coefs[i] = num * signs[i] * q;
        }
        uint256 dMod = uint256(d) % P;
        uint256 lhs = mulmod(sClaim, dMod, P);
        uint256 rhs = 0;
        for (uint256 i; i < n; i++) {
            uint256 coefMod;
            if (coefs[i] >= 0) {
                coefMod = uint256(coefs[i]) % P;
            } else {
                uint256 m = uint256(-coefs[i]) % P;
                coefMod = m == 0 ? 0 : P - m;
            }
            rhs = addmod(rhs, mulmod(ys[i], coefMod, P), P);
        }
        return lhs == rhs;
    }
}
