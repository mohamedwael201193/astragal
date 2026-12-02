// Gate for the PUBLIC /api/open route. Anyone can call it, and it spends relayer gas, so:
//  - it answers only while the in-process keeper worker is up (a round with no keepers can only fail);
//  - it refuses while a round is still Open;
//  - it allows one new round per cooldown window (OPEN_COOLDOWN_MIN, default 30), measured from the last open block.
// The team-run autodrive does not use this route; it has its own idle rule and daily cap.
let workerUp = false;
export const setWorkerUp = (v) => { workerUp = !!v; };
export const isWorkerUp = () => workerUp;

const BLOCK_S = 1.5;
export function checkOpenAllowed({ workerUp: up, head, last, lastStatus, lastOpenBlock, cooldownMin }) {
  if (!up) return { ok: false, status: 503, code: 'WorkerOff', message: 'No keepers are running right now, so a round opened now could not finish. Try again later.' };
  if (last > 0 && lastStatus === 'Open') return { ok: false, status: 409, code: 'RoundAlreadyOpen', message: `Round ${last} is still open.` };
  const cooldownBlocks = Math.round((cooldownMin * 60) / BLOCK_S);
  if (last > 0 && head - lastOpenBlock < cooldownBlocks) {
    const waitMin = Math.ceil(((cooldownBlocks - (head - lastOpenBlock)) * BLOCK_S) / 60);
    return { ok: false, status: 429, code: 'OpenCooldown', message: `A round was opened recently. The next one can be opened at block ${(lastOpenBlock + cooldownBlocks).toLocaleString('en-US')}, in about ${waitMin} min.` };
  }
  return { ok: true };
}

// One /api/open at a time. acquireOpen() returns true only to the caller that
// now owns the lock; only that caller may call releaseOpen().
let openLocked = false;
export function acquireOpen() { if (openLocked) return false; openLocked = true; return true; }
export function releaseOpen() { openLocked = false; }
