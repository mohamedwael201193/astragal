# Identity Brief — Astragal

- Core mechanism: Throw fate in public. Commit a secret, reveal it, read one shared value.
- One true object: the 32-byte round value. Every finalized round ends in one. Its first four bytes become four knucklebone faces (1, 3, 4, 6), by the site's own throwOf(). The whole page draws from that value, not from decoration.
- Audiences and jobs:
  1. First-time visitor: understand in five seconds that a bone is thrown by many hands and nobody can pick the face, then try /add.
  2. Evaluator or judge: see the real round, its real value, its real windows in blocks, and a link to verify it.
  3. Returning user: reach /add or /verify in one tap.
- Brand lock, read from src/index.css (not recalled): ground #17130e, card #221c15, ink #efe7d6, ochre #e0a04a (accent, under 10% of the viewport), verdigris #5cc2ab (live or verified only), oxide #de6538 (fault only), slate #a89e8a. Display Fraunces Variable, body Inter Variable, mono JetBrains Mono Variable.
- Signature interaction: scroll throws the bone. The page pins one astragal and a ring of 32 ticks, one tick per byte of the live round value (tick length is the byte). Scrolling walks the round's four real windows (commit, acknowledge, reveal, reconstruct) and fills the ring tick by tick until the value stands complete. Hover or focus a tick to read its byte.

## Data honesty
- Round number, value, open block and window lengths come from the live API (/api/rounds?limit=1) and are tagged LIVE. Until it answers, the page shows the recorded snapshot, tagged RECORDED, never zeros.
- Block time (about 1.5 s) is the figure measured on Diana in this project's tests; window durations are shown in blocks first, seconds second and marked approximate.
- No partner logos, no counts of people, no invented metrics.

## Competitor swap test
The bone, the 32-tick value ring and the four windows exist only because of this protocol's own round shape. Swap the name for another beacon and the ring, the faces and the window lengths would be wrong.

## Hard bans honoured
No purple gradients, no glass cards grid, no 3D stock render, no emoji, no hype copy, no fake logo ticker, no scroll-jacked prose (the pin holds a diagram, text stays readable and selectable, native scroll speed).
