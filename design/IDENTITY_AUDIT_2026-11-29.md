# Astragal identity audit — 2026-11-29

Side-by-side audit of Astragal against Pocket Drop, ordered by the user after
Coldread was caught as an exact Pocket Drop clone. Sources: Pocket Drop live
hero + dashboard screenshots (`~/workspace/user/media_library/image/`),
Astragal full-page captures (`frontend/evidence/screens/roll-desktop.png`,
f03d30b state), the plan §5.1 brand lock, and the skill repos read in full
(ui-ux-pro-max-skill README + stack WORKFLOW/STACK/SETUP + design-review
agent; hallmark / taste-skill / imagegen-skills READMEs; the user's SKILL.md
and patterns.md).

## Verdict on the palette

The live page already reads bone/ochre, not emerald: paper `#EFE8D8`,
ochre `#B8731F` primary, Fraunces serif headlines (Pocket Drop: grotesk
sans, stone, emerald-everything). The one green-dominant area was the dark
stage — its lifecycle diagram was drawn entirely in verdigris, so the dark
band read green. Fixed: ochre path, verdigris only on the verified final
node. Verdigris elsewhere is semantic (LIVE tags, check rings), never the
brand.

## Echoes found and replaced

| # | Echo (Pocket Drop) | Astragal replacement |
|---|---|---|
| 1 | Hero composition: two-column headline-left / artefact-right, filled pill + outline pill CTA pair, mono chip line, "Each cell is one byte of…" caption | Centred monument: ledger line, centred serif headline, the bone centred large, throw as a ledger line under it, CTAs centred below. No two-column split anywhere on the page now. |
| 2 | Triangular lattice mesh behind the hero (Pocket Drop's hero shows the same mesh next to its hexagon) | Lattice component deleted entirely (both usages). Hero background is plain paper + the existing CSS grain. |
| 3 | Magnetic buttons + follower cursor ring (the mouse-follow stack; Coldread's clone tell was "same mouse/scroll animations") | Both deleted. Buttons keep the CSS fill-up hover. No pointer-following motion remains. |
| 4 | Lenis smooth scroll (the scroll-ease feel) | Removed. Native scroll. The `?nolenis` param is a harmless no-op; `lenis` stays listed in package.json (unused) until the lockfile is regenerated. |
| 5 | Morphing pill nav that shrinks on scroll + "● Diana testnet" mono chip (Pocket Drop's nav, same rhythm) | Static bone header, no morph. Net chip removed (testnet is in the hero ledger line + footer). Links + CTA unchanged (plan §5.2). |
| 6 | ByteField caption "Each cell is one byte of the three recorded RandProbe transactions…" — Pocket Drop's caption sentence, same opening | Reworded: "The mosaic is the proof: 96 bytes from three mined transactions, each one returning BLOCKHASH 0." Label prop likewise. |
| 7 | Pinned story as steps-left / preview-card-right (same two-column rhythm as the old hero) | Single-column ledger: numbered rows, horizontal progress rule, the preview as a full-width exhibit strip under the active row. Pin + scroll-driven step kept (plan-mandated mechanism). |
| 8 | Expanding CTA: band growing marginInline 5% → 0% / radius 40 → 0 on scroll over a lattice canvas | Static ochre band, no scroll animation, no lattice. The Venus throw (1 · 3 · 4 · 6) is the signature on it. Also fixed: the band inherited `.ag-dark` #f1ead9 text on ochre (3.61:1 / 1.88:1, same C-2 fail as the button) — band text is ink now. |

## Kept — Astragal's own

- Fraunces serif headlines; bone/ochre/verdigris/oxide/slate tokens.
- ByteField bone mosaic (shape + RandProbe content are Astragal's; only the
  caption sentence echoed Pocket Drop).
- BoneTray knucklebones (faces 1/3/4/6, Venus) — the true object.
- Shatter (BLOCKHASH=0 vs beacon), dark stage, seat table + TEAM-HEAVY
  disclosure, dual marquee of real records (plan-mandated content).
- One card system, LIVE/RECORDED tags, static recorded numbers.

## ui-ux-pro-max applied

- The loop (plan → commit → build → see → review): the rebuild was verified
  by re-capturing the hero/story/dark-stage/CTA at 1280 + 390 and by the
  full e2e click matrix, not by reading code.
- Pre-delivery checklist: contrast ≥ 4.5:1 on all text (C-2, incl. the CTA
  band headline), visible focus states, reduced-motion respected, text
  reflows without clipping, 390/768/1280/1440 checked.
- Review verdict structure (design-review agent, 7 phases) used for the
  re-capture pass: interaction, responsiveness, polish, AA, edge cases,
  console health.

## Hero-full pass (2026-11-29, user correction — "the hero must NEVER be bare")

Stripping the Pocket Drop copy left the monument on a flat field — a void
risk (Coldread shipped exactly that). The hero is now full, Astragal's own:
- Backdrop: generated, text-free, palette-locked photograph of real
  knucklebones on parchment (`frontend/public/hero-bg.webp`, 1600px,
  64KB < 180KB, self-hosted, no text anywhere), veiled in paper
  (0.87 light / 0.88 dark) so ink text stays readable. Atmosphere only —
  the data stays in the foreground.
- Throws ledger (`src/components/ThrowLedger.tsx`): the three recorded
  RandProbe throws, one row per snap tx (blocks 10,943,817/818/819), four
  small bones each, block + truncated tx link, hover-a-bone reads its byte.
  Real data only, RECORDED-labelled.
- The ByteField bone stays the central monument. No second diagram in the
  hero (the lifecycle diagram lives in the dark stage; a second one would
  crowd the hero — ban 1).
- The single-throw ledger line was removed (the ledger carries it now).

## Measurements (this pass)

- typecheck / lint / vitest: clean (4/4).
- Build: 0 `data:font` in dist; Roll chunk gone (eager, C-5); index bundle
  353.82 kB (was 380.81 kB + 28.65 kB Roll chunk — Lenis/Lattice/Magnetic/
  Cursor removal outweighs the inlined Roll).
- Full e2e: **132 passed / 4 skipped, EXIT=0, 6.5 min** (all 4 projects:
  chromium-390/1440, webkit-390/1440; 136 total incl. the new ?round=N
  deep-link test and the C-31 forget test). Log `/tmp/ag-pw-identity.log`.
- Mobile 4× CPU scroll FPS: **28.8 fps, 54 long frames, 0 horizontal
  overflow, 0 console errors** (was 14.4 fps / 57 long frames per Judge 2;
  22.6 fps on the earlier measure). Reduced-motion clean, lenisOn false.
  `capture/checks.mjs` vs the preview server. The remaining cost is the
  scroll-driven story/shatter/rise work; no perpetual canvas loop remains.
- CLS: **0.0000 desktop-1280, 0.0000 mobile-390, 0 shifts** (was 0.3538 per
  Judge 2; budget < 0.1). New script `capture/cls.mjs` (PerformanceObserver,
  mount + slow scroll). Eager Roll + 60vh fallback did it.
