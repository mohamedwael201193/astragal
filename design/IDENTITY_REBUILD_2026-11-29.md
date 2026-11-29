# Astragal — Identity Rebuild (2026-11-29)

## Trigger

The user opened https://astragal-ten.vercel.app/ himself and judged the
**design and images very bad** ("ديزين وصور وحشة جدا"). The parent's harsh
review round 1 (29 Nov 05:38–05:48 EET, 1920px) confirmed it with specifics.
This rebuild is from scratch, not a tweak: the plan §5.1 bone/cream palette
read as cream to his eye, the hero-bg photo was the image he judged, the
knucklebone SVGs were crude figure-8s, and the hero as a whole failed his
eye even though the ByteField mosaic passed QA as an anchor.

## What changed

### Palette — "Night ledger" (supersedes plan §5.1 on the user's direct order)

Dark-first, ONE identity in both colour schemes (the prefers-color-scheme
split is deleted). Warm near-black ink ground, bone text, oxide fire, ochre
gold, verdigris only for verified/live. Never violet.

| Token | Value | Contrast (text on ground / card) |
|---|---|---|
| `--ag-paper` | `#17130E` | — |
| `--ag-card` | `#221C15` | — |
| `--ag-deep` | `#0E0C09` | — |
| `--ag-ink` | `#EFE7D6` | 15.03 / 13.71 |
| `--ag-ochre` | `#E0A04A` | 8.18 / 7.47 |
| `--ag-verdigris` | `#5CC2AB` | 8.59 / 7.84 |
| `--ag-oxide` | `#DE6538` | 5.30 / 4.84 |
| `--ag-slate` | `#A89E8A` | 6.97 / 6.36 |
| `--ag-ochre-ink` | `#17130F` | 8.18 (on ochre) |

All text pairs AA (≥ 4.5:1), computed 2026-11-29. The dark stage is now
DEEPER than the ground (`--ag-deep`), so it still reads as a stage. Radius
is sharp (taste-skill: sharp for developer tools) — cards 12px, buttons
10px, nav links / marquee items 8px; status/tag chips stay pill (they are
labels, not buttons). One card system, unchanged otherwise.

### Images — the photo is deleted, the bones are redrawn

- `public/hero-bg.webp` (knucklebones on parchment, 64 KB) is DELETED, not
  regenerated. Per taste-skill the hero is the work, not a mood — the work
  is the ByteField mosaic + the throw strip. Nothing decorative survives.
- The knucklebone SVG (Bone.tsx + ByteField.tsx + favicon) is REDRAWN: the
  first path was a figure-8 (two stacked circles with a deep waist) whose
  pips read as the digit "8", and the face number sat at y=97 — half-clipped
  in the amber band. The new path is one elongated body (66 × 84) with a
  shallow 4px waist, rounded ends and a central ridge; the number sits
  INSIDE the bone at y=88, where it cannot clip.
- `public/favicon.svg` recoloured to the new palette (ink ground, ochre
  bone, ink pip).
- The ByteField's cell colours were the OLD light-palette ochre/verdigris
  (dark on dark) — now bright ochre `#E0A04A` / verdigris `#5CC2AB` at
  0.9-alpha outline. That was the mosaic's low-contrast complaint.

### Hero — flat ink, the artefact, the type

