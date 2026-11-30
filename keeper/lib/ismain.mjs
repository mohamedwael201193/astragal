import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/** True when `metaUrl` is the entry script. Symlink-safe: compares real paths, so a symlinked launch still counts. */
export function isEntry(metaUrl, argv1 = process.argv[1]) {
  if (!argv1) return false;
  try {
    return realpathSync(fileURLToPath(metaUrl)) === realpathSync(argv1);
  } catch {
    return false;
  }
}
