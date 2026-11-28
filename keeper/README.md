# Keeper — run an Astragal keeper seat in 15 minutes

A keeper holds one of the 5 committee seats. You decrypt sealed shares,
ack anchors whose share matches the on-chain commitment, and post shares
if an anchor you acked aborts. Your bond is 1 test QOR (you fund it
yourself from the dashboard faucet — 100 QOR per 24 h). The team never
lends a bond for a seat that counts as OUTSIDE.

Testnet only (`qorechain-diana`, EVM 9800). Test QOR has no value.

## 1. Install

```bash
node --version   # >= 20
git clone https://github.com/mohamedwael201193/astragal
cd astragal/keeper
npm ci
```

## 2. Make keys

```bash
node keeper.mjs init --secrets keeper-secrets.json
# prints ONLY your addresses (0x... and qor1...). The file holds your keys
# (mode 600). Back it up; never share it, never commit it.
```

## 3. Fund from the faucet

Dashboard faucet: https://dashboard.qorechain.io (100 QOR per 24 h).
Send ~3 QOR to your `0x` address (1 QOR bond + gas).

## 4. Register (CLI only)

```bash
node keeper.mjs register --secrets keeper-secrets.json
# Registers your ML-DSA-87 key with proof of possession, then your
# ML-KEM-1024 key. A web page must NEVER register/replace an encryption
# key (founders' rule) — that is why this is a CLI step.
node keeper.mjs check --secrets keeper-secrets.json
# Expect: pqRegistered true, kemOnChain true, kemKeyHash printed, balance.
```

## 5. Claim a seat

```bash
node keeper.mjs claim-seat --seat 3 --refund <your 0x address> --secrets keeper-secrets.json
# Your bond (1 QOR) goes to the KeeperRegistry; refundTo receives it back
# when you leave (one epoch cooldown).
```

## 6. Run

```bash
node keeper.mjs run --seat 3 --relay https://<api-url> --secrets keeper-secrets.json
# Ticks every 3 s (2 s on LAB). Logs are JSON lines; shares are held in
# memory and in keeper-state.json only until the round settles, then erased.
```

Or copy `templates/keeper-action.yml` into your own repo's
`.github/workflows/` and set the secrets it names — it runs the same loop
in GitHub Actions, re-triggered hourly.

## Leaving

```bash
node keeper.mjs leave --seat 3 --secrets keeper-secrets.json
# Your bond is withdrawable one epoch after the leave takes effect.
```

See `docs/EXPECTATIONS.md` (what a seat promises, what is slashed) and
`docs/FAQ.md` (window expiry, "Missing or invalid parameters", costs).
