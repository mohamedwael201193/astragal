// FFI entry for the Foundry real-crypto tests (FOUNDRY_PROFILE=realcrypto).
//   node script/ffi/mldsa.mjs verify <pkHex> <msgHex> <sigHex>
//     -> prints "1" (valid) or "0" (invalid), exit 0.
//   node script/ffi/mldsa.mjs sign <seedHex> <msgHex>
//     -> prints {"pk":"0x...","sig":"0x..."}; deterministic signing
//        ({ extraEntropy: false }) so the same inputs give the same sig.
import { ml_dsa87 } from '@noble/post-quantum/ml-dsa.js';

const unhex = (h) => new Uint8Array(Buffer.from(h.replace(/^0x/, ''), 'hex'));
const hex = (b) => '0x' + Buffer.from(b).toString('hex');

const [cmd, ...args] = process.argv.slice(2);
if (cmd === 'verify') {
  const [pkHex, msgHex, sigHex] = args;
  const ok = ml_dsa87.verify(unhex(sigHex), unhex(msgHex), unhex(pkHex));
  process.stdout.write(ok ? '1' : '0');
} else if (cmd === 'sign') {
  const [seedHex, msgHex] = args;
  const seed = unhex(seedHex);
  if (seed.length !== 32) throw new Error('seed must be 32 bytes');
  const kp = ml_dsa87.keygen(seed);
  const sig = ml_dsa87.sign(unhex(msgHex), kp.secretKey, { extraEntropy: false });
  process.stdout.write(JSON.stringify({ pk: hex(kp.publicKey), sig: hex(sig) }));
} else {
  console.error('usage: mldsa.mjs verify <pkHex> <msgHex> <sigHex> | sign <seedHex> <msgHex>');
  process.exit(2);
}
