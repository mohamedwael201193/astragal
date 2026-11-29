#!/usr/bin/env bash
# claim-lint.sh — language and claim sweep (plan §8 step 8, J1-10).
#
# The repo, README, docs, app copy and posts must not contain:
#   "first randomness", "the first", "only randomness", "unbiasable",
#   "unbreakable", "quantum-safe randomness" without qualifier, any
#   predicted score or rank, "users" for addresses, "decentralized"
#   without the seat counts beside it, TODO, FIXME, lorem, a
#   secret-looking string.
#
# Usage: bash scripts/claim-lint.sh [--strict]
#   Default: hard failures exit 1; soft warnings are printed, exit 0.
#   --strict: warnings also fail.
#
# Scope notes (why the grep is shaped this way):
# - "the first" is banned as a CLAIM (first project / first randomness),
#   but "first" legitimately describes sequence in evidence and probe
#   records ("first live rounds", "first inbound", "first funder") and in
#   code comments ("the first version"). The hard check therefore flags
#   "first randomness" / "only randomness" / "unbiasable" / "unbreakable"
#   everywhere EXCEPT lines that are themselves the ban record (the fix
#   note, the rule text, the e2e test asserting absence). "the first"
#   alone is a warning only when it sits next to a claim noun.
# - "users" is flagged as a warning in user-facing copy (addresses, not
#   people — plan §0.2). Quoted judge bars ("named first users") are
#   allowlisted by the exclusion below.
# - "decentralized" must carry seat counts beside it (a digit within the
#   same line); lines without a digit are warnings.
# - Predicted scores: lines claiming Astragal WILL score/rank, or a
#   "predicted" score. Rival scores and judge verdicts recorded in
#   docs/PROBES.md and docs/JUDGE1_FIXES.md are history, not predictions,
#   and are excluded from that pattern.
# - Secret-looking strings: a QUOTED literal of 16+ chars assigned to
#   seed / mnemonic / private key / token. Function calls
#   (generateMnemonic(), keccak256String('seed-1')), comments ("Seed:
#   read in-process only"), and the public deterministic fuzz seed
#   0x617374726167616c ("astragal") are not secrets. Bare 64-hex tx
#   hashes are legitimate evidence and are NOT flagged.
# - "quicknet" anywhere is a bug (J1-01: evmnet only) — except the fix
#   record itself, which must name what was removed.
set -u
cd "$(dirname "$0")/.." || exit 1

STRICT=0
[ "${1:-}" = "--strict" ] && STRICT=1

FAIL=0
WARN=0
fail() { echo "FAIL: $1"; FAIL=1; }
warn() { echo "WARN: $1"; WARN=1; }

# --- file sets ---------------------------------------------------------------
# All tracked text files, minus generated / vendored / lockfile noise.
ALL_FILES=$(git ls-files 2>/dev/null | grep -v -e '^frontend/node_modules/' -e '^keeper/node_modules/' -e '^backend/node_modules/' -e '^contracts/lib/' -e '^contracts/out/' -e 'package-lock\.json$' -e '\.webm$' -e '\.png$' -e '\.webp$' -e '\.svg$' -e '^scripts/claim-lint\.sh$' || true)
# (J1-11: this script itself is the ban record — its header quotes the banned
# phrases and TODO as rule text. It is excluded from its own scans; the
# exclusion above is the fix, not a loophole — every other file is scanned.)
USER_FACING=$(printf '%s\n' "$ALL_FILES" | grep -e '^README\.md$' -e '^frontend/src/' -e '^frontend/index\.html$' -e '^docs/COMPARE\.md$' -e '^docs/OUTREACH\.md$' -e '^docs/FEST_PAGE\.md$' -e '^posts/' || true)
EVIDENCE_FREE=$(printf '%s\n' "$ALL_FILES" | grep -v -e '^evidence/' -e '^docs/PROBES\.md$' -e '^docs/JUDGE1_FIXES\.md$' || true)

grep_files() { # $1 = pattern (ERE, case-insensitive), $2 = file list
  [ -z "$2" ] && return 1
  printf '%s\n' "$2" | xargs grep -n -i -E "$1" 2>/dev/null || true
}

