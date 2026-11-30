// Astragal backend config — env var names per Spec 7.1 (adapted: Render, not Vercel).
// Only secret: RELAYER_SECP_KEY (secp256k1 relayer key, 0x-prefixed 32 bytes).
// Everything else is a plain address/URL/number. Never log any secret value.
import { z } from 'zod';

const addr = z.string().regex(/^0x[0-9a-fA-F]{40}$/, 'must be a 0x address');
const optAddr = z.string().regex(/^0x[0-9a-fA-F]{40}$/).optional().or(z.literal(''));

const schema = z.object({
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  HOST: z.string().default('0.0.0.0'),
  EVM_RPC_URL: z.string().url().default('https://evm-testnet.qore.host'),
  REST_URL: z.string().url().default('https://api-testnet.qore.host'),
  COMET_RPC_URL: z.string().url().default('https://rpc-testnet.qore.host'),
  CHAIN_ID: z.coerce.number().int().default(9800),
  NETWORK: z.string().default('diana-testnet'),
  // Contract addresses (empty until deployed; endpoints that need them answer 503)
  ASTRAGAL_LIVE: optAddr,
  REGISTRY_LIVE: optAddr,
  VIEWS_LIVE: optAddr,
  ASTRAGAL_LAB: optAddr,
  REGISTRY_LAB: optAddr,
  VIEWS_LAB: optAddr,
  RAFFLE_LIVE: optAddr,
  DICE_LIVE: optAddr,
  RAFFLE_LAB: optAddr,
  DICE_LAB: optAddr,
  ROUTER_LIVE: optAddr,
  ROUTER_LAB: optAddr,
  DRANDMIX_LIVE: optAddr,
  SPONSOR_CONTRACT: optAddr,
  // Relayer
  RELAYER_SECP_KEY: z.string().optional(), // secret; presence only is ever checked/logged
  RELAY_ENABLED: z.enum(['true', 'false']).default('true'),
  SPONSOR_ENABLED: z.enum(['true', 'false']).default('true'),
  RELAY_MODE: z.enum(['window']).default('window'), // window mode only; hybrid lane NOT used (P3)
  RELAYER_LOW_BALANCE_QOR: z.coerce.number().default(20),
  // Gas limits: MEASURED, not guessed (Builder 2 #2 audit, 2026-11-29).
  // Diana charges gasUsed = max(true cost, 50% of the limit) and enforces
  // an EIP-7623-style floor on the gas LIMIT itself: a tx whose limit is
  // below 21,000 + 10/zero-byte + 40/non-zero-byte of calldata is refused
  // ("insufficient gas for floor data gas cost") before it executes.
  // Binding cost per op = max(execution cost, calldata floor), measured
  // live on Diana (receipts + eth_estimateGas replays at parent blocks,
  // rounds 2/7/9/12/13). Standard, from the GAS_FINALIZE precedent
  // (49,500 limit vs 55,129 true cost -> two OOG reverts, 0.0144 QOR
  // burned): every limit holds >=50% headroom over its binding cost.
  // Raising a limit costs nothing extra while the 50% floor stays below
  // the true cost; where the floor exceeds the true cost the overcharge
  // is named below. The relayer's simulate() cannot catch a thin limit
  // (it estimates gas; the sent tx uses this explicit limit).
  GAS_COMMIT_GUEST: z.coerce.number().int().default(450000), // was 297,000: 9.3% headroom over the measured 271,812 (r12 receipt; estimate 271,572; calldata floor 209,340). 450,000 = 65.6% headroom; floor 225,000 < true cost, so no extra charge. Also used by raffle enterSigned (its true cost is UNMEASURED — no live tx yet).
  GAS_COMMIT_ANCHOR: z.coerce.number().int().default(1000000), // was 682,000: 12.1% headroom over the measured 608,499 (r12 receipt; estimate 613,469; calldata floor 517,820 — 12,932 bytes of envelopes + sig). 1,000,000 = 64.3% headroom; floor 500,000 < true cost, so no extra charge.
  GAS_ACK: z.coerce.number().int().default(450000), // was 319,000: only 19.2% headroom over the RELAYER-path cost 267,662. The binding cost is sender-dependent: keeper-sent acks skip _requireSig (receipts charge exactly the 159,500 limit-floor, so execution is <= 159,500; the EIP-7623 calldata floor for the 4,627-byte sig is 207,420 and eth_estimateGas returns that floor for the keeper path), but the relayer is NOT the keeper, so _requireSig runs (+60,242 ML-DSA verify; non-keeper estimate 267,662). The keeper bot's primary path IS /api/ack (direct send is the fallback), so the relayer-path cost binds. 450,000 = 68.1% headroom; floor 225,000 < 267,662, so no extra charge. The runner/keeper direct-send limit stays 319,000 (keeper path; 53.8% over its 207,420 floor).
  GAS_REVEAL: z.coerce.number().int().default(300000), // UNCHANGED (was 66,000: a relayed revealGuest reverted out-of-gas live 2026-11-29, round 4, tx 0x550975df..., gasUsed == limit): revealGuest 78,300, revealAnchor 67,257 (estimates; receipts floored at 150,000) — 283%/346% headroom. No sig check in either reveal, so no sender dependence. Also used by dice play (its true cost is UNMEASURED — no live tx yet).
  GAS_FINALIZE: z.coerce.number().int().default(150000), // UNCHANGED: was 49,500: two relayed finalize(7)/(8) txs reverted OUT OF GAS live 2026-11-29 (0x79255dab..., 0x3774ff37..., gasUsed == limit 49,500, 0.00724 QOR burned each). The Failed path is cheap (29,693 gas, round 10) so the driver never hit it; the Finalized path costs more — eth_estimateGas finalize(7) = 55,129 with acks already closed, and the runner's proven limit is 300,000 (round 9 finalize charged 150,000, the chain's 50%-of-limit floor). 150,000 covers the measured path plus _closeAcksLazy work with the floor charging 75,000 worst case. Same class as the GAS_REVEAL 66k incident above; the relayer's simulate() cannot catch it (simulation estimates gas, the sent tx uses this explicit limit).
  GAS_SETTLE: z.coerce.number().int().default(300000), // was 209,000: 8.7% headroom over the measured 192,265 (r7 settleAnchor receipt; estimate 197,249 — the forfeited-anchor path; the reconstructed-anchor path is cheaper, 125,401 at r12). 300,000 = 56.0% headroom; floor 150,000 < 192,265, so no extra charge on the expensive path (cheap path is charged the 150,000 floor, +24,599 gas). Also used by router fulfil (its true cost is UNMEASURED — no live tx yet).
  GAS_OPEN: z.coerce.number().int().default(500000), // was 363,000: 24.8% headroom over the measured 290,903 (r12/r7 openRound receipts). Cost is bimodal: REGISTRY.freeze(epoch) writes 4 FrozenSeat structs on the first open of an epoch (290,903) and only counts on later opens (74,491 at r2/r9/r13). 500,000 = 71.9% over the measured max and still covers a 5-active-seat first freeze (~345,000 by per-seat extrapolation, ~54k/seat). Floor 250,000: frozen-epoch opens and sponsor drips are charged the floor (drip is 1/account/day, rate-limited) — ~0.0100 QOR extra per such call at 146.25 gwei. Also used by sponsor drip + raffle admin (their true costs are UNMEASURED).
  GAS_CLOSE_ACKS: z.coerce.number().int().default(100000), // was 66,000: 69.5% headroom over the measured 38,937 (r12, 1 anchor) — adequate at the measured state, but _closeAcks loops over anchorCount, so a multi-anchor round costs more and that state is UNMEASURED (every live round so far had 1 anchor). 100,000 = 157% over the measured cost; floor 50,000 charges +11,063 gas (~0.0016 QOR) per call — cheap insurance against the same fuller-state incident class as GAS_RECONSTRUCT.
  GAS_POST_SHARE: z.coerce.number().int().default(100000), // was 82,500: 30.6% headroom over the measured 63,153 (r12 receipts = estimate; calldata floor 31,160). 100,000 = 58.3% headroom; floor 50,000 < true cost, so no extra charge.
  GAS_RECONSTRUCT: z.coerce.number().int().default(250000), // was 88,000: 9.5% headroom over the measured 80,384 (eth_estimateGas at block 10958601, parent of the r12 reconstruct; r9 replays 80,372 — stable across rounds at 4 posted shares). Same incident class as GAS_FINALIZE 49,500: the relayer had never driven a reconstruct (live ones went via the runner at 500,000), so the thin margin had not bitten yet. 250,000 = 211% headroom, identical to the runner's limit (halved 500,000 -> 250,000 the same day); floor 125,000 charges +44,616 gas (~0.0065 QOR) per relayer reconstruct. A 5-share state would cost somewhat more (unmeasured); 250,000 covers it with room.
  // CORS / limits
  ALLOWED_ORIGINS: z.string().default(''),
  // Always-on round driver (autodrive.mjs). Off unless AUTO_DRIVE=1; DRIVE_PAUSED=1 is the kill switch.
  AUTO_DRIVE: z.string().default('0'),
  DRIVE_PAUSED: z.string().default('0'),
  DRIVE_IDLE_MIN: z.coerce.number().default(60),
  OPEN_COOLDOWN_MIN: z.coerce.number().default(30),
  DRIVE_MAX_PER_DAY: z.coerce.number().int().default(30),
  DRIVE_TICK_S: z.coerce.number().default(15),
  UPSTASH_REDIS_REST_URL: z.string().optional(),
  UPSTASH_REDIS_REST_TOKEN: z.string().optional(),
});

export const config = schema.parse(process.env);
export const relayEnabled = () => config.RELAY_ENABLED === 'true';
export const sponsorEnabled = () => config.SPONSOR_ENABLED === 'true';
export const allowedOrigins = () =>
  config.ALLOWED_ORIGINS.split(',').map((s) => s.trim()).filter(Boolean);
export const hasRelayerKey = () => Boolean(config.RELAYER_SECP_KEY);
