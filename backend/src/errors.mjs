// Error mapping (Spec 6.2 pipeline status codes).
// 200 ok, 400 validation, 422 simulation reverted (nothing sent),
// 425 too early (reveal before window), 429 rate limited,
// 502 mined-but-reverted / RPC failure, 503 window closed/exhausted,
// relayer low, or contract unset.
// Bodies are NEVER logged (reveal bodies contain secrets).
export function decodeRevert(err) {
  const msg = String(err?.message ?? err);
  // viem surfaces custom errors as e.g. "BadSignature()" or with selector.
  const m = msg.match(/([A-Z][A-Za-z0-9_]*)\s*\(/);
  const name = m ? m[1] : 'UnknownError';
  const sel = msg.match(/0x[0-9a-f]{8}/i)?.[0];
  return { name, selector: sel ?? null, message: msg.slice(0, 300) };
}

export function isWindowError(err) {
  return /missing or invalid parameters/i.test(String(err?.message ?? err));
}

export function httpError(status, code, message) {
  const e = new Error(message);
  e.status = status;
  e.code = code;
  return e;
}

export function errorBody(err) {
  const status = err?.status ?? 502;
  return {
    status,
    body: {
      ok: false,
      network: 'diana-testnet',
      error: {
        code: err?.code ?? 'UpstreamError',
        name: err?.name && err.name !== 'Error' ? err.name : undefined,
        message: status === 500 ? 'internal error' : String(err?.message ?? 'upstream error').slice(0, 300),
      },
    },
  };
}
