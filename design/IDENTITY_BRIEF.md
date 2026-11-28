# Astragal — Identity Brief

> Written 2026-11-29 by Builder 3 (frontend + design), from
> `ASTRAGAL_BUILD_PLAN-95017011.md` (Part II, Spec 5, Phase 8, Appendix D),
> `SKILL.md` (identity-driven design) and `patterns.md`.
> No repo exists yet (`github.com/mohamedwael201193/astragal` = 404 at writing);
> this brief and the prototype in `design/proto/` are written to port verbatim
> into `frontend/` once Builder 1 creates the repo.
> Every number below is RECORDED from the plan (28 Nov 2026 reads) or labelled
> as a placeholder until a LIVE round exists. Nothing here is guessed.

## 1. Core mechanism

**Many parties roll one beacon value.**

Plain words: anyone adds entropy from a phone with an ML-DSA-87 key; bonded
anchors deal verifiable Shamir shares sealed with ML-KEM-1024 to a bonded
keeper committee of 5 (threshold 3, ack quorum 4); a sealed round yields one
32-byte value no single party can predict; an aborting anchor cannot withhold
it — its secret is reconstructed and the output is unchanged; any contract
reads it with one call; a browser recomputes it.

One-sentence pain a non-expert says out loud: **"How do I know this draw was
not rigged?"**

Tagline (140 chars, plan §1.1): "A post-quantum randomness beacon for
QoreChain: add entropy from a phone, read it from any contract, recompute it
in your browser."

## 2. One true object

**The four knucklebones + the 32-byte round value they land on.**

Astragal's motif is the knucklebone die (plan §5.1): ancient astragali land on
four faces valued **1, 3, 4, 6**; the throw where all four bones differ was
called **"Venus"**. The hero is built from real artefact bytes, not decoration:

- **Hero artefact bytes (RECORDED, plan §1.2):** the three RandProbe snapshot
  transactions that proved `BLOCKHASH = 0` inside real mined transactions on
  Diana — `0x2c30ac13…` (block 10,891,083), `0x0ce5c4e7…` (10,891,085),
  `0xe03be123…` (10,891,087) — plus the probe contract
  `0xfe36505abe761a523cd8c4c6b1eb732f8f5b79c8`. The ByteField packs these real
  tx-hash bytes inside the bone silhouette; hovering a cell shows its exact
  byte hex. Once a LIVE round finalizes, the hero upgrades to that round's real
  32-byte value (LIVE, "as of block N"); until then the recorded tx bytes are
  shown and labelled RECORDED — never a made-up value.
- **The throw:** `throwOf(value)` — four faces derived from the round value by
  the same proto function the Dice contract mirrors; "Venus" when all four
  differ. Bones tumble with framer-motion springs while a round is open and
  land on the derived faces when it finalizes. `prefers-reduced-motion` shows
  the settled throw with no tumble.
- **Supporting real numbers (RECORDED 28 Nov, re-read in Phase 0):**
  ML-DSA-87 public key 2,592 B, signature 4,627 B; ML-KEM-1024 public key
  1,568 B; committee N = 5, threshold T = 3, ack quorum A = 4; round ≈ 230
  blocks (≈ 5.5 min); ack window 60 blocks; OutsideB house
  `0x09331e1a478456cebb031c31c07f54d53e91b362` `requestCount() = 41`; OutsideA
  `0xb6EAFf4a525E711Cb90bf9DD57c389390a748386` `requestCount() = 85`;
  OutsideC VEGAS raffle `0x24f9cffaf5334b2bae7a2da0c5fd8e6dffbc291e`, pot 65 QOR,
  draws with `blockhash(storedFutureBlock)` = always 0.

## 3. Audiences & jobs

