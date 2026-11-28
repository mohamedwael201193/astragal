# Keeper FAQ

**"Missing or invalid parameters" when submitting a tx.**
Your EVM window expired or ran out of txs/value. Open a new one
(`node ../../ops/window.mjs` for the relayer; your own window via the
keeper CLI) and wait ~10 s, then retry. Always read the EVM nonce AFTER
the window opens — opening a window advances the account sequence.

**Can a web page register my KEM key?**
No. QoreX refuses; keeper KEM keys are registered by CLI only. Never
build or use a web flow that registers a KEM key.

**What does running a keeper cost?**
1 QOR bond (returned when you leave, minus any slashing) + gas for acks
and share posts (~0.03 QOR per ack). The faucet gives 100 QOR per 24 h.

**What if my machine is offline during a round?**
With `A - T = 1` the committee tolerates one non-acking keeper per
anchor. Two flaky keepers exclude honest anchors — that is visible on
chain, not hidden. Keep the daemon (or the GitHub Action) running.

**Can the relayer steal my bond or forge my ack?**
No. Acks are ML-DSA-87 signatures verified on chain; bonds are held by
the contracts and refunded to your signed `refundTo`. The relayer can
only delay or drop your submissions — submit directly with your own
window if it does.

**My seat shows UNTRACED on /judges.**
The funding trace failed (API limit or pruned history). It is displayed
as unverified and not counted as OUTSIDE. It usually resolves on the
next 5-minute refresh; if it persists, the trace query (probe P19) is
the thing to fix, not the label.
