// Request validation (Spec 6.2). Hex-length rules are the security boundary:
// signatures exactly 4,627 bytes, ML-DSA keys 2,592 bytes,
// shareCommits.length == N, envelope sizes <= MAX_ENVELOPE_BYTES (4096).
import { z } from 'zod';

export const hex = (bytes) =>
  z.string().regex(new RegExp(`^0x[0-9a-fA-F]{${bytes * 2}}$`), `must be 0x hex of ${bytes} bytes`);
export const address = z.string().regex(/^0x[0-9a-fA-F]{40}$/);
export const bytes32 = hex(32);
export const sig4627 = hex(4627);
export const envelope = z.string().regex(/^0x([0-9a-fA-F]{2})*$/).refine(
  (h) => (h.length - 2) / 2 <= 4096, 'envelope > 4096 bytes');

const base = { round: z.coerce.number().int().positive(), deadline: z.coerce.number().int().positive() };

export const commitGuestBody = z.object({
  ...base, guest: address, secretCommit: bytes32, sig: sig4627,
});
export const commitAnchorBody = z.object({
  ...base,
  anchor: address, secretCommit: bytes32,
  shareCommits: z.array(bytes32).length(5),
  envelopesRoot: bytes32, refundTo: address, sig: sig4627,
  envelopes: z.array(envelope).length(5),
});
export const revealGuestBody = z.object({
  round: z.coerce.number().int().positive(), guest: address, secret: bytes32,
});
export const revealAnchorBody = z.object({
  round: z.coerce.number().int().positive(), anchor: address, secret: bytes32,
  seed: bytes32, shareCommits: z.array(bytes32).length(5),
});
export const ackBody = z.object({
  ...base, seat: z.number().int().min(1).max(5), mask: z.number().int().min(0).max(255),
  keeper: address.optional(), sig: sig4627,
});
export const shareBody = z.object({
  round: z.coerce.number().int().positive(), anchor: address,
  seat: z.number().int().min(1).max(5), y: bytes32,
  shareCommits: z.array(bytes32).length(5),
});
export const reconstructBody = z.object({
  round: z.coerce.number().int().positive(), anchor: address,
  seats: z.array(z.number().int().min(1).max(5)).length(3),
  sClaim: bytes32, shareCommits: z.array(bytes32).length(5),
});
export const sponsorBody = z.object({ account: address, sig: hex(65) });
export const raffleEnterBody = z.object({
  ...base, raffleId: z.coerce.number().int().positive(), entrant: address, sig: sig4627,
});
export const dicePlayBody = z.object({
  ...base, round: z.coerce.number().int().positive(), player: address, sig: sig4627,
});
export const fulfilBody = z.object({ id: z.coerce.number().int().positive() });
export const idBody = (field) => z.object({ [field]: z.coerce.number().int().positive() });

export function parseBody(schema, body) {
  const r = schema.safeParse(body);
  if (!r.success) {
    const err = new Error('validation failed');
    err.status = 400;
    err.details = r.error.flatten();
    throw err;
  }
  return r.data;
}