Ledger line + H1 "Roll the beacon." (Fraunces 700 — the shared h1/h2/h3
rule is 560 and Tailwind preflight left it thin) + lead + the ByteField
mosaic (300px desktop / 200px phone — the parent called the 240px bone
SMALL) + the throw strip (three recorded throws: four small bones + block
+ Venus/not-Venus, faces only; the ledger below carries the tx links) +
two CTAs. NO caption under the visual (taste rule 1 — the old "Hover a
cell to read its byte." duplicated the ByteField's own "Hover a cell to
inspect its byte." hint). The strip bones are a static display
(`interactive={false}` — no tab stop, no hover, no entrance): the
interactive bones live in the ledger at 44px and the hover interaction
lives in the mosaic. H-2 still holds (hero-fit e2e test is the gate).

### Shatter — fracture, not scatter

The legacy `BLOCKHASH = 0x0000…0000` string renders WHOLE at every scroll
position (struck-through in oxide, dimmed) while a fracture line draws
across it on scroll (SVG stroke-draw). The first version scattered the
string in 4-char fragments — mid-scroll the fragments overlapped each
other and the card heading ("BLOC / KHAS / H 0 / x000 / 0…00 / 00") and
the text was illegible at every intermediate position by design.

### CTA band — numerals, Venus stated once

The band carries the Venus throw as large Fraunces numerals ("1 · 3 · 4 · 6")
with the definition stated ONCE. The first version had the four bones on
it (crude figure-8s, half-clipped numbers) AND the Venus definition twice
in two consecutive lines (the tray's own line plus the caption). Per
taste-skill one object never carries the page — the bone is already in the
hero, the round card and the ledger.

### Footer — a real footer

Four columns (brand + © 2026 + status, Pages, Proof, App), contact
(GitHub), "Open the app" (→ /add — the app has no separate /app route;
`/add` is where you participate), no duplicated "Roll" (the old footer
had a "Roll" column heading AND a "Roll" link). Root cause found: the
`.ag-footgrid` class existed in App.tsx with NO CSS rule — the footer was
three stacked blocks, never a grid. The 64px top margin is gone (the band
already pads 32px below itself); the ~140px void above the footer was
margin + band padding stacked. Section paddings tightened where they
stacked into ~150px voids (shatter 56 → 40, dark stage 72 → 56, proof /
checklist / live-round 56 → 48, band 48 → 32).

### Data fixes (parent harsh review #1 + Builder 1)

- **Flagship tx link:** the hash `0x22bceb…57c33` is REAL (block 10943817,
  status 1, to RandProbe `0xa00d5985…`, verified live from Diana RPC) —
  only the LINK was wrong. The explorer hex-decodes the path segment and
  'x' is not a hex digit. `EXPLORER_TX` now strips the `0x` (one change in
  `frontend/src/lib/labels.tsx`, fixes every caller). `EXPLORER_ADDR`
  untouched (not flagged). The explorer's client-side Mainnet/Testnet
  switcher still needs a live-browser confirmation that the bare-hex link
  lands on the Diana/testnet view.
- **Block numbers:** the true set is 10943817 / 18 / 19 (all three receipts
  verified live). The 10891083/85/87 numbers were the OLD superseded
  RandProbe deployment's snaps. Exactly one frontend source file had them
  (`frontend/src/pages/Roll.tsx:312`, the terminal string) — fixed. The
  brief §2 carried the same stale numbers + the old probe address — fixed
  there too (an earlier provider hash-chain contract 85 → 103, re-read live 29 Nov).
- **"Run it yourself":** `ops/reverify.mjs` is now SERVED at
  `/ops/reverify.mjs` (a byte-identical copy in `frontend/public/ops/`,
  secret-scanned clean) and linked from the receipt card and the /judges
  row 10 detail. The site previously 404'd it.

### The invisible primary CTA (critical)

Every filled amber primary LINK (nav CTA, hero CTA, round-card CTA, 404
link) rendered as an EMPTY amber pill: the text was in the DOM but
invisible by default, appearing only on hover. Root cause: the global
`a:visited` rule (0,1,1) beat `.ag-btn--primary` (0,1,0), so every VISITED
primary link got ochre text on an ochre pill. Fixed with `:where()` —
the body-link rule is now zero-specificity, so component links always win.
Filled amber BUTTONs were never affected (they are `<button>`, not `<a>`).

### Copy — words to match the data

- "Sixty seconds to certain." → "The record, check by check." (the old
  H2 overclaimed against the receipt's own "1 passed · 0 failed ·
  20 skipped").
- The round card: a RECORDED tag on the throw + a status line under the
  LIVE/LAB tabs ("LIVE instance · No round is open — no LIVE deployment
  exists yet, so there is nothing to roll. The throw below is recorded,
  not live."). The LIVE tab + the landed throw read as "THE BEACON IS ON"
  next to "No round is open" — the throw is the first recorded RandProbe
  tx, not a live round, and now it says so twice.
- "Real records, clickable." is true again now that the flagship link
  resolves (see above).
- The Recorded throws ledger is widened (720 → 880px) and left-anchored —
  it was a narrow centred island in dark space. The dark-stage terminal
  card is filled (what the probe is + its address) — its column was mostly
  blank next to the diagram card.

## Two items NOT found in the repo (reported, not fixed)

- **"Roll again" hero button (intermittent):** the string "Roll again"
  occurs ZERO times in the entire repo (frontend source, e2e specs, docs,
  dist). The only buttons on `/` are the two hero CTAs, the two round-card
  CTAs and the ticker-pause button — all statically rendered (no condition,
  no race) and all clicked by the e2e matrix on every run. The parent is
  asked to identify the exact element (a screenshot of the load where it
  appears would settle it); there is no button to fix.
- **"THE BEACON IS ON":** the literal string occurs ZERO times repo-wide.
  It is the parent's read of the LIVE tab + the landed throw next to "No
  round is open" — fixed by the status line + RECORDED tag above.

## Taste rules applied (tasteskill.dev + design-taste-frontend, read in full)

No caption/description under any image/visual; every visual renders at
1440/1024/768/390; one section per screen (hero alone on screen one);
equal edges; hover micro-animations only (linked card lifts, photo zooms,
buttons step/press, underlines draw — no tilt/carousels/timed tabs); real
photographs where they fit (none fit here — the photo was deleted);
real full-colour icons; small diagram visuals in cards; shader effects
only on tech, ONE effect only (none used); never violet; one object never
carries the page; 60–80 words/screen on tech; "the hero is the work, not
a mood"; dark pages/heroes are tech-only; radius sharp for fintech/dev
tools; deal, never choose by taste; check in a real browser at
desktop/tablet/phone.

## Preserved (re-applied on the new identity)

CL-1 H2 renames + proof-before-story order; H-2 hero-fit (CTAs above the
fold, re-measured on the new hero); C-6 perf fixes (no scroll-scatter, no
smooth scroll-behavior, no Story height animation, chunked Shatter —
now the fracture); C-32 nowrap; C-34 ticker pause; C-15 touch targets;
C-22 data (an earlier provider hash-chain contract 103); J1-01/J1-02/J1-04 disclosures; the click-test
matrix (including the hero-fit + ticker-pause tests).

## Fate Field hero (design bar D-1…D-9, 2026-11-29 — supersedes the strip hero above)

The six-reference bar replaced the incremental hero tweaks. The strip hero
(300px ByteField mosaic + throw strip) was built, then replaced before it
ever deployed: the mosaic was still a box, the strip still pushed the CTAs
down, and three visuals still competed (D-1/D-2/D-6). The new hero is one
canvas, `FateField.tsx`, full-bleed across exactly one screen
(`min-height: calc(100svh - 96px)` — the nav measures ~90px, not the 72px
first assumed; re-measured 2026-11-29: hero bottom 793.8 ≤ 800 desktop,
836 ≤ 844 mobile):

- the sky: concentric beacon rings centred at (W/2, H·0.38), thin ochre
  strokes fading with distance, one verdigris "verified" ring;
- the figure: the redrawn knucklebone, monumental behind the type (~52%
  of hero height, ochre outline, faint card fill, no pips);
- the landscape: the 96 real bytes as a mountain range — one overlapping
  triangular peak per byte, height = the byte value, ochre (verdigris
  above 200). Overlapping bases, so the range reads as one ridge, not
  needles. Hover a peak → the readout chip shows
  "byte #43 · 0x55 · tx 2 · block 10,943,818" (aria-live). The hover
  redraws the whole canvas in place — no flicker, no disappear (the
  Regent mosaic bug, same day, is the failure mode this avoids: no
  settled-cache blit, no 0-size draw).
- the type: "Roll the beacon." at clamp(64px, 10vw, 148px) — 128px, one
  line at 1280px, two lines on a phone — over the artwork, ledger line
  above, two CTAs below. No caption under the visual (the readout chip
  IS the ledger line, H-3). Mobile bottom padding 96px so the fixed tab
  bar never covers a CTA (Judge 2 #5 item 7 — e2e asserts CTA bottom ≤
  tab-bar top − 8px; measured 558 ≤ 783).
- draw-on-demand only (mount/resize/hover, no loop, no scroll handler —
  the C-6 lesson). `ByteField.tsx` deleted; the `Bone interactive` prop
  deleted (the strip was its only user); `.ag-throwstrip` /
  `.ag-hero-bone` CSS deleted.

## Artefact-bytes data fix (found building the Fate Field, 2026-11-29)

`snapshotArtefactBytes()` hardcoded three tx hashes (0x2c30ac13…,
0x0ce5c4e7…, 0xe03be123…) that matched NO recorded transaction anywhere
in the repo — the only copies were the function and its test (introduced
in 03d9f60; snapshot.json's snap txs were later updated by the RandProbe
redeploy and this function was not). The hero mosaic was drawing bytes
the site could not prove. Fixed: the function now takes the tx hashes as
a parameter and Roll passes `snap.gap.snapTxs` — snapshot.json is the
single source of truth; the test asserts the real first bytes
(0x22/0x38/0x98) and that exactly 3 txs are required.

## Instant navigation (user standing UX rule, 2026-11-29)

NO LOADING on navigation, ever. The defect was the Suspense fallback
"Loading…" on every lazy route (parent round-1 caught it on /judges and
/compare). Fix: `src/lib/preload.ts` (same chunks as App's lazy() calls,
deduped by Vite) + idle preload of all chunks after first paint +
hover/focus intent preload on every nav/footer/tab-bar link + Suspense
fallback `null` (the word "Loading…" never renders) + AbPanel's
`/verify?round=` plain anchor converted to a router Link (it was a
full-page reload). Verified by `capture/clickthrough.mjs` (clicks every
route desktop + mobile with video evidence, samples for "Loading" at
+0/+100/+300ms after every click, cold deep-link to /judges) and by two
new e2e tests in `click.spec.ts`. The LIVE/LAB toggle and /add tabs are
state switches — instant already, covered by the same tests. Button
progress text ("Calling…", "Reading code…") on /broken and /verify is
NOT a navigation loading state — it is honest in-progress text on an
explicit user-started RPC call, and stays.
