# Using Astragal's randomness in a contract

One call on `AstragalViews` reads a round. A consumer that follows four rules cannot be steered by anyone who learns the output after entries closed:

1. Pick a round that is `Open` and whose `commitEnd` is at least `MIN_LEAD` blocks away when your state becomes irreversible.
2. Close every entry before `commitEnd`.
3. Settle only when `randomness(round)` is ready. If you need the bias-resistance claim, also require `isStrong(round)`.
4. If the round failed, refund.

`contracts/src/consumers/AstragalConsumerBase.sol` implements these rules. Working examples on chain: the Raffle, the Dice game and `ExampleCoinFlip` in the contract tables in the README. `AstragalRouter` offers a request and fulfil flow with a per-consumer derivation, `derive(round, consumer, salt)`, so two consumers of one round get separate values.