1. **First-time visitor** → understand in 5 seconds ("BLOCKHASH is 0; this
   beacon replaces it") + add entropy in one tap from `/add`.
2. **Evaluator / judge** → verify every claim in 60 seconds on `/judges`
   (12 live-read rows, never hard-coded PASS) and contribute as a judge in one
   tap — their term appears in the finalized value.
3. **Returning user / operator** → jump straight to a deep link: `/add`
   (add randomness), `/verify`, `/judges`, `/lab`, `/compare`. There is no
   separate dashboard — `/` Roll IS the landing page and the live round view
   in one (see §7).

## 4. Existing brand lock (from plan §5.1 — the frozen spec, NOT guessed)

Do NOT reuse Pocket Drop's stone-and-obsidian look. Pocket Drop is the
reference for *ease and quality of presentation only* (same calm editorial
layout, same honesty chips, same app-shell ease); Astragal's identity is bone,
ochre and verdigris.

| Token | Light | Dark | Use |
|---|---|---|---|
| `--ag-paper` | `#EFE8D8` (bone) | `#14110E` | page ground |
| `--ag-card` | `#F7F2E6` | `#1D1914` | cards |
| `--ag-ink` | `#17130F` | `#F1EAD9` | text |
| `--ag-ochre` | `#B8731F` | `#E0A04A` | accent, primary buttons (< 5–10% of viewport) |
| `--ag-verdigris` | `#2F7D6D` | `#5CC2AB` | LIVE, pass |
| `--ag-oxide` | `#A8432F` | `#E27A63` | fail, forfeit |
| `--ag-slate` | `#6B655A` | `#A59E8F` | RECORDED, muted |

- **Type:** self-hosted via `@fontsource-variable/*` (no runtime Google Fonts,
  CSP `font-src 'self'`): **Fraunces** (headings, variable, soft),
  **Inter** (UI), **JetBrains Mono** (hashes, bytes, CLI). Max 2 weights for
  display/body; `font-variant-numeric: tabular-nums` on every counter.
- **Background:** faint knucklebone-grain noise (CSS/SVG fractal noise,
  opacity 0.05–0.07), no image. Bones are inline SVG (four faces carved with
  pips/lines for 1, 3, 4, 6).
- **Contrast:** ≥ 4.5:1 body in both themes; ≥ 3:1 large display.
- **CSS prefix:** `ag-` (adapted from patterns.md `xx-`) in one stylesheet so
  landing styles coexist with Tailwind.

## 5. One signature interaction

**Hover a bone, see the byte that set its face; scroll, and the legacy row
shatters while the beacon holds.**

- **BoneTray:** four SVG bones; each bone's face is derived from specific
  bytes of the round value. Hovering a bone highlights those bytes in the
  ByteField and shows `byte # · 0xHEX · face N`. Clicking a bone re-rolls the
  tumble (ILLUSTRATION mode only; a LIVE round's throw never re-rolls).
- **Shatter:** scrolling past the legacy-vs-beacon contrast scatters the
  `BLOCKHASH = 0x0000…0000` string (dark, brittle card) while the beacon value
  card (ochre, steady) holds — `useScroll` + `useTransform`, transform/opacity
  only.
- **Lattice:** bone-coloured triangular lattice drifts on scroll, parts around
  the pointer, click shockwaves (max 4 rings) — adapted from patterns.md with
  the Astragal palette (ochre edges on paper, verdigris on dark).
- **Follower cursor:** desktop `(pointer: fine)` only, spring ring, 1.9× over
  links/buttons, polarity flip over `[data-dark]`.

## 6. Section arc — landing `/` (7 sections, SKILL.md §3)

1. **Artefact Hero** — asymmetric editorial: H1 "Roll the beacon QoreChain
   promised." (2–8 words, Rise) + 1–2 line plain lead + max 2 verb-first CTAs
   ("Add your randomness" → `/add`, "Verify a round" → `/verify`) + live
   status line + BoneTray/ByteField hero artefact. Fills first viewport.
2. **Live Big-Number Strip** — 3–5 tabular-nums counters (Count on view):
   latest round value (short), contributors in latest round, outside seats,
   raffle QOR paid, attacks refused — each with LIVE / RECORDED / SNAPSHOT
   chip + one honesty note ("addresses, not people; team-run pieces labelled
   team-run") linking to `/judges`.
3. **Pinned Scroll Story** — ~300vh, sticky preview: Commit → Seal shares →
   Acks → Reveal → Reconstruct → Finalize. 4 steps + scaleY progress bar.
   Mobile collapses to single active step.
4. **Threat Shatter / Before-After** — dark card: legacy `BLOCKHASH = 0`
   (three recorded snap txs, RECORDED) shatters on scroll; ochre card: steady
   beacon value + "abort changes nothing".
5. **Interactive Contrast Stage (dark, full-bleed)** — live SVG stroke-drawn
   diagram of the round lifecycle + terminal log of real events + "Open a
   round" CTA. Text-free generated texture only if needed; no stock art.
6. **Proof Wall / Dual Marquee** — two opposing marquees of clickable real
   records (RandProbe txs, OutsideB/OutsideA counters, raffle payouts, lab
   refusals) + editorial test-count sentence + compact stack list.
7. **Checklist & Receipt + Expanding Inset CTA** — left: 4 verification
   actions with self-drawing SVG checks; right: staggered mono CLI receipt
   (`node ops/reverify.mjs` expected last line) + pass total. Then expanding
   ochre inset CTA ("Add your randomness") → minimal 3-column footer with
   scope disclaimer ("Testnet. Diana 9800. No real value.").

## 7. Navigation & routes — PLAN Spec 5.2 governs (ROUTE CORRECTION 2026-11-29)

There is **NO `/app` dashboard, NO `/raffle` route, NO `/seats` route**.
The plan's route map is the whole site:

| Route | Page | Contents (Spec 5.2) |
|---|---|---|
| `/` | Roll | Landing + live round in one: artefact hero, live strip, round selector + phase bar (Commit, Ack + guest reveal, Anchor reveal, Reconstruct, Final) with live block countdowns, BoneTray, 32-byte value (LIVE) + throw (`throwOf(value)`, "Venus" or not), "Who is in this round" (guests/anchors/keepers acked, TEAM vs OUTSIDE), "What happened" event timeline with tx links, **raffle STRIP** (current pot, entrants, draw state, last winner + tx, "Raffles paid to OUTSIDE addresses: n of m"), **Dice below it** (last throws), buttons "Add your randomness" → `/add`, "Open a round" (only when no open round has ≥ 40 commit blocks left; calls `/api/open`), "Verify this round" → `/verify?round=N`. Empty state: "No round is open. Open one, it takes about 4 minutes to finish." Failed round state explains `RoundFailed`. Instance switch LIVE | LAB with banner "LAB: shortened windows, team-run keepers, used for the attack lab and fast demos". The SKILL.md §3 landing arc (§6 of this brief) is the design treatment OF this page: hero → strip → live round → pinned story → shatter → dark stage → proof marquee → checklist & receipt → expanding CTA. One page, one story. |
| `/add` | Add your randomness | Guided three states on ONE screen: 1. Key (create on-device, never leaves; Back up `ag1:<64 hex>`; Import; shows `0x...` + `qor1...`) → 2. Register, free (sponsored `/api/sponsor` drip, PoP, wait for `registered && possessionProven`, show tx) → 3. Contribute (round card + blocks left; "Wait for the next round" if < 25 commit blocks; "Open a round" if none; one-tap "Add randomness" with 2 s jitter ring, ML-DSA-87 sign in Web Worker, secret persisted to IndexedDB BEFORE the commit request, auto-reveal at `commitEnd`, receipt with link to `/verify?round=N&me=<address>` + downloadable `astragal-receipt-v1.json`). Tabs on the same page: **Anchor** (bond, CLI commands for `keeper/anchor.mjs`, advanced browser flow with self-relay window) and **Keeper** (requirements, seat claim, epoch countdown, **seat table lives here**, copy-paste `keeper/keeper.mjs` commands; honest copy: "Guests add entropy but do not carry the bias-resistance claim; one honest anchor does."). |
| `/verify` | Verify | Round number / pasted receipt (offline mode, "recomputed from the pasted data only") / tx hash; 7-step checklist, each green/red with evidence; step 7 is the **evmnet** drand panel (J1-01 — never quicknet), labelled CLASSICAL. Same logic as `ops/reverify.mjs` via shared `packages/proto/src/recompute.ts`. |
| `/broken` | Broken randomness | Section A: RandProbe addresses + 3 recorded snap txs with decoded logs (`blockhash = 0x00..00`, `prevrandao = 0xff..ff`), RECORDED; LIVE `eth_call` of `peek()` beside it ("eth_call is not a mined tx; the mined-tx evidence is the three rows above"); "Run it yourself" (`node ops/rand-probe.mjs`). Section B: scan table of the 5 contracts with LIVE client-side disassembly (`eth_getCode`, strip CBOR, count `0x40`/`0x44`), honest "randomness-dependent?" column. Section C: the official promise with quoted sources + bug-report link. Footer: "Floor, not a census… property of the chain's EVM context, not a bug of these teams. Offer: `IAstragal`." |
| `/judges` | 60-second checklist | See §9. Seat table here too (row 4). |
| `/lab` | Attacks + A/B panel | One card per attack row (id, plain-language attack, expected error, mined tx + explorer link, status, Re-check button, reproduce command); A/B panel per §8.1b (LIVE fault round + separate LIVE control round). |
| `/compare` | Comparison | Table of plan §1.3 as responsive cards, each cell with source link + "last read" date; two LIVE counters by `eth_call` (`requestCount()` OutsideB house + OutsideA) under caption "different projects, different goals; read-only"; "What Astragal borrows or credits" list. |

- **ONE navigation only:** bottom tab bar on phones, top bar on desktop:
  **Roll, Add, Verify, Broken, Proof** (Proof opens a submenu with
  `/judges`, `/lab`, `/compare`). No duplicate tabs, no sidebar dashboard.
- **SignReviewHost:** every signing action (key creation backup, commit,
  reveal, anchor bond) gets a review sheet (plain-English Key/Value rows +
  collapsed `<details>` with exact digest), Escape/scrim cancels, focus on
  confirm.
- **Data honesty everywhere:** `LIVE` (verdigris pulsing dot, "as of block N"),
  `RECORDED` (slate, links to tx/file), `ILLUSTRATION` (hatched border),
  `SNAPSHOT` ("Recorded snapshot" + timestamp). `snapshot.json` renders on
  first paint; upgrades to LIVE when the API responds; never 0/NaN/spinner.
  Team-run pieces labelled team-run; sponsored guests are "addresses, not
  people".
- **404 / error / offline:** every query has an error state with retry and the
  failing endpoint named. App works with the relayer down for all reads;
  actions then say "relayer unavailable, relay it yourself" and offer the
  self-relay path where implemented, otherwise hide the action with the
  reason.

## 8. The two critic docks — how the frontend carries the fixes

File 24/25 verdicts sank the BEATS claim on two 1-point docks; both land on
the frontend. Judge 1 interim (2026-11-29,
`~/workspace/astragal-judge1/JUDGE1_INTERIM_2026-11-29.md`) tightened Dock 1
further — see §8.1b.

### 8.1a Dock 1 (plan §2.17 baseline)

1. **A/B control was tautological and ran on LAB.** Fix on `/lab`:
   - The three-arm panel (Treatment / Control / Drop, plan §2.17) is computed
     in the browser from chain data only, LAB-labelled, with the exact §2.17
     statement verbatim and links to the reconstruct + finalize txs.
   - **Genuinely independent control:** beside the three arms, the panel links
     a second, real **control round** in which anchor X reveals itself
     (plan §2.17: "A second control round (X reveals itself) is shown next to
     it for visual comparison") — a real on-chain round, not arithmetic from
     the same preimage. The panel says plainly which arm is a recomputation
     and which is a separate mined round.
   - LAB vs LIVE is labelled on every number on the page; the LAB banner reads
     "LAB: shortened windows, team-run keepers, used for the attack lab and
     fast demos".

### 8.1b Dock 1 FLIP CONDITION — Judge 1 interim (STRICTER, supersedes 8.1a)

Judge 1 requires the A/B demo panel to present a **genuinely independent
control: a second control round on LIVE, ideally with an outside anchor,
recomputable by a juror from chain data — NOT a relabelled correctness
proof.** And **the demo must run on the REAL deployment, not LAB** (LAB
labelled honestly when shown).

What this changes in the frontend design:

- The `/lab` A/B panel's primary demo is a **LIVE fault round**: an anchor
  aborts on LIVE, keepers reconstruct, the round finalizes. All three arms
  (Treatment / Control-recompute / Drop) are computed in the browser from
  LIVE chain data, labelled LIVE.
- The three-arm recompute is labelled for what it is — a **correctness
  recomputation**, not the control. The **control is a separate LIVE round**
  in which the same (or an equivalent) anchor cooperates and reveals itself,
  shown side by side with its own round number, tx links, and a juror
  "Recompute" button that re-derives its value from chain data only.
  Ideally that control round's cooperating anchor is an OUTSIDE anchor; the
  panel states the anchor's class (TEAM / OUTSIDE) next to it, whatever it is.
- LAB fault rounds may still be shown (fast demos, attack lab) but ONLY in a
  separate, clearly labelled LAB section — never as the headline demo, never
  mixed into LIVE numbers.
- Until a LIVE fault round exists, the panel shows an honest empty state:
  "No LIVE fault round yet — the next LIVE round with an aborting anchor will
  appear here. The LAB fault demo below is team-run and shortened." No
  placeholder values, no staged demo.
- The `/judges` row 11 (A/B fault demo) reads the same LIVE fault round and
  its LIVE control round; it FAILs (shows "not yet run") rather than passing
  on LAB data.
2. **Total judge-facing depth grew net (+83%).** Fix: keep the whole judge
   surface tight — `/judges` is the ONE 60-second path (one-paragraph honest
   status incl. what is NOT done, Contribute-as-judge button, 12 live-read
   rows); landing tells one story in 7 sections; README ≤ ~300 lines with
   evidence in `docs/`. No sprawl: no extra pages beyond Spec 5.2.

### 8.3 Judge 1 interim — other findings built into the frontend

- **J1-01 (MAJOR) — evmnet everywhere.** Plan §2.10 says drand mixing is
  **evmnet**; §5.2 `/verify` step 7 says quicknet. The frontend uses ONE:
  **evmnet** (BN254). Every frontend reference — `/verify` step 7 panel, CSP
  `connect-src` (drand evmnet endpoint only), `/compare` copy, README — says
  evmnet and verifies/labels it as CLASSICAL. The `/verify` drand panel
  fetches the **evmnet** round and shows `mixed = sha256(value || randomness)`
  with the §2.10 quantum caveat; no quicknet URL, string, or label appears
  anywhere in the frontend. (Check `/verify` copy character by character at
  port time; this is the exact spot the inconsistency lived.)
- **J1-02 (MAJOR) — launch is TEAM-HEAVY, labelled as such.** Launch runs 4
  TEAM seats; the independence status is **TEAM-HEAVY** and must be honestly
  labelled on `/`, `/judges`, the README badge, and the video — never a
  better status than the chain shows. The seat table shows 4 TEAM seats at
  launch with funding trace; the status chip reads TEAM-HEAVY until the chain
  shows otherwise (INDEPENDENT needs TEAM+TEAM-FUNDED ≤ 2 and OUTSIDE ≥ 3).
  The hero/strip never implies outside participation that does not exist.
- **J1-04 (MINOR) — raffle disclosure.** The house guest still enters its own
  raffle, so the raffle UI must disclose **"TEAM entrants only so far"** if no
  OUTSIDE winner exists — on `/` (raffle strip), `/judges` row 5, and the video beat. The
  "Raffles paid to OUTSIDE addresses: n of m" line shows `0 of m` honestly
  until an outside win happens; never hide the TEAM-only state.

## 9. `/judges` — the 60-second path (must be flawless)

Top: (a) one-paragraph honest status generated from `KNOWN_ISSUES.md`
headings + live counts; (b) **"Contribute as a judge" button** (A5): one tap
runs the `/add` state machine in-page (create key → sponsored registration
`intent=judge` → commit → automatic reveal → receipt "Your term is in the
finalized value of round N: recompute it"), works on a phone, shows a real
"Open a round" button when none is open. This button must be a REAL
participant, not a sponsored sybil address — coordinate with Builder 1/2 on
how a judge contribution is funded/signed (sponsor reserve, `intent=judge`
slots; judge's term must appear in the finalized value).
Then 12 rows, each with a **Run** button doing a live read and showing
PASS/FAIL (never hard-coded): (1) contract code + runtime keccak vs
`deployments/diana.json`; (2) `precompiles()` pair; (3) latest finalized LIVE
round recomputes in browser; (4) **seat table** (class TEAM / TEAM-FUNDED /
OUTSIDE / UNTRACED, bond, first funder, funding group, KEM-key pin, outside
counts); (5) distinct OUTSIDE keepers/anchors/guests, SPONSORED guests, raffle
winners classified OUTSIDE — "addresses, not people", tx links; (6) lab
attacks re-read (status + revert selector); (7) tests + coverage (RECORDED);
(8) QCAI Stage 1/2 ids, scores, triage link; (9) relayer health
`/api/health`; (10) "Run it yourself": `node ops/reverify.mjs` expected last
line; (11) A/B fault demo three-arm recompute for the latest LIVE fault round
plus its separate LIVE control round (Judge 1 Dock 1 flip condition —
never LAB data passing as the demo);
(12) envelope availability (oldest `EnvelopeSealed` log still served; states
shipped availability mode honestly).

## 10. Hard bans (checked at every review)

No purple-blue gradients, no neon glow halos, no glassmorphism 3-card grids,
no stock 3D renders, no tracked-uppercase eyebrows above every heading, no
accent-coloured word per headline, no emoji icons in UI, no hype copy (never
"seamless / effortless / next-gen / revolutionize / 10x"), no fake metrics, no
fake partner tickers, no "first" / "only" / "unbiasable", no predicted scores.
Competitor swap test: replace "Astragal" with "OutsideB" — if the page still
makes sense unchanged, the design failed; redo from the true object.

## 11. Motion & performance budget

Lenis smooth scroll (`?nolenis` flag for Playwright), pinned story, shatter,
dual marquee, SVG stroke-draw, follower cursor, count-ups, magnetic buttons —
all per patterns.md. Compositor-only (transform/opacity/clip-path); canvas DPR
capped (1.5 background, 2 hero); touch redraws throttled ~30fps; all canvas
loops paused off-screen / when `document.hidden`; settled offscreen cache for
the hero bytefield. `prefers-reduced-motion: reduce` → `<MotionConfig
reducedMotion="user">`, marquees become wrapped grids, dots/carets static,
bones render settled. Mobile: zero horizontal overflow at 390px, ≥44px touch
targets, ≥16px body, AA contrast, keyboard-reachable, `aria-live` on round
state changes, no information by colour alone.

## 12. Verification (before the judges)

Prototype → stills + desktop/mobile scroll videos (Playwright + ffmpeg,
patterns.md §6) → port → verify: routing tests, reduced-motion check, 4×
CPU-throttled mobile scroll FPS, CLS < 0.1, zero console/page errors, zero
horizontal overflow at 390px. Capture the videos; the coordinator needs them
as evidence. Never present static mockups for sign-off — running recorded
prototype only.

## 13. Stack & pins (plan §5.3 — do NOT use npm "latest")

React 18.3.1, Vite 5.4.11, Tailwind 3.4.15, framer-motion 11.11.17,
@tanstack/react-query 5.59.0, zod 3.23.8, react-router-dom 6.28.0,
vitest 2.1.5, @playwright/test 1.65.1, TypeScript 5.6.3, viem 2.58.0,
lenis. Fonts: `@fontsource-variable/fraunces`,
`@fontsource-variable/inter`, `@fontsource-variable/jetbrains-mono`.
Chain reads: `https://evm-testnet.qore.host` (CORS ok); REST/CometBFT via
backend `/rpc` + `/rest/*` proxy only. CSP: `connect-src 'self'
https://evm-testnet.qore.host https://<astragal-api>.vercel.app
https://api.drand.sh` (drand **evmnet** only — J1-01; no quicknet endpoint);
`script-src 'self' 'wasm-unsafe-eval'`; no inline scripts.

## 14. Open items for the coordinator / Builders 1–2

1. Repo does not exist yet — Builder 1 creates `mohamedwael201193/astragal`;
   this brief + `design/proto/` port into `frontend/` + `design/` on creation.
2. `/judges` Contribute-as-judge funding/signing: needs Builder 1/2 decision
   (sponsor reserve `intent=judge`, real participant not sybil).
3. No LIVE round exists yet — hero + strip render the RECORDED snapshot
   (RandProbe txs, 28 Nov rival counters) until Phase 6 deploys LIVE/LAB;
   `snapshot.json` is the fallback by design.
4. Heavy steps (npm ci / build / Playwright) are SEQUENCED across Astragal,
   Coldread, Regent — one heavy build at a time; report each heavy-step start
   to the coordinator. RAM gate now: `free -m` available ≥ 800 MB before any
   heavy step; light prep needs none of it.
5. Judge 1 re-reviews at Phase 1 freeze, contract deploy, frontend live, and
   first outside seat — the J1-01 / J1-02 / J1-04 / Dock-1 items above must be
   verifiably present in the live frontend at the frontend-live review.
