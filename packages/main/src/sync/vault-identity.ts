import { realpathSync } from 'node:fs';

// Only for identity after path validation. Never use this to authorize a path.
// The queue always requires a live root. Profile state must also be readable
// after unmount, using the canonical path already captured by the session.
export function vaultIdentity(root: string): string {
  try {
    return realpathSync.native(root);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return root;
    throw error;
  }
}
