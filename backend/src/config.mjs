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
  // Gas limits: Spec 3.9 table + 10% (explicit tight limits; gasUsed is floored at 50% of limit)
  GAS_COMMIT_GUEST: z.coerce.number().int().default(297000),
  GAS_COMMIT_ANCHOR: z.coerce.number().int().default(682000),
  GAS_ACK: z.coerce.number().int().default(319000),
  GAS_REVEAL: z.coerce.number().int().default(300000), // was 66,000: a relayed revealGuest with a 66,000 limit reverted out-of-gas live 2026-11-29 (round 4, tx 0x550975df..., gasUsed == limit). True cost is unmeasured (eth_estimateGas window had passed); 300,000 is the safe bound — same order as GAS_COMMIT_GUEST (commit measured 271,668 gas live). Also used by revealAnchor (heavier; its true cost is still unmeasured) and dice play (shares the constant; split GAS_DICE if dice overpays).
  GAS_FINALIZE: z.coerce.number().int().default(150000), // was 49,500: two relayed finalize(7)/(8) txs reverted OUT OF GAS live 2026-11-29 (0x79255dab..., 0x3774ff37..., gasUsed == limit 49,500, 0.00724 QOR burned each). The Failed path is cheap (29,693 gas, round 10) so the driver never hit it; the Finalized path costs more — eth_estimateGas finalize(7) = 55,129 with acks already closed, and the runner's proven limit is 300,000 (round 9 finalize charged 150,000, the chain's 50%-of-limit floor). 150,000 covers the measured path plus _closeAcksLazy work with the floor charging 75,000 worst case. Same class as the GAS_REVEAL 66k incident above; the relayer's simulate() cannot catch it (simulation estimates gas, the sent tx uses this explicit limit).
  GAS_SETTLE: z.coerce.number().int().default(209000),
  GAS_OPEN: z.coerce.number().int().default(363000),
  GAS_CLOSE_ACKS: z.coerce.number().int().default(66000),
  GAS_POST_SHARE: z.coerce.number().int().default(82500),
  GAS_RECONSTRUCT: z.coerce.number().int().default(88000),
  // CORS / limits
  ALLOWED_ORIGINS: z.string().default(''),
  UPSTASH_REDIS_REST_URL: z.string().optional(),
  UPSTASH_REDIS_REST_TOKEN: z.string().optional(),
});

export const config = schema.parse(process.env);
export const relayEnabled = () => config.RELAY_ENABLED === 'true';
export const sponsorEnabled = () => config.SPONSOR_ENABLED === 'true';
export const allowedOrigins = () =>
  config.ALLOWED_ORIGINS.split(',').map((s) => s.trim()).filter(Boolean);
export const hasRelayerKey = () => Boolean(config.RELAYER_SECP_KEY);
