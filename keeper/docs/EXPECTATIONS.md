# What a keeper seat promises

- **Ack within the ack window.** After `commitEnd`, decrypt your envelope
  for every anchor of the round, check the plaintext is
  `(1, round, anchor, seat)` and that its share matches the on-chain
  `shareCommit`. Sign the ack. An ack is a signed statement: "I hold a
  share that matches the dealer's on-chain commitment."
- **Post shares if an anchor you acked aborts.** After `revealEnd`, if a
  certified anchor you acked has not revealed, post your share. If
  reconstruction then fails because too few ackers posted, every acker
  who did not post is slashed `KEEPER_SLASH` (0.5 QOR LIVE).
- **Never decrypt before `commitEnd`.** Decrypting early would let you
  (with `T-1` other keepers) learn secrets before the reveal windows.
  The daemon enforces this; a malicious keeper can break it, which is
  why the design assumes fewer than `T = 3` colluding keepers.

## What is slashed

| Situation | Consequence |
|---|---|
| You acked an anchor, it aborted, you did not post, reconstruction failed | `KEEPER_SLASH` (0.5 QOR) from your seat bond |
| You acked and posted, reconstruction succeeded from other keepers | Nothing (no grief by timing) |
| You never ack | Nothing directly — but with `A = 4` needed and `N = 5`, two non-acking keepers exclude honest anchors (visible in `Acked` logs) |

## Leaving

`leaveSeat` takes effect next epoch; your bond is withdrawable one epoch
after that (so every round of your last epoch can still settle/slash).
