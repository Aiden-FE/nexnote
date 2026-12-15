import { promises as fs } from 'node:fs';
import { join, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import type { SimpleGit } from 'simple-git';
import type { Transaction, VaultCoordinator } from '../sync/coordinator';
import { digest, fingerprint, WriteGate } from '../sync/write-gate';
import { safeVaultPath } from '../vault/vault-manager';

const file = '.gitignore';
const oid = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
export async function proveTemplate(
  root: string,
  git: SimpleGit,
  templates: readonly (readonly string[])[],
) {
  const pending = (await git.raw(['diff', '--cached', '--no-renames', '--name-only', '-z']))
    .split('\0')
    .filter(Boolean);
  if (pending.some((path) => path !== file)) throw Error('UNRELATED_STAGED_CHANGES');
  const stages = await git.raw(['ls-files', '-u', '-z']);
  const sides = new Map<string, Buffer>();
  for (const line of stages.split('\0').filter(Boolean)) {
    const match = /^100644 ([0-9a-f]+) ([123])\t\.gitignore$/.exec(line);
    if (!match || !oid.test(match[1]!)) throw Error('UNKNOWN_STAGE');
    const bytes = (await git.binaryCatFile(['blob', match[1]!])) as Buffer;
    if (
      !templates.some((lines) =>
        ['\n', '\r\n'].some((eol) => Buffer.from(lines.join(eol) + eol).equals(bytes)),
      )
    )
      throw Error('CUSTOM_RULES');
    sides.set(match[2]!, bytes);
  }
  if (!sides.has('2') || !sides.has('3')) throw Error('INCOMPLETE_STAGES');
  // Git ort records its own merge result. Never reconstruct conflict markers
  // from labels or assume the current worktree still has those exact bytes.
  const marker = await safeVaultPath(
    resolve(root, (await git.raw(['rev-parse', '--git-path', 'AUTO_MERGE'])).trim()),
  );
  const tree = (await fs.readFile(marker, 'utf8')).trim();
  if (!oid.test(tree)) throw Error('MISSING_AUTO_MERGE');
  const bytes = (await git.binaryCatFile(['blob', tree + ':' + file])) as Buffer;
  const target = await safeVaultPath(join(root, file));
  if (!bytes.includes('<<<<<<< ') || !(await fs.readFile(target)).equals(bytes))
    throw Error('EDITED_CONFLICT');
  return { sides, stages, tree, marker, bytes, target };
}

export async function repairTemplate(
  tx: Transaction,
  coordinator: VaultCoordinator,
  git: SimpleGit,
  proof: Awaited<ReturnType<typeof proveTemplate>>,
  replacement: Buffer,
) {
  const { root } = tx;
  const operationId = randomUUID();
  const dir = await safeVaultPath(join(root, '.nexnote', 'sync-runtime', 'recovery', operationId));
  const indexPath = await safeVaultPath(
    resolve(root, (await git.raw(['rev-parse', '--git-path', 'index'])).trim()),
  );
  const index = await fs.readFile(indexPath);
  const original = (await git.raw(['rev-parse', '--verify', 'ORIG_HEAD'])).trim();
  if (!oid.test(original)) throw Error('INVALID_ORIGINAL_HEAD');
  const recoveryRef = 'refs/nexnote/recovery/' + operationId;
  tx.assertHeld();
  await fs.mkdir(dir, { recursive: true, mode: 0o700 });
  const hashes: Record<string, string | null> = {};
  async function protect(name: string, bytes: Buffer) {
    const path = join(dir, name);
    await fs.writeFile(path, bytes, { flag: 'wx', flush: true, mode: 0o600 });
    hashes[name] = digest(bytes);
    if ((await fingerprint(path)) !== hashes[name]) throw Error('BACKUP_INCOMPLETE');
  }
  await protect('index', index);
  await protect('conflict', proof.bytes);
  await protect('stages', Buffer.from(proof.stages));
  for (const [stage, bytes] of proof.sides) await protect('stage-' + stage, bytes);
  tx.assertHeld();
  await git.raw(['update-ref', recoveryRef, original, '0'.repeat(original.length)]);
  await protect(
    'manifest.json',
    Buffer.from(
      JSON.stringify({
        operationId,
        parentOperationId: tx.operationId,
        original,
        recoveryRef,
        tree: proof.tree,
        hashes,
        expected: digest(replacement),
      }),
    ),
  );
  if (
    (await git.raw(['rev-parse', recoveryRef])).trim() !== original ||
    (await fingerprint(indexPath)) !== digest(index) ||
    (await fs.readFile(proof.marker, 'utf8')).trim() !== proof.tree
  )
    throw Error('RECOVERY_DRIFT');
  await new WriteGate(coordinator).apply(
    { ...tx, kind: 'template-repair', operationId, parentOperationId: tx.operationId },
    [{ path: file, base: digest(proof.bytes), bytes: replacement }],
  );
  tx.assertHeld();
  if (
    (await fingerprint(indexPath)) !== digest(index) ||
    (await fingerprint(proof.target)) !== digest(replacement)
  )
    throw Error('RECOVERY_DRIFT');
  await git.raw(['add', '--', file]);
  const staged = (await git.binaryCatFile(['blob', ':' + file])) as Buffer;
  if (
    !staged.equals(replacement) ||
    (await git.raw(['diff', '--cached', '--no-renames', '--name-only', '-z']))
      .split('\0')
      .some((path) => path && path !== file) ||
    (await fingerprint(proof.target)) !== digest(replacement) ||
    (await git.raw(['ls-files', '-u', '-z']))
  )
    throw Error('RECOVERY_DRIFT');
  tx.assertHeld();
}
