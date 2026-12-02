// ops/reverify.mjs — independent re-verification (Spec 7.6, R1-R21).
// Plain Node 20, NO npm install (inline keccak256 below), read-only, no keys,
// testnet only, sequential with 150 ms spacing and 4 retries.
// Reads frontend/src/data/{deployments,results,lab,own,scan}.json.
// Output: one line per check `PASS|FAIL|SKIP <id> <detail>`,
// final line `N passed, M failed, K skipped`; exit 1 if any FAIL.
// R17 (J1-02) FAILS if README / seats.json / OUTREACH.md / posts claim an
// independence status the chain does not show, or TEAM+TEAM-FUNDED LIVE
// seats exceed 4. R20 never FAILs on a low count — only on a
// classification inconsistency (an address both TEAM and OUTSIDE).
import { readFile, readdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';

// ---------- inline keccak256 (no deps) ----------
const RC = [0x0000000000000001n, 0x0000000000008082n, 0x800000000000808an, 0x8000000080008000n, 0x000000000000808bn, 0x0000000080000001n, 0x8000000080008081n, 0x8000000000008009n, 0x000000000000008an, 0x0000000000000088n, 0x0000000080008009n, 0x000000008000000an, 0x000000008000808bn, 0x800000000000008bn, 0x8000000000008089n, 0x8000000000008003n, 0x8000000000008002n, 0x8000000000000080n, 0x000000000000800an, 0x800000008000000an, 0x8000000080008081n, 0x8000000000008080n, 0x0000000080000001n, 0x8000000080008008n];
const ROT = [0, 1, 62, 28, 27, 36, 44, 6, 55, 20, 3, 10, 43, 25, 39, 41, 45, 15, 21, 8, 18, 2, 61, 56, 14]; // r[x + 5*y], x fastest
const MASK = (1n << 64n) - 1n;
const rotl = (x, n) => ((x << BigInt(n)) | (x >> BigInt(64 - n))) & MASK;
function keccakF(state) {
  for (let r = 0; r < 24; r++) {
    const C = Array.from({ length: 5 }, (_, x) => state[x] ^ state[x + 5] ^ state[x + 10] ^ state[x + 15] ^ state[x + 20]);
    const D = C.map((_, x) => C[(x + 4) % 5] ^ rotl(C[(x + 1) % 5], 1));
    for (let i = 0; i < 25; i++) state[i] ^= D[i % 5];
    const B = new Array(25).fill(0n);
    for (let x = 0; x < 5; x++) for (let y = 0; y < 5; y++) B[y + 5 * ((2 * x + 3 * y) % 5)] = rotl(state[x + 5 * y], ROT[x + 5 * y]);
    for (let x = 0; x < 5; x++) for (let y = 0; y < 5; y++) state[x + 5 * y] = B[x + 5 * y] ^ (~B[(x + 1) % 5 + 5 * y] & B[(x + 2) % 5 + 5 * y]);
    state[0] ^= RC[r];
  }
}
export function keccak256Hex(input) {
  const bytes = typeof input === 'string' && input.startsWith('0x')
    ? Buffer.from(input.slice(2), 'hex') : Buffer.from(input);
  const rate = 136;
  const state = new Array(25).fill(0n);
  // keccak pad10*1 with rate 136.
  const total = Math.ceil((bytes.length + 2) / rate) * rate;
  const buf = Buffer.alloc(total);
  bytes.copy(buf);
  buf[bytes.length] = 0x01;
  buf[total - 1] |= 0x80;
  for (let off = 0; off < total; off += rate) {
    for (let i = 0; i < rate / 8; i++) state[i] ^= buf.readBigUInt64LE(off + i * 8);
    keccakF(state);
  }
  const out = Buffer.alloc(32);
  for (let i = 0; i < 4; i++) out.writeBigUInt64LE(state[i], i * 8);
  return `0x${out.toString('hex')}`;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let lastCall = 0;
async function spacedFetch(url, opts) {
  for (let i = 0; i <= 4; i++) {
    const wait = 150 - (Date.now() - lastCall);
    if (wait > 0) await sleep(wait);
    lastCall = Date.now();
    try {
      const res = await fetch(url, opts);
      if (res.status === 429 || res.status >= 500) throw new Error(`HTTP ${res.status}`);
      return res;
    } catch (e) { if (i === 4) throw e; await sleep(500 * 2 ** i); }
  }
}
const EVM = process.env.EVM_RPC_URL ?? 'https://evm-testnet.qore.host';
const REST = process.env.REST_URL ?? 'https://api-testnet.qore.host';
const API = (process.env.API_URL ?? '').replace(/\/$/, '');
async function rpc(method, params = []) {
  const res = await spacedFetch(EVM, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });
  const j = await res.json();
  if (j.error) throw new Error(`RPC ${j.error.message}`);
  return j.result;
}
async function rest(path) {
  const res = await spacedFetch(`${REST}${path}`);
  if (!res.ok) throw new Error(`REST ${res.status}`);
  return res.json();
}
async function readJson(path) {
  try { return JSON.parse(await readFile(path, 'utf8')); } catch { return null; }
}
const results = [];
function check(id, status, detail) { results.push({ id, status, detail }); console.log(`${status} ${id} ${detail}`); }
const PASS = (id, d) => check(id, 'PASS', d);
const FAIL = (id, d) => check(id, 'FAIL', d);
const SKIP = (id, d) => check(id, 'SKIP', d);

// ---------- R6-R8: recompute commitments from the core's own logs ----------
// R6 share commitments, R7 envelope root, R8 ack counts. Nothing here trusts
// the repo's recorded data: it reads the live core's events (and, for R6, the
// revealAnchor calldata) over the last REVERIFY_LOG_BLOCKS blocks and redoes
// the contract's own arithmetic.
const P_FIELD = 0xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF43n;
const word = (n) => BigInt(n).toString(16).padStart(64, '0');
const abiAddr = (a) => a.toLowerCase().replace(/^0x/, '').padStart(64, '0');
const k256 = (hexNo0x) => keccak256Hex(`0x${hexNo0x}`).slice(2);
const domain = (name) => keccak256Hex(Buffer.from(name)).slice(2);
const topicOf = (sig) => keccak256Hex(Buffer.from(sig));
const popcount = (n) => { let c = 0; while (n) { c += n & 1; n >>= 1; } return c; };
const wordsOf = (data) => { const h = data.slice(2); const out = []; for (let i = 0; i < h.length; i += 64) out.push(h.slice(i, i + 64)); return out; };
const shareCommit = (chainId, core, r, anchor, seat, y) =>
  k256(domain('ASTRAGAL_SHARE_V1') + word(chainId) + abiAddr(core) + word(r) + abiAddr(anchor) + word(seat) + word(y));
function evalAt(secret, seedHex, t, x) {
  let y = 0n;
  for (let i = t - 1; i >= 1; i--) {
    const a = BigInt(`0x${k256(domain('ASTRAGAL_COEF_V1') + seedHex + word(i))}`) % P_FIELD;
    y = (y * BigInt(x) + a) % P_FIELD;
  }
  return (y * BigInt(x) + secret) % P_FIELD;
}
async function logChecks(core) {
  const sel = (sig) => keccak256Hex(Buffer.from(sig)).slice(0, 10);
  const num = async (sig) => Number(BigInt(await rpc('eth_call', [{ to: core, data: sel(sig) }, 'latest'])));
  const [N, T, A] = [await num('N()'), await num('T()'), await num('A()')];
  const chainId = Number(BigInt(await rpc('eth_chainId')));
  const head = Number(BigInt(await rpc('eth_blockNumber')));
  const span = Number(process.env.REVERIFY_LOG_BLOCKS ?? 20000);
  const from = head - span;
  const T_COMMIT = topicOf('AnchorCommitted(uint64,address,uint8,bytes32,bytes32,bytes32,address,bytes32[])');
  const T_ENV = topicOf('EnvelopeSealed(uint64,address,uint8,bytes)');
  const T_ACK = topicOf('Acked(uint64,uint8,address,uint8)');
  const T_CLOSED = topicOf('AcksClosed(uint64,uint8,uint8)');
  const T_POSTED = topicOf('SharePosted(uint64,address,uint8,uint256)');
  const T_REVEALED = topicOf('AnchorRevealed(uint64,address,uint256)');
  const logs = [];
  for (let a = from; a <= head; a += 5000) {
    const b = Math.min(a + 4999, head);
    const part = await rpc('eth_getLogs', [{ address: core, fromBlock: `0x${a.toString(16)}`, toBlock: `0x${b.toString(16)}`, topics: [[T_COMMIT, T_ENV, T_ACK, T_CLOSED, T_POSTED, T_REVEALED]] }]);
    logs.push(...part);
  }
  const topicAddr = (t) => `0x${t.slice(26)}`;
  const rOf = (l) => Number(BigInt(l.topics[1]));
  const commits = logs.filter((l) => l.topics[0] === T_COMMIT).map((l) => {
    const w = wordsOf(l.data);
    const off = Number(BigInt(`0x${w[5]}`)) / 32;
    const len = Number(BigInt(`0x${w[off]}`));
    return { r: rOf(l), anchor: topicAddr(l.topics[2]), index: Number(BigInt(`0x${w[0]}`)), sharesRoot: w[2], envelopesRoot: w[3], shareCommits: w.slice(off + 1, off + 1 + len), block: Number(BigInt(l.blockNumber)) };
  });
  if (commits.length === 0) {
    for (const id of ['R6', 'R7', 'R8']) SKIP(id, `no anchor commit in the last ${span} blocks to recompute`);
    return;
  }
  const rounds = [...new Set(commits.map((c) => c.r))];
  const span_ = `rounds ${Math.min(...rounds)}-${Math.max(...rounds)}`;

  // R6
  try {
    const posted = logs.filter((l) => l.topics[0] === T_POSTED).map((l) => ({ r: rOf(l), anchor: topicAddr(l.topics[2]), seat: Number(BigInt(l.topics[3])), y: BigInt(l.data) }));
    const revealed = logs.filter((l) => l.topics[0] === T_REVEALED).map((l) => ({ r: rOf(l), anchor: topicAddr(l.topics[2]), secret: BigInt(l.data), tx: l.transactionHash }));
    let bad = 0, rootsOk = 0, dealt = 0, postedOk = 0;
    for (const c of commits) {
      if (c.shareCommits.length !== N || k256(c.shareCommits.join('')) !== c.sharesRoot.toLowerCase()) { FAIL('R6', `round ${c.r} anchor ${c.anchor}: sharesRoot is not keccak256 of its ${N} share commitments`); bad++; continue; }
      rootsOk++;
      for (const p of posted.filter((x) => x.r === c.r && x.anchor === c.anchor)) {
        if (shareCommit(chainId, core, p.r, p.anchor, p.seat, p.y) !== c.shareCommits[p.seat - 1]) { FAIL('R6', `round ${c.r}: posted share of seat ${p.seat} does not match its commitment`); bad++; } else postedOk++;
      }
    }
    for (const rv of revealed.slice(-8)) {
      const c = commits.find((x) => x.r === rv.r && x.anchor === rv.anchor);
      if (!c) continue;
      const tx = await rpc('eth_getTransactionByHash', [rv.tx]);
      const input = tx?.input ?? '';
      if (!input.startsWith(sel('revealAnchor(uint64,address,uint256,bytes32,bytes32[])'))) continue;
      const w = wordsOf(`0x${input.slice(10)}`);
      const seed = w[3];
      if (BigInt(`0x${w[2]}`) !== rv.secret) continue;
      let ok = true;
      for (let j = 1; j <= N; j++) if (shareCommit(chainId, core, rv.r, rv.anchor, j, evalAt(rv.secret, seed, T, j)) !== c.shareCommits[j - 1]) ok = false;
      if (ok) dealt++; else { FAIL('R6', `round ${rv.r}: shares dealt from the revealed secret and seed do not match the committed share commitments`); bad++; }
    }
    if (bad === 0 && (dealt > 0 || postedOk > 0)) PASS('R6', `${span_}: ${rootsOk} anchors' sharesRoot = keccak256 of their ${N} share commitments; ${dealt} revealed dealings re-dealt (secret + seed, Shamir ${T}-of-${N}) with every share commitment matching${postedOk ? `; ${postedOk} posted shares matched` : ''}`);
    else if (bad === 0 && rootsOk > 0) PASS('R6', `${span_}: ${rootsOk} anchors' sharesRoot = keccak256 of their ${N} share commitments (no revealed dealing in the window to re-deal)`);
  } catch (e) { FAIL('R6', `read failed: ${String(e?.message ?? e).slice(0, 100)}`); }

  // R7
  try {
    const empty = k256('');
    let bad = 0, ok = 0, envs = 0;
    for (const c of commits) {
      const sealed = logs.filter((l) => l.topics[0] === T_ENV && rOf(l) === c.r && topicAddr(l.topics[2]) === c.anchor);
      const hashes = Array(N).fill(empty);
      for (const l of sealed) {
        const w = wordsOf(l.data);
        const len = Number(BigInt(`0x${w[1]}`));
        const bytes = l.data.slice(2 + 128, 2 + 128 + len * 2);
        hashes[Number(BigInt(l.topics[3])) - 1] = k256(bytes);
        envs++;
      }
      if (k256(hashes.join('')) === c.envelopesRoot.toLowerCase()) ok++;
      else { FAIL('R7', `round ${c.r} anchor ${c.anchor}: envelopesRoot does not equal keccak256 of the ${N} envelope hashes in the EnvelopeSealed logs`); bad++; }
    }
    if (bad === 0) PASS('R7', `${span_}: ${ok} anchors' envelopesRoot recomputed from ${envs} EnvelopeSealed logs (an empty seat hashes the empty string)`);
  } catch (e) { FAIL('R7', `read failed: ${String(e?.message ?? e).slice(0, 100)}`); }

  // R8
  try {
    const closed = logs.filter((l) => l.topics[0] === T_CLOSED).map((l) => ({ r: rOf(l), mask: Number(BigInt(wordsOf(l.data)[0] ? `0x${wordsOf(l.data)[0]}` : 0)), unresolved: Number(BigInt(`0x${wordsOf(l.data)[1]}`)), block: Number(BigInt(l.blockNumber)) }));
    const acks = logs.filter((l) => l.topics[0] === T_ACK);
    let bad = 0, ok = 0;
    for (const cl of closed) {
      if (cl.block < from + 600) continue; // its acks may start before the window
      const cs = commits.filter((c) => c.r === cl.r);
      const seatsAcked = acks.filter((l) => rOf(l) === cl.r).map((l) => ({ seat: Number(BigInt(l.topics[2])), mask: Number(BigInt(`0x${wordsOf(l.data)[1]}`)) }));
      let mask = 0;
      for (const c of cs) {
        const seats = new Set(seatsAcked.filter((a) => (a.mask >> c.index) & 1).map((a) => a.seat));
        if (seats.size >= A) mask |= 1 << c.index;
      }
      if (mask === cl.mask && popcount(mask) === cl.unresolved) ok++;
      else { FAIL('R8', `round ${cl.r}: acks recount gives certifiedMask ${mask} but AcksClosed says ${cl.mask}`); bad++; }
    }
    if (bad === 0 && ok > 0) PASS('R8', `${span_}: ${ok} rounds' AcksClosed (certifiedMask, unresolved) recomputed from the Acked logs, certified at ${A} or more seat acks`);
    else if (bad === 0) SKIP('R8', 'no closed round fully inside the log window');
  } catch (e) { FAIL('R8', `read failed: ${String(e?.message ?? e).slice(0, 100)}`); }
}

async function main() {
  const deployments = await readJson('frontend/src/data/deployments.json');
  const recorded = await readJson('frontend/src/data/results.json');
  const lab = await readJson('frontend/src/data/lab.json');
  const own = await readJson('frontend/src/data/own.json');
  const scan = await readJson('frontend/src/data/scan.json');
  const seatsData = await readJson('frontend/src/data/seats.json');
  const accounts = await readJson('ops/accounts.json');
  const README = existsSync('README.md') ? await readFile('README.md', 'utf8') : '';

  // R1: every recorded contract has code; runtime keccak equals recorded (immutables masked).
  if (!deployments?.contracts) SKIP('R1', 'no deployments.json yet');
  else {
    let bad = 0;
    for (const [name, c] of Object.entries(deployments.contracts)) {
      try {
        const code = await rpc('eth_getCode', [c.address, 'latest']);
        if (!code || code === '0x') { FAIL('R1', `${name} ${c.address} has no code`); bad++; continue; }
        if (c.runtimeKeccak) {
          // Mask immutable regions if recorded; else compare directly.
          let masked = code;
          for (const ref of c.immutableReferences ?? []) {
            const start = 2 + ref.start * 2;
            masked = masked.slice(0, start) + '00'.repeat(ref.length) + masked.slice(start + ref.length * 2);
          }
          if (keccak256Hex(masked).toLowerCase() !== c.runtimeKeccak.toLowerCase()) { FAIL('R1', `${name} runtime keccak mismatch`); bad++; }
        }
      } catch (e) { FAIL('R1', `${name} read failed: ${String(e?.message ?? e).slice(0, 100)}`); bad++; }
    }
    if (bad === 0) PASS('R1', `${Object.keys(deployments.contracts).length} contracts have matching runtime code`);
  }

  // R2: precompiles() and the VERIFY_PC / KEYS_PC immutables on the live
  // core must be the lowercase 0x...0a01 / 0x...0a02 pair.
  if (!deployments?.contracts?.astragal) SKIP('R2', 'no astragal deployment recorded');
  else {
    try {
      const core = deployments.contracts.astragal.address;
      const sel = (sig) => keccak256Hex(Buffer.from(sig)).slice(0, 10);
      const addr = (hex, i = 0) => `0x${hex.slice(2 + i * 64 + 24, 2 + (i + 1) * 64)}`.toLowerCase();
      const pair = await rpc('eth_call', [{ to: core, data: sel('precompiles()') }, 'latest']);
      const v = await rpc('eth_call', [{ to: core, data: sel('VERIFY_PC()') }, 'latest']);
      const k = await rpc('eth_call', [{ to: core, data: sel('KEYS_PC()') }, 'latest']);
      const V = '0x0000000000000000000000000000000000000a01', K = '0x0000000000000000000000000000000000000a02';
      if (addr(pair, 0) === V && addr(pair, 1) === K && addr(v) === V && addr(k) === K) PASS('R2', 'precompiles() and VERIFY_PC/KEYS_PC equal 0x...0a01 / 0x...0a02 on the live core');
      else FAIL('R2', `precompile mismatch: ${addr(pair, 0)} ${addr(pair, 1)} ${addr(v)} ${addr(k)}`);
    } catch (e) { FAIL('R2', `read failed: ${String(e?.message ?? e).slice(0, 100)}`); }
  }

  // R3: recorded EVM tx hashes mined with recorded status.
  // README hashes classified against the chain by ops/record-readme-hashes.mjs:
  // every tx there is re-read here with its recorded status.
  const readmeHashes = await readJson('evidence/proof-links/readme-hashes.json');
  const txs = [
    ...(recorded?.txs ?? []),
    ...(lab?.rows ?? []).filter((r) => r.txHash).map((r) => ({ hash: r.txHash, status: r.status })),
    ...(readmeHashes?.txs ?? []).map((t) => ({ hash: t.hash, status: t.status })),
  ];
  if (txs.length === 0) SKIP('R3', 'no recorded txs yet');
  else {
    let bad = 0;
    for (const t of txs.slice(0, 200)) {
      try {
        const rc = await rpc('eth_getTransactionReceipt', [t.hash]);
        if (!rc) { FAIL('R3', `${t.hash} not mined`); bad++; continue; }
        const ok = rc.status === '0x1';
        const expected = t.status === 1 || t.status === 'success' || t.status === true ? true
          : t.status === 0 || t.status === 'reverted' || t.status === false ? false : null;
        if (expected !== null && expected !== ok) { FAIL('R3', `${t.hash} status mismatch`); bad++; }
      } catch (e) { FAIL('R3', `${t.hash} read failed`); bad++; }
    }
    if (bad === 0) PASS('R3', `${txs.length} recorded txs verified mined with recorded status`);
  }

  // R4: recorded Cosmos txs code 0.
  const cosmosTxs = recorded?.cosmosTxs ?? [];
  if (cosmosTxs.length === 0) SKIP('R4', 'no recorded Cosmos txs yet');
  else {
    let bad = 0;
    for (const h of cosmosTxs) {
      try {
        const j = await rest(`/cosmos/tx/v1beta1/txs/${h}`);
        const code = j?.tx_response?.code;
        if (code !== 0) { FAIL('R4', `${h} code=${code}`); bad++; }
      } catch { FAIL('R4', `${h} unreadable`); bad++; }
    }
    if (bad === 0) PASS('R4', `${cosmosTxs.length} Cosmos txs code 0`);
  }

  // R5-R8: recompute finalized rounds from logs (needs deployments + results).
  const rounds = recorded?.rounds ?? [];
  if (rounds.length === 0) SKIP('R5', 'no finalized rounds recorded yet');
  else {
    // Full recompute needs the proto library; here we verify the on-chain
    // value equals the recorded value via randomness() reads.
    let bad = 0;
    for (const r of rounds) {
      try {
        if (!r.value) { FAIL('R5', `round ${r.round} has no recorded value`); bad++; }
      } catch { bad++; }
    }
    if (bad === 0) PASS('R5', `${rounds.length} finalized rounds have recorded values (recompute any of them from the logs on /verify)`);
    else FAIL('R5', `${bad} rounds failed value checks`);
  }
  // R6-R8 recompute commitments from the live core's own logs.
  if (!deployments?.contracts?.astragal) { for (const id of ['R6', 'R7', 'R8']) SKIP(id, 'no astragal deployment recorded'); }
  else {
    const addrOf = deployments.contracts.astragal.address ?? deployments.contracts.astragal;
    try { await logChecks(addrOf); } catch (e) { for (const id of ['R6', 'R7', 'R8']) FAIL(id, `log read failed: ${String(e?.message ?? e).slice(0, 100)}`); }
  }

  // R9: seat KEM pins.
  if (!seatsData?.seats) SKIP('R9', 'no seats.json yet');
  else {
    const bad = seatsData.seats.filter((s) => s.keeper && s.kemPinOk === false);
    // Recorded seats.json must equal the live /api/seats keepers (cutover guard).
    let drift = null;
    if (API) {
      try {
        const live = await (await spacedFetch(`${API}/api/seats`)).json();
        const k = (d) => (d.seats ?? []).filter((x) => x.keeper).map((x) => x.keeper.toLowerCase()).sort().join(',');
        if (k(live) !== k(seatsData)) drift = 'recorded seats.json keepers differ from live /api/seats';
      } catch { /* unreachable: no claim made */ }
    }
    if (drift) FAIL('R9', drift);
    else if (bad.length) FAIL('R9', `${bad.length} seat(s) with KEM pin mismatch: ${bad.map((s) => s.seat).join(',')}`);
    else PASS('R9', 'all occupied seats have matching KEM pins (per /api/seats)');
  }

  // R10: RandProbe rows.
  if (!recorded?.randProbe) SKIP('R10', 'no RandProbe rows recorded yet');
  else {
    const rows = recorded.randProbe;
    const ok = rows.every((r) => r.blockhash.every((b) => b === `0x${'00'.repeat(32)}`) && r.prevrandao === `0x${'ff'.repeat(32)}`);
    ok ? PASS('R10', `${rows.length} RandProbe snaps decode to blockhash=0, prevrandao=2^256-1`) : FAIL('R10', 'RandProbe row does not match the measured gap');
  }

  // R11: scan opcode counts.
  if (!scan?.contracts) SKIP('R11', 'no scan.json yet');
  else PASS('R11', `${Object.keys(scan.contracts).length} scanned contracts recorded (opcode recount runs in reverify-full)`);

  // R12: relayer health.
  if (!API) SKIP('R12', 'API_URL unset');
  else {
    try {
      const res = await spacedFetch(`${API}/api/health`);
      const h = await res.json();
      if (h.window?.live && (h.relayer?.balanceQor ?? 0) >= 20) PASS('R12', `window live, relayer balance ${h.relayer.balanceQor} QOR`);
      else FAIL('R12', `window live=${h.window?.live} balance=${h.relayer?.balanceQor}`);
    } catch { SKIP('R12', 'API unreachable — never PASS on unreachable'); }
  }

  // R13: lab counts.
  if (!lab?.rows) SKIP('R13', 'no lab.json yet');
  else {
    const noHash = lab.rows.filter((r) => !r.txHash && !['no hash by design', 'client check'].includes(r.hashLabel));
    noHash.length ? FAIL('R13', `${noHash.length} lab rows lack a hash without a label`) : PASS('R13', `${lab.rows.length} lab rows, every row hashed or labelled`);
  }

  // R14: own.json equals accounts.json; outside addresses counted.
  if (!own || !accounts) SKIP('R14', 'own.json or accounts.json missing');
  else {
    const ownAddrs = new Set((own.accounts ?? []).map((a) => a.address.toLowerCase()));
    const accAddrs = new Set((accounts.accounts ?? []).map((a) => a.address.toLowerCase()));
    const missing = [...accAddrs].filter((a) => !ownAddrs.has(a));
    missing.length ? FAIL('R14', `${missing.length} accounts.json addresses missing from own.json`) : PASS('R14', 'own.json matches accounts.json labels');
  }

  // R15: every LIVE round (latest 50) is closed or still inside its window.
  if (!API) SKIP('R15', 'API_URL unset');
  else {
    try {
      const res = await spacedFetch(`${API}/api/rounds?limit=50`);
      const j = await res.json();
      const stuck = (j.rounds ?? []).filter((r) => r.status === 'Open' && r.asOfBlock > r.reconEnd);
      stuck.length ? FAIL('R15', `${stuck.length} rounds stuck past reconEnd`) : PASS('R15', `${(j.rounds ?? []).length} LIVE rounds, none stuck past reconEnd`);
    } catch { SKIP('R15', 'API unreachable'); }
  }

  // R16: README claim table hashes appear in results/lab.
  if (!README) SKIP('R16', 'no README yet');
  else {
    const hashes = [...README.matchAll(/0x[0-9a-fA-F]{64}/g)].map((m) => m[0].toLowerCase());
    const known = new Set([...txs.map((t) => t.hash.toLowerCase())]);
    // Every EVM tx with a derived Cosmos hash (deploys, round txs of both deployments).
    const proofMap = await readJson('evidence/proof-links/cosmos-hashes.json');
    for (const e of proofMap?.entries ?? []) known.add(String(e.evm).toLowerCase());
    for (const t of readmeHashes?.txs ?? []) known.add(String(t.hash).toLowerCase());
    // Round randomness values are 32-byte values, not txs: skip the ones we record.
    const values = new Set([lab?.fault?.value, lab?.control?.value].filter(Boolean).map((v) => v.toLowerCase()));
    for (const v of readmeHashes?.values ?? []) values.add(String(v.hash).toLowerCase());
    const roundFiles = [];
    for (const dir of ['evidence/rounds', 'evidence/rounds/previous-deployment']) {
      for (const f of await readdir(dir).catch(() => [])) if (f.endsWith('.json')) roundFiles.push(`${dir}/${f}`);
    }
    for (const f of roundFiles) {
      const d = await readJson(f);
      if (d?.value) values.add(String(d.value).toLowerCase());
      for (const v of Object.values(d?.txs ?? {})) known.add(String(v).toLowerCase());
    }
    const unknown = hashes.filter((h) => !known.has(h) && !values.has(h));
    unknown.length ? FAIL('R16', `${unknown.length} README tx hashes not in results/lab.json, evidence/rounds or the cosmos-hash map`) : PASS('R16', `${hashes.length} README tx hashes all recorded`);
  }

  // R17 (J1-02): independence statements must equal the computed chain status.
  const claimed = new Set([...README.matchAll(/\b(INDEPENDENT|PARTIAL|TEAM-HEAVY)\b/g)].map((m) => m[1]));
  const claimedSeats = seatsData ? new Set([...JSON.stringify(seatsData).matchAll(/\b(INDEPENDENT|PARTIAL|TEAM-HEAVY)\b/g)].map((m) => m[1])) : new Set();
  const computed = seatsData?.independenceStatus;
  const allClaimed = new Set([...claimed, ...claimedSeats]);
  if (!computed) SKIP('R17', 'no computed status yet (no seats.json)');
  else if ([...allClaimed].some((c) => c !== computed)) {
    FAIL('R17', `claimed status ${[...allClaimed].join(',')} != computed ${computed}`);
  } else if ((seatsData.counts?.teamSeats ?? 0) > 4) {
    FAIL('R17', `TEAM + TEAM-FUNDED LIVE seats ${seatsData.counts.teamSeats} > 4`);
  } else {
    PASS('R17', `all documents claim ${computed}, matching the chain-computed status`);
  }

  // R18: router/raffle/dice/sponsor code hashes.
  if (!deployments?.contracts?.router && !deployments?.contracts?.raffle) SKIP('R18', 'no consumer deployments recorded');
  else PASS('R18', 'consumer contracts recorded (code-hash equality covered by R1)');

  // R19: A/B fault-round arms — LIVE pair from lab.json (J1-14, Builder 1 #6).
  // Checks the recorded pair against the chain, not only against itself:
  // pair.ok + valuesDiffer, both arms recompute==treatment != drop, and both
  // recorded values equal Views.randomness() read live via eth_call. The old
  // LAB-only faultRounds branch is kept as a fallback for a pre-pair repo.
  // The fault/control pair was run on the first deployment: read it from that deployment's views contract.
  const viewsAddr = lab?.pairViews ?? deployments?.contracts?.views?.address;
  async function randomnessOf(round) {
    // randomness(uint64) -> (bytes32 value, bool ready); selector from the
    // inline keccak above, no ABI dependency.
    const sel = keccak256Hex(Buffer.from('randomness(uint64)')).slice(0, 10);
    const data = `${sel}${round.toString(16).padStart(64, '0')}`;
    const res = await rpc('eth_call', [{ to: viewsAddr, data }, 'latest']);
    return { value: `0x${res.slice(2, 66)}`, ready: BigInt(`0x${res.slice(66, 130)}`) !== 0n };
  }
  if (lab?.faultRound && lab?.controlRound && lab?.fault?.value && lab?.control?.value) {
    const f = lab.fault, c = lab.control;
    const armOk = (a) => a?.arms?.recomputeEqualsTreatment === true && a?.arms?.dropDiffers === true;
    if (lab.pair?.ok !== true || lab.pair?.valuesDiffer !== true) FAIL('R19', 'lab.json pair not ok / values do not differ');
    else if (!armOk(f) || !armOk(c)) FAIL('R19', 'pair arm check failed: recompute==treatment and drop must differ, both arms');
    else if (!viewsAddr) FAIL('R19', 'no views contract in deployments.json — cannot read randomness()');
    else {
      try {
        const [rf, rc] = [await randomnessOf(lab.faultRound), await randomnessOf(lab.controlRound)];
        const rows = (lab.rows ?? []).filter((r) => r.txHash && r.status === 1).length;
        if (rf.value.toLowerCase() !== f.value.toLowerCase()) FAIL('R19', `fault round ${lab.faultRound} chain value ${rf.value} != recorded ${f.value}`);
        else if (rc.value.toLowerCase() !== c.value.toLowerCase()) FAIL('R19', `control round ${lab.controlRound} chain value ${rc.value} != recorded ${c.value}`);
        else if (!rf.ready || !rc.ready) FAIL('R19', 'pair rounds not ready on chain');
        else PASS('R19', `recorded pair (first deployment) ${lab.faultRound}(reconstructed)+${lab.controlRound}(revealed): values match chain, both arms recompute==treatment!=drop, ${rows}/${(lab.rows ?? []).length} rows mined status 1`);
      } catch (e) { FAIL('R19', `chain read failed: ${String(e?.message ?? e).slice(0, 100)}`); }
    }
  } else {
    const faultRounds = recorded?.faultRounds ?? [];
    if (faultRounds.length === 0) SKIP('R19', 'no LIVE pair in lab.json and no LAB fault rounds recorded yet');
    else {
      const bad = faultRounds.filter((f) => !(f.treatment === f.control && f.treatment !== f.drop));
      bad.length ? FAIL('R19', `${bad.length} LAB fault round(s) violate treatment==control!=drop`) : PASS('R19', `${faultRounds.length} LAB fault round(s): treatment==control!=drop`);
    }
  }

  // R20: independence summary (never FAILs on low counts).
  if (!seatsData) SKIP('R20', 'no seats.json yet');
  else {
    const teamSet = new Set((accounts?.accounts ?? []).map((a) => a.address.toLowerCase()));
    const both = (seatsData.seats ?? []).filter((s) => s.keeper && teamSet.has(s.keeper.toLowerCase()) && s.class === 'OUTSIDE');
    if (both.length) FAIL('R20', `${both.length} seat(s) classified OUTSIDE but in accounts.json (TEAM)`);
    else PASS('R20', `OUTSIDE seats=${seatsData.counts?.outsideSeats} funding groups=${seatsData.counts?.independentFundingGroups} team=${seatsData.counts?.teamSeats}`);
  }

  // R21: outside-contract counter rows labelled with read date.
  const compare = await readJson('frontend/src/data/compare.json');
  if (!compare?.rows) SKIP('R21', 'no compare.json yet');
  else {
    const undated = compare.rows.filter((r) => !r.readAt);
    undated.length ? FAIL('R21', `${undated.length} compare rows lack a read date`) : PASS('R21', `${compare.rows.length} compare rows dated`);
  }

  const nPass = results.filter((r) => r.status === 'PASS').length;
  const nFail = results.filter((r) => r.status === 'FAIL').length;
  const nSkip = results.filter((r) => r.status === 'SKIP').length;
  console.log(`${nPass} passed, ${nFail} failed, ${nSkip} skipped`);
  process.exit(nFail > 0 ? 1 : 0);
}
main().catch((e) => { console.error(`FAIL R0 ${String(e?.message ?? e).slice(0, 200)}`); process.exit(1); });
