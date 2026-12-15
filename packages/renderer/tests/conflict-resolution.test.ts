import { expect, it, vi } from 'vitest';
import { resolveTextConflict } from '../src/editor/incident';
const io = vi.hoisted(() => vi.fn());
vi.mock('../src/lib/ipc', () => ({ invoke: io }));
it.each(['fs:readTextFile', 'fs:stat', 'fs:createTextFile', 'git:editorIncident'])(
  'keeps newer input during %s',
  async (channel) => {
    let changed = false;
    const apply = vi.fn();
    io.mockReset().mockImplementation(async (name) => {
      if (name === channel) changed = true;
      if (name === 'fs:readTextFile') return 'disk';
      if (name === 'fs:createTextFile') return { created: true };
      return {};
    });
    await expect(
      resolveTextConflict('doc.md', 'local', 'copy', () => !changed, apply),
    ).rejects.toThrow('EDITOR_STATE_CHANGED');
    expect(apply).not.toHaveBeenCalled();
    if (channel === 'git:editorIncident')
      expect(io).toHaveBeenLastCalledWith(channel, { kind: 'external-edit', path: 'doc.md' });
    else expect(io.mock.calls.some(([method]) => method === 'git:editorIncident')).toBe(false);
  },
);
it('backs up the external text first and uses its hash when keeping local', async () => {
  const apply = vi.fn();
  io.mockReset().mockImplementation(async (name) =>
    name === 'fs:readTextFile' ? 'disk' : { created: true },
  );
  await resolveTextConflict('doc.md', 'local', 'keep', () => true, apply);
  const writes = io.mock.calls.filter(
    ([name]) => name === 'fs:createTextFile' || name === 'fs:writeTextFile',
  );
  expect(writes).toMatchObject([
    ['fs:createTextFile', { content: 'disk', path: 'doc (copy).md' }],
    [
      'fs:writeTextFile',
      { content: 'local', path: 'doc.md', expectedSha256: expect.stringMatching(/^[a-f0-9]{64}$/) },
    ],
  ]);
  expect(apply).toHaveBeenCalledWith('local', expect.anything());
});

it('can save a copy when a document was deleted and validates the absence', async () => {
  const apply = vi.fn();
  io.mockReset().mockImplementation(async (name) => {
    if (name === 'fs:readTextFile') throw Error('ENOENT');
    if (name === 'fs:stat') return null;
    if (name === 'fs:createTextFile') return { created: true };
    return undefined;
  });
  await resolveTextConflict('doc.md', 'mine', 'copy', () => true, apply);
  expect(io).toHaveBeenCalledWith('fs:createTextFile', {
    path: 'doc (copy).md',
    content: 'mine',
    createParentDirs: true,
  });
  expect(io).toHaveBeenCalledWith('git:editorIncident', {
    path: 'doc.md',
    kind: 'external-edit',
    verified: 'missing',
  });
  expect(apply).toHaveBeenCalledWith('', null);
});
