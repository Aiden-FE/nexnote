import type { SimpleGit } from 'simple-git';
import { setFrontmatterNumber, splitFrontmatter } from '../fs/page-ops';

export function confidenceOnly(before: string, after: string) {
  const header = splitFrontmatter(after).frontmatter;
  const score = header?.match(/^confidence: (\d+(?:\.\d+)?)\r?$/m)?.[1];
  if (!score || Number(score) > 100) return false;
  return setFrontmatterNumber(before, 'confidence', Number(score)) === after;
}

// A subject is only a candidate. Check the actual parent, modes and blobs
// even for commits made on another device.
export async function isDerivedCommit(git: SimpleGit, hash: string, subject: string) {
  const source = /^nexnote:derived:confidence ([a-f0-9]{40,64})$/.exec(subject)?.[1];
  if (!source || !/^[a-f0-9]{40,64}$/.test(hash)) return false;
  if ((await git.raw(['show', '-s', '--format=%P', hash])).trim() !== source) return false;
  const changes = (
    await git.raw([
      'diff-tree',
      '--no-commit-id',
      '--no-renames',
      '--no-abbrev',
      '-r',
      '-z',
      source,
      hash,
    ])
  ).split('\0');
  if (changes.length < 3) return false;
  for (let i = 0; i < changes.length - 1; i += 2) {
    const row = /^:(100644|100755) \1 ([a-f0-9]+) ([a-f0-9]+) M$/.exec(changes[i]!);
    if (!row || !/(?:\.md|\.markdown)$/i.test(changes[i + 1] ?? '')) return false;
    const before = await git.raw(['cat-file', 'blob', row[2]!]);
    const after = await git.raw(['cat-file', 'blob', row[3]!]);
    if (!confidenceOnly(before, after)) return false;
  }
  return true;
}
