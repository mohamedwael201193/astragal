# Durable PAUSE for the Actions driver (J1-15, Builder 1 #6)

The driver opens rounds on an hourly cadence. To stop it, commit an (empty)
file named exactly `ops/PAUSE` (this file, `ops/PAUSE.md`, is documentation
only — it does NOT pause anything). To resume, delete `ops/PAUSE` and push.

What the flag stops:

- The `drive` workflow: its first step checks for `ops/PAUSE` and skips the
  whole run (no `npm ci`, no driver, no artifact) when the file exists in
  the checkout.
- The driver itself: `keeper/driver.mjs` checks at startup, before the
  startup sweep, and exits 0 with a `driver-paused` log line. A pause
  committed mid-run is caught by the in-loop check within one tick (30 s).

Why a committed file: the old mechanism was a local untracked `ops/PAUSE`
on the builder's machine. The Actions workflow does a fresh checkout every
run, so it never saw the file — round 10 opened mid-pair (inside round 9's
commit window) while the pause existed locally. A committed flag is the
only form that survives the checkout.

What the flag does NOT do:

- It does not finalize or settle rounds that are already open. While paused,
  stale Open rounds stay Open (that is how rounds 7/8 sat Open past
  reconEnd). Unpause to let the driver close them, or finalize by hand
  (`node ops/finalize-stale-rounds.mjs --rounds 7,8 --secrets-dir <dir>`).
- It does not stop direct calls to the backend relayer (`POST /api/open`,
  `/api/finalize`, …) — it gates the driver only.
- It does not cancel a workflow run that is already executing: cancel that
  run in the Actions tab, or let it finish — the in-loop check stops its
  new spend within 30 s of the pause commit landing on main.

History: round 10 (open tx 0x06859170…, block 10956349) was opened by the
driver mid-pair because of this gap; see round 10 in
frontend/src/data/rounds.json. The fix was proven by dry run 2026-11-29:
with `ops/PAUSE` present the driver exits 0 after `driver-paused` with no
startup sweep; without it the same command runs the sweep.
