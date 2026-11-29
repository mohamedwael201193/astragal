# Astragal frontend prototype — `design/proto/`

Live site: https://astragal-ten.vercel.app

Repo: https://github.com/mohamedwael201193/astragal

Isolated animated prototype (SKILL.md §8). Ported and live: the production
frontend is `frontend/` in the repo (see the live site above).

## Route map (plan Spec 5.2 — governs; no /app, /raffle, /seats)

`/` Roll · `/add` · `/verify` · `/broken` · `/judges` · `/lab` · `/compare` · 404.
One nav only: Roll, Add, Verify, Broken, Proof (submenu: /judges, /lab, /compare).

## What is in here

- `src/pages/` — all 7 routes + 404, per Spec 5.2 copy and structure.
- `src/components/` — `bits` (Tag/Count/Rise/Magnetic/Cursor/SvgCheck), `Bone` +
  `BoneTray` (faces 1/3/4/6, Venus), `ByteField` (real RandProbe tx bytes),
  `Lattice`, `Nav` (single chrome per breakpoint), `Story`, `Shatter`,
  `ExpandingCta`, `SeatTable` (TEAM-HEAVY launch, computed status),
  `AbPanel` (Dock 1 flip condition), `JudgeContribute` (A5), `SignReviewHost`.
- `src/lib/` — `labels` (Tag + snapshot fallback), `throw` (throwOf mirror).
- `src/data/snapshot.json` — RECORDED snapshot (plan §1.2/§0.4 reads, 28 Nov
  2026; `capturedAt` is the real assembly instant). Renders on first paint;
  upgrades to LIVE when the API responds.
- `capture/` — `video.mjs` (desktop/mobile scroll videos), `checks.mjs`
  (reduced-motion + 4× CPU-throttled mobile FPS + overflow).
- `e2e/` — routes, labels, nodead specs (Playwright, 4 projects).
- `test/throw.test.ts` — vitest for throwOf + artefact bytes.

## Keeping rounds.json current (J1-19 — the keep-current process)

`src/data/rounds.json` is the archive of finalized/failed rounds the site
renders on first paint. It lagged the chain three times (J1-16b → J1-17 →
J1-19) because every fix was a one-round hand catch-up. The process now:

- Script: `frontend/scripts/sync-rounds.mjs`. Fetches live
  `/api/rounds` (origin `ASTRAGAL_API_URL`, default
  `https://astragal-api.onrender.com`) and appends any round missing from
  `rounds.json`, in the established record shape. It NEVER modifies an
  existing entry, never guesses a tx hash (`txs: {}`, `finalizeBlock: null`
  — the API does not report them), and leaves `valueOk: null` on
  script-added rounds (no chain re-verification — that is reverify/Judge 1).
- When it runs: as the frontend `prebuild` step (`frontend/package.json`),
  so every `npm run build` — including the Vercel build — syncs first and
  the deployed snapshot is current as of that deploy by construction.
- If the API is down: the script warns on stderr, leaves the committed
  `rounds.json` untouched, and exits 0 — the build succeeds and ships the
  last committed snapshot, stale but correct. (No auto-commit loop: a
  commit from CI would trigger another workflow run.)
- By hand: `node frontend/scripts/sync-rounds.mjs` (no-op when current).

## Judge fixes baked in

- J1-01: evmnet ONLY, everywhere (drand panel, CSP, copy). The literal string
  for the other beacon appears nowhere in this prototype.
- J1-02: launch is 4 TEAM seats, TEAM-HEAVY, labelled as such on `/` and
  `/judges`; status is computed from seat rows, never typed.
- J1-04: raffle strip discloses “TEAM entrants only so far” until an OUTSIDE
  winner exists.
- Dock 1 flip: `/lab` A/B panel runs on the REAL (LIVE) deployment with a
  separate LIVE control round; the three-arm recompute is labelled a
  correctness check, not the control; LAB lives in its own section.

## Run it (heavy step — sequenced, one build at a time)

```sh
free -m            # available must be >= 800 MB; never two heavy builds at once
npm ci
npm run typecheck && npm run lint && npm test
npm run build && npm run preview -- --port 4173 --strictPort
npx playwright test
node capture/checks.mjs
npm run dev        # port 5180, then in another shell:
node capture/video.mjs desktop && node capture/video.mjs mobile
```

Stills + videos land in `evidence/` (stills: hero, pinned story, shatter, dark
stage, proof, receipt, CTA, fullPage — capture via Playwright screenshots in
the e2e run or `capture/stills.mjs` when added).

## Port checklist (do at port time — P-5 and the rest)

- [ ] P-5: add the real API origin to `vercel.json` CSP `connect-src`
  (currently `'self' https://evm-testnet.qore.host https://api.drand.sh`
  only — `/api` calls will fail without the origin).
- [ ] Wire `useLiveWithSnapshot` fetchers to `/api/round/:id`, `/api/seats`,
  `/api/health` (Builder 2 backend) and the `eth_call` counters on `/compare`.
- [ ] Replace the Add-page state walk with the real `contribute.ts` state
  machine + Web Worker ML-DSA (Phase 5 step 5); secret persisted BEFORE commit.
- [ ] Replace the Judges/Lab “NOT RUN” stubs with live reads (12 rows, attack
  receipts, A/B LIVE fault round + LIVE control round).
- [ ] Copy `design/IDENTITY_BRIEF.md` to `design/` in the repo; keep this
  prototype dir out of the repo (it is the scratch prototype, not the app).
- [ ] Commits as DEVMO <72895329+mohamedwael201193@users.noreply.github.com>,
  author AND committer, no AI/co-author text outside AI_USAGE.md; push
  straight to main; verify the live auto-deploy bundle after every push.
