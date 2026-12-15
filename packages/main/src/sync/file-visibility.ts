import { basename, dirname, join } from 'node:path';
import { vaultIdentity } from './vault-identity';

// A journaled replacement moves the old file aside before an exclusive install.
// Keep observers away from the gap without serializing unrelated reads.
const installing = new Map<string, Promise<void>>();
function key(file: string) {
  const absolute = join(vaultIdentity(dirname(file)), basename(file));
  return process.platform === 'win32' ? absolute.toLowerCase() : absolute;
}

export function beginInstall(file: string) {
  const id = key(file);
  if (installing.has(id)) throw Error('WRITE_IN_PROGRESS');
  let finish!: () => void;
  installing.set(
    id,
    new Promise<void>((resolve) => {
      finish = resolve;
    }),
  );
  return () => {
    installing.delete(id);
    finish();
  };
}

export function pendingInstall(file: string) {
  return installing.size ? installing.get(key(file)) : undefined;
}

export async function visibleRead<T>(file: string, read: () => Promise<T>): Promise<T> {
  const pending = pendingInstall(file);
  if (pending) await pending;
  try {
    return await read();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    // A replacement may have begun between the initial check and the OS read.
    const started = pendingInstall(file);
    if (started) await started;
    return read();
  }
}
