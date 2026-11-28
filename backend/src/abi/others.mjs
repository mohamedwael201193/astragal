// SCAFFOLD ABIs — transcribed from Spec 3.5 / 3.7. Overwritten at gate 2.G.
export const REGISTRY_ABI = [
  { type: 'function', name: 'N', stateMutability: 'view', inputs: [], outputs: [{ type: 'uint8' }] },
  { type: 'function', name: 'T', stateMutability: 'view', inputs: [], outputs: [{ type: 'uint8' }] },
  { type: 'function', name: 'A', stateMutability: 'view', inputs: [], outputs: [{ type: 'uint8' }] },
  { type: 'function', name: 'epochOf', stateMutability: 'view', inputs: [{ name: 'blockNo', type: 'uint64' }], outputs: [{ type: 'uint64' }] },
  { type: 'function', name: 'epochEnd', stateMutability: 'view', inputs: [{ name: 'epoch', type: 'uint64' }], outputs: [{ type: 'uint64' }] },
  { type: 'function', name: 'keeperAt', stateMutability: 'view', inputs: [{ name: 'epoch', type: 'uint64' }, { name: 'seat', type: 'uint8' }], outputs: [{ type: 'address' }, { type: 'bytes32' }] },
  { type: 'function', name: 'seatInfo', stateMutability: 'view', inputs: [{ name: 'seat', type: 'uint8' }], outputs: [{ type: 'tuple', components: [
    { name: 'keeper', type: 'address' }, { name: 'kemKeyHash', type: 'bytes32' }, { name: 'refundTo', type: 'address' },
    { name: 'bond', type: 'uint96' }, { name: 'activeFromEpoch', type: 'uint64' }, { name: 'leaveEpoch', type: 'uint64' } ] }] },
  { type: 'function', name: 'claimSeat', stateMutability: 'payable', inputs: [{ name: 'seat', type: 'uint8' }, { name: 'keeper', type: 'address' }, { name: 'kemKeyHash', type: 'bytes32' }, { name: 'refundTo', type: 'address' }, { name: 'deadline', type: 'uint64' }, { name: 'sig', type: 'bytes' }], outputs: [] },
  { type: 'function', name: 'leaveSeat', stateMutability: 'nonpayable', inputs: [{ name: 'seat', type: 'uint8' }, { name: 'deadline', type: 'uint64' }, { name: 'sig', type: 'bytes' }], outputs: [] },
  { type: 'function', name: 'withdrawBond', stateMutability: 'nonpayable', inputs: [{ name: 'seat', type: 'uint8' }], outputs: [] },
  { type: 'function', name: 'withdraw', stateMutability: 'nonpayable', inputs: [], outputs: [] },
  { type: 'function', name: 'freeze', stateMutability: 'nonpayable', inputs: [{ name: 'epoch', type: 'uint64' }], outputs: [{ type: 'uint8' }] },
  { type: 'function', name: 'occupiedCount', stateMutability: 'view', inputs: [{ name: 'epoch', type: 'uint64' }], outputs: [{ type: 'uint8' }] },
  { type: 'event', name: 'SeatClaimed', inputs: [{ name: 'seat', type: 'uint8', indexed: true }, { name: 'keeper', type: 'address', indexed: true }, { name: 'kemKeyHash', type: 'bytes32' }, { name: 'activeFromEpoch', type: 'uint64' }] },
  { type: 'event', name: 'SeatLeft', inputs: [{ name: 'seat', type: 'uint8', indexed: true }, { name: 'keeper', type: 'address', indexed: true }, { name: 'leaveEpoch', type: 'uint64' }] },
  { type: 'event', name: 'KeeperSlashed', inputs: [{ name: 'epoch', type: 'uint64', indexed: true }, { name: 'seat', type: 'uint8', indexed: true }, { name: 'keeper', type: 'address', indexed: true }, { name: 'amount', type: 'uint256' }] },
];

export const RAFFLE_ABI = [
  { type: 'function', name: 'createRaffle', stateMutability: 'nonpayable', inputs: [], outputs: [{ type: 'uint256' }] },
  { type: 'function', name: 'enterSigned', stateMutability: 'nonpayable', inputs: [{ name: 'raffleId', type: 'uint256' }, { name: 'entrant', type: 'address' }, { name: 'deadline', type: 'uint64' }, { name: 'sig', type: 'bytes' }], outputs: [] },
  { type: 'function', name: 'draw', stateMutability: 'nonpayable', inputs: [{ name: 'raffleId', type: 'uint256' }], outputs: [] },
  { type: 'function', name: 'refund', stateMutability: 'nonpayable', inputs: [{ name: 'raffleId', type: 'uint256' }], outputs: [] },
  { type: 'event', name: 'RafflePaid', inputs: [{ name: 'raffleId', type: 'uint256', indexed: true }, { name: 'winner', type: 'address', indexed: true }, { name: 'amount', type: 'uint256' }, { name: 'round', type: 'uint64' }] },
];

export const ROUTER_ABI = [
  { type: 'function', name: 'quote', stateMutability: 'view', inputs: [{ name: 'callbackGas', type: 'uint32' }], outputs: [{ type: 'uint256' }] },
  { type: 'function', name: 'request', stateMutability: 'payable', inputs: [{ name: 'callbackGas', type: 'uint32' }, { name: 'tag', type: 'bytes32' }], outputs: [{ type: 'uint256' }] },
  { type: 'function', name: 'fulfil', stateMutability: 'nonpayable', inputs: [{ name: 'id', type: 'uint256' }], outputs: [] },
  { type: 'function', name: 'rebind', stateMutability: 'nonpayable', inputs: [{ name: 'id', type: 'uint256' }], outputs: [] },
  { type: 'function', name: 'refund', stateMutability: 'nonpayable', inputs: [{ name: 'id', type: 'uint256' }], outputs: [] },
  { type: 'function', name: 'resultOf', stateMutability: 'view', inputs: [{ name: 'id', type: 'uint256' }], outputs: [{ type: 'uint8' }, { type: 'bytes32' }, { type: 'bool' }] },
  { type: 'event', name: 'Requested', inputs: [{ name: 'id', type: 'uint256', indexed: true }, { name: 'consumer', type: 'address', indexed: true }, { name: 'round', type: 'uint64' }, { name: 'tag', type: 'bytes32', indexed: true }] },
  { type: 'event', name: 'Fulfilled', inputs: [{ name: 'id', type: 'uint256', indexed: true }, { name: 'result', type: 'bytes32' }, { name: 'callbackOk', type: 'bool' }] },
];

export const DICE_ABI = [
  { type: 'function', name: 'play', stateMutability: 'nonpayable', inputs: [{ name: 'round', type: 'uint64' }, { name: 'player', type: 'address' }, { name: 'deadline', type: 'uint64' }, { name: 'sig', type: 'bytes' }], outputs: [] },
  { type: 'function', name: 'throwOf', stateMutability: 'pure', inputs: [{ name: 'v', type: 'bytes32' }], outputs: [{ type: 'uint8[4]' }] },
];

export const SPONSOR_ABI = [
  { type: 'function', name: 'drip', stateMutability: 'nonpayable', inputs: [{ name: 'account', type: 'address' }], outputs: [] },
  { type: 'function', name: 'OPERATOR', stateMutability: 'view', inputs: [], outputs: [{ type: 'address' }] },
];