# Lines that ARE the ban record, not a claim.
META='claim deleted|not\.toContain|No predicted scores|would make "unbiasable" false|no "first" / "only" / "unbiasable"'

# --- hard failures -----------------------------------------------------------
HITS=$(grep_files 'first randomness|only randomness|unbiasable|unbreakable' "$ALL_FILES" | grep -v -i -E "$META" || true)
[ -n "$HITS" ] && { fail "over-claim phrases (first/only randomness, unbiasable, unbreakable):"; echo "$HITS"; }

HITS=$(grep_files 'quantum-safe randomness' "$ALL_FILES" | grep -v -i 'not quantum-safe\|is not.*quantum-safe\|quantum-safe randomness.*qualif' || true)
[ -n "$HITS" ] && { fail "'quantum-safe randomness' without qualifier:"; echo "$HITS"; }

# TODO/FIXME are uppercase markers; lowercase 'todo' as a JSON status value
# (keeper/test/e2e-local.mjs) is not one.
HITS=$(printf '%s\n' "$EVIDENCE_FREE" | xargs grep -n -E 'TODO|FIXME' 2>/dev/null || true)
[ -n "$HITS" ] && { fail "TODO / FIXME:"; echo "$HITS"; }
HITS=$(printf '%s\n' "$EVIDENCE_FREE" | xargs grep -n -i 'lorem ipsum' 2>/dev/null || true)
[ -n "$HITS" ] && { fail "lorem:"; echo "$HITS"; }

# Predicted score/rank for Astragal (user-facing + docs, not probe history).
HITS=$(grep_files 'predict(ed|ion|ing)?.{0,40}(score|rank)|will (score|rank|be #?1)|score(d)? (of )?(8|9)[0-9](\.[0-9])?' "$USER_FACING")
[ -n "$HITS" ] && { fail "predicted score/rank:"; echo "$HITS"; }

HITS=$(grep_files "(seed|mnemonic|private[_-]?key|GITHUB_TOKEN|VERCEL_TOKEN|RELAYER_SECP_KEY)[[:space:]]*[:=][[:space:]]*[\"'][A-Za-z0-9+/=_-]{16,}[\"']|sk-[A-Za-z0-9]{16,}" "$ALL_FILES" | grep -v -e '0x617374726167616c' -e 'RELAYER_SECP_KEY.*dashboard' -e 'set in the Render dashboard' -e 'set in dashboard' || true)
[ -n "$HITS" ] && { fail "secret-looking string:"; echo "$HITS"; }

# --- soft warnings -----------------------------------------------------------
HITS=$(grep_files 'the first.{0,30}(randomness|primitive|beacon|protocol|project|quantum|only)' "$USER_FACING" | grep -v -i -E "$META" || true)
[ -n "$HITS" ] && { warn "'the first' next to a claim noun in user-facing copy:"; echo "$HITS"; }

HITS=$(grep_files '\busers\b' "$USER_FACING" | grep -v -i 'first users\|named first users\|keyboard users' || true)
[ -n "$HITS" ] && { warn "'users' for addresses (say addresses, not people):"; echo "$HITS"; }

HITS=$(grep_files 'decentrali[sz]ed' "$USER_FACING" | grep -v '[0-9]' || true)
[ -n "$HITS" ] && { warn "'decentralized' without seat counts beside it:"; echo "$HITS"; }

HITS=$(grep_files 'quicknet' "$ALL_FILES" | grep -v -i -E 'J1-01|evmnet only|no quicknet|not used|never|any "quicknet" string' || true)
[ -n "$HITS" ] && { warn "'quicknet' string (J1-01: evmnet only):"; echo "$HITS"; }

if [ "$FAIL" = 1 ]; then echo "claim-lint: FAIL"; exit 1; fi
if [ "$WARN" = 1 ] && [ "$STRICT" = 1 ]; then echo "claim-lint: FAIL (--strict, warnings present)"; exit 1; fi
if [ "$WARN" = 1 ]; then echo "claim-lint: PASS with warnings"; else echo "claim-lint: PASS"; fi
exit 0
