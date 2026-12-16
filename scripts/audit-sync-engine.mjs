import { readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { createHash } from 'node:crypto';
const target = process.argv[2] ?? 'out';
function files(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const file = join(dir, entry.name);
    return entry.isDirectory()
      ? files(file)
      : /\.[cm]?[jt]sx?$/.test(file) && !file.endsWith('.test.ts')
        ? [file]
        : [];
  });
}
const banned =
  /\bGitService\b|git-service\b|git:configureAutoSync|force-abort-rebase-or-merge|abort-rebase-or-merge|VERSIONED_NEXNOTE_FILES|versionedConfigAlreadyAtHead|\bautoTimer\b|\b(?:legacy|fallback|shadow)Sync(?:Engine)?\b/;
function audit(paths, source) {
  const hash = createHash('sha256');
  const counts = { engine: 0, adapter: 0, start: 0, legacy: 0 };
  if (!paths.length) throw Error('empty audit');
  for (const file of paths.sort()) {
    const body = readFileSync(file, 'utf8');
    const id = relative(process.cwd(), file).replaceAll('\\', '/');
    hash.update(id + '\0' + body + '\0');
    const legacy = body.match(banned);
    if (legacy) throw Error('legacy path ' + id + ' ' + legacy[0]);
    if (
      source &&
      id.startsWith('packages/main/src/') &&
      !id.startsWith('packages/main/src/git/') &&
      /\bsimpleGit\s*\(/.test(body)
    )
      throw Error('uncoordinated Git ' + id);
    counts.engine += (body.match(/class SyncEngine\b/g) ?? []).length;
    counts.adapter += (body.match(/class GitAdapter\b/g) ?? []).length;
    counts.start += (body.match(/new SyncEngine\(/g) ?? []).length;
  }
  if (counts.engine !== 1 || counts.adapter !== 1 || counts.start !== 1)
    throw Error(JSON.stringify(counts));
  return { ...counts, files: paths.length, sha256: hash.digest('hex') };
}
const source = audit(
  ['main', 'renderer', 'shared'].flatMap((n) => files('packages/' + n + '/src')),
  true,
);
const bundle = audit(files(target), false);
console.log(JSON.stringify({ source, bundle }));
