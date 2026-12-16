import { readFileSync, existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { it, expect } from 'vitest';
import { scenario } from './git-lab';

it('detects lost local config after a clean fast-forward', async () => {
  await scenario(
    'config',
    ({ a, b, git, snapshot, config }) => {
      const file = '.nexnote/config.json';
      const original = Buffer.from('{"version":1,"title":"本地"}\r\n');
      expect(readFileSync(join(a, file))).toEqual(original);
      expect(readFileSync(join(b, file))).toEqual(original);
      const before = snapshot('before-a', a);
      snapshot('before-b', b);
      writeFileSync(join(a, '.gitignore'), '.nexnote/*\n!.nexnote/metadata/\n');
      git(a, 'add', '.gitignore');
      git(a, 'rm', '--cached', file);
      git(a, 'commit', '-m', 'untrack');
      git(a, 'push');
      git(b, 'pull', '--ff-only');
      const local = snapshot('after-a', a);
      const peer = snapshot('after-b', b);
      expect(local.head).toBe(peer.head);
      expect(local.doc).toBe(before.doc);
      expect(peer.doc).toBe(before.doc);
      expect(local.status).toBe('');
      expect(peer.status).toBe('');
      expect(readFileSync(join(a, file))).toEqual(original);
      expect(existsSync(join(b, file))).toBe(false);
      expect(git(b, 'show', 'HEAD^:' + file)).toBe(config);
    },
    true,
  );
});
