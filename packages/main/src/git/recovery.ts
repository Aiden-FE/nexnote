import { promises as fs } from 'node:fs';
import { join, resolve, relative } from 'node:path';
import type { SimpleGit } from 'simple-git';
import type { Transaction } from '../sync/coordinator';
import { digest, fingerprint } from '../sync/write-gate';
import { safeVaultPath } from '../vault/vault-manager';

const oid = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
async function persist(file: string, bytes: Buffer) {
  await fs.writeFile(file, bytes, { flag: 'wx', flush: true, mode: 0o600 });
  if ((await fingerprint(file)) !== digest(bytes)) throw Error('BACKUP_INCOMPLETE');
}
async function readBytes(file: string) {
  try {
    return await fs.readFile(await safeVaultPath(file));
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw e;
  }
}

export async function preserveAndAbort(
  tx: Transaction,
  git: SimpleGit,
  mode: 'rebase' | 'merge',
  original: string,
  onto: string,
) {
  const { root, operationId } = tx;
  const raw = async (...args: string[]) => {
    tx.assertHeld();
    const value = await git.raw(args);
    tx.assertHeld();
    return value.trimEnd();
  };
  if (!oid.test(original) || !oid.test(onto)) throw Error('INVALID_RECOVERY_HEAD');
  const head = await raw('rev-parse', 'HEAD');
  const origHead = mode === 'merge' ? await raw('rev-parse', '--verify', 'ORIG_HEAD') : original;
  if (mode === 'merge' && (head !== original || origHead !== original))
    throw Error('ORIGINAL_HEAD_DRIFT');
  const recoveryRef = 'refs/nexnote/recovery/' + operationId;
  const base = await raw('merge-base', original, onto);
  const aheadCount = Number(await raw('rev-list', '--count', base + '..' + original));
  const indexPath = await safeVaultPath(
    resolve(root, await raw('rev-parse', '--git-path', 'index')),
  );
  const index = await fs.readFile(indexPath);
  const indexHash = digest(index);
  const parent = await safeVaultPath(join(root, '.nexnote', 'sync-runtime', 'recovery'));
  await fs.mkdir(parent, { recursive: true, mode: 0o700 });
  const dir = join(parent, operationId);
  await fs.mkdir(dir, { mode: 0o700 });
  await persist(join(dir, 'index'), index);
  const staged = await raw('ls-files', '--stage', '-z');
  await persist(join(dir, 'stages'), Buffer.from(staged));
  // Include stage-only blobs which are not reachable from a branch or bundle.
  const hashes = new Set(
    staged
      .split('\0')
      .filter(Boolean)
      .map((line) => line.split(' ')[1]!),
  );
  // The original commit's tree is already protected by the verified bundle.
  const tree = await raw('ls-tree', '-r', '-z', original);
  for (const entry of tree.split('\0')) {
    const match = /^\d+ blob ([a-f0-9]+)\t/.exec(entry);
    if (match) hashes.delete(match[1]!);
  }
  for (const hash of hashes) {
    if (!oid.test(hash)) throw Error('INVALID_INDEX');
    const output = join(dir, 'blob-' + hash);
    await persist(output, (await git.binaryCatFile(['blob', hash])) as Buffer);
    if ((await raw('hash-object', '--no-filters', output)) !== hash)
      throw Error('INCOMPLETE_INDEX_BACKUP');
  }
  const paths = async () =>
    [
      ...new Set(
        (await raw('ls-files', '-z', '--cached', '--others', '--exclude-standard'))
          .split('\0')
          .filter(Boolean),
      ),
    ].sort();
  const names = await paths();
  const worktree = [];
  for (const file of names) {
    const bytes = await readBytes(join(root, file));
    const copy: string = 'file-' + worktree.length;
    if (bytes !== null) await persist(join(dir, copy), bytes);
    worktree.push({ path: file, copy: bytes === null ? null : copy, sha256: digest(bytes) });
  }
  await raw('update-ref', recoveryRef, original, '0'.repeat(original.length));
  const bundle = join(dir, 'history.bundle');
  await raw('bundle', 'create', bundle, recoveryRef);
  await raw('bundle', 'verify', bundle);
  if ((await raw('bundle', 'list-heads', bundle, recoveryRef)) !== original + ' ' + recoveryRef)
    throw Error('BUNDLE_DRIFT');
  if (aheadCount)
    await raw(
      'format-patch',
      '--binary',
      '--no-signature',
      '--numbered-files',
      '--suffix=.patch',
      '-o',
      dir,
      base + '..' + original,
    );
  const patches = [];
  for (const file of await fs.readdir(dir)) {
    if (!/^\d+(\.patch)?$/.test(file)) continue;
    const name = file.endsWith('.patch') ? file : file + '.patch';
    if (name !== file) await fs.rename(join(dir, file), join(dir, name));
    patches.push({ name, sha256: await fingerprint(join(dir, name)) });
  }
  const manifest = {
    version: 1,
    operationId,
    mode,
    original,
    origHead,
    head,
    onto,
    recoveryRef,
    base,
    aheadCount,
    indexHash,
    extraBlobs: [...hashes],
    worktree,
    patches,
    bundle: await fingerprint(bundle),
  };
  await persist(join(dir, 'manifest.json'), Buffer.from(JSON.stringify(manifest, null, 2)));
  if (
    (await raw('rev-parse', recoveryRef)) !== original ||
    (await raw('rev-parse', 'HEAD')) !== head ||
    (await fingerprint(indexPath)) !== indexHash ||
    JSON.stringify(await paths()) !== JSON.stringify(names)
  )
    throw Error('RECOVERY_DRIFT');
  if (
    (await fingerprint(join(dir, 'index'))) !== indexHash ||
    (await fingerprint(bundle)) !== manifest.bundle
  )
    throw Error('BACKUP_INCOMPLETE');
  for (const item of worktree) {
    if (item.copy && (await fingerprint(join(dir, item.copy))) !== item.sha256)
      throw Error('BACKUP_INCOMPLETE');
    if (digest(await readBytes(join(root, item.path))) !== item.sha256)
      throw Error('RECOVERY_DRIFT');
  }
  await raw(mode, '--abort');
  const restored = await raw('rev-parse', 'HEAD');
  const unmerged = await raw('ls-files', '-u');
  const status = await raw('status', '--porcelain=v1', '-z');
  const remaining = [];
  for (const marker of ['rebase-merge', 'rebase-apply', 'MERGE_HEAD']) {
    const file = resolve(root, await raw('rev-parse', '--git-path', marker));
    if (
      await fs.lstat(file).catch((e: NodeJS.ErrnoException) => {
        if (e.code !== 'ENOENT') throw e;
        return null;
      })
    )
      remaining.push(marker);
  }
  const verified =
    restored === original &&
    !unmerged &&
    !remaining.length &&
    (await raw('rev-parse', recoveryRef)) === original;
  await persist(
    join(dir, 'outcome.json'),
    Buffer.from(
      JSON.stringify({
        verified,
        restored,
        remaining,
        statusDigest: digest(Buffer.from(status)),
        indexHash: await fingerprint(indexPath),
      }),
    ),
  );
  if (!verified) throw Error('RECOVERY_UNVERIFIED');
  return {
    root,
    aheadCount,
    exported: patches.length,
    replayed: 0,
    failed: [],
    recoveryDir: relative(root, dir),
    preservedHead: original,
    recoveryRef,
    replayStatus: 'not-needed' as const,
  };
}
