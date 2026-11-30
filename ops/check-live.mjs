// Live-state re-check (read-only): head, round statuses/values, registry
// occupancy, deployer balance. Usage: node ops/check-live.mjs
import { createPublicClient, http } from 'viem';

const RPC = 'https://evm-testnet.qore.host';
const VIEWS = '0xf8ed91e26ab5e7c38860240517e55b90e21dd8bb';
const REG = '0x3eff1e73cd3982ec38fb7bf3de8b8e6346d206cc';
const DEPLOYER = '0x8ab5CE4fcd45cC69FEe31Ea6E9e6222C1e18bBDd';

const viewsAbi = [
  { type: 'function', name: 'status', stateMutability: 'view', inputs: [{ type: 'uint64' }], outputs: [{ type: 'uint8' }] },
  { type: 'function', name: 'randomness', stateMutability: 'view', inputs: [{ type: 'uint64' }], outputs: [{ type: 'bytes32' }, { type: 'bool' }] },
  { type: 'function', name: 'strength', stateMutability: 'view', inputs: [{ type: 'uint64' }], outputs: [{ type: 'uint8' }, { type: 'uint8' }] },
  { type: 'function', name: 'isStrong', stateMutability: 'view', inputs: [{ type: 'uint64' }], outputs: [{ type: 'bool' }] },
];
const regAbi = [{ type: 'function', name: 'occupiedCount', stateMutability: 'view', inputs: [{ type: 'uint64' }], outputs: [{ type: 'uint8' }] }];

const c = createPublicClient({ transport: http(RPC) });
const head = await c.getBlockNumber();
const rounds = {};
for (const r of [1n, 2n, 3n, 4n, 5n]) {
  try {
    const [status, [value, ready], [a, g], strong] = await Promise.all([
      c.readContract({ address: VIEWS, abi: viewsAbi, functionName: 'status', args: [r] }),
      c.readContract({ address: VIEWS, abi: viewsAbi, functionName: 'randomness', args: [r] }),
      c.readContract({ address: VIEWS, abi: viewsAbi, functionName: 'strength', args: [r] }),
      c.readContract({ address: VIEWS, abi: viewsAbi, functionName: 'isStrong', args: [r] }),
    ]);
    rounds[r.toString()] = { status, value, ready, anchorsIncluded: a, guestsIncluded: g, isStrong: strong };
  } catch (e) { rounds[r.toString()] = { error: String(e?.message ?? e).slice(0, 100) }; }
}
console.log(JSON.stringify({
  head: head.toString(),
  rounds,
  occupiedCount0: (await c.readContract({ address: REG, abi: regAbi, functionName: 'occupiedCount', args: [0n] })).toString(),
  deployerBalanceQor: (Number(await c.getBalance({ address: DEPLOYER })) / 1e18).toFixed(6),
}, null, 2));
