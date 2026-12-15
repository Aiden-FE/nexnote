import type { FileInfo } from '@nexnote/shared';
import { stampUpdated } from '../features/frontmatter/frontmatter-utils';
import { invoke } from '../lib/ipc';
export function reportConflict(path: string) {
  return invoke('git:editorIncident', { path, kind: 'external-edit' });
}
async function hashText(text: string) {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  const verified = Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, '0')).join(
    '',
  );
  return verified;
}

async function saveTextCopy(path: string, text: string) {
  const dot = path.lastIndexOf('.');
  const end = dot > path.lastIndexOf('/') ? dot : path.length;
  for (let i = 1; i < 1000; i++) {
    const candidate =
      path.slice(0, end) + ' (copy' + (i === 1 ? '' : ' ' + i) + ')' + path.slice(end);
    const result = await invoke('fs:createTextFile', {
      path: candidate,
      content: text,
      createParentDirs: true,
    });
    if (result.created) return candidate;
  }
  throw Error('TARGET_EXISTS');
}

export type TextChoice = 'keep' | 'copy' | 'disk';
export async function resolveTextConflict(
  path: string,
  local: string,
  choice: TextChoice,
  current: () => boolean,
  apply: (text: string, info: FileInfo | null) => void,
) {
  const check = () => {
    if (!current()) throw Error('EDITOR_STATE_CHANGED');
  };
  check();
  let info = await invoke('fs:stat', { path });
  check();
  if (info === null) {
    if (choice === 'keep') {
      const created = await invoke('fs:createTextFile', {
        path,
        content: local,
        createParentDirs: true,
      });
      if (!created.created || !created.file) throw Error('WRITE_DRIFT');
      info = created.file;
    } else if (choice === 'copy') await saveTextCopy(path, local);
    const verified = choice === 'keep' ? await hashText(local) : 'missing';
    check();
    await invoke('git:editorIncident', { path, kind: 'external-edit', verified });
    try {
      check();
      apply(choice === 'keep' ? local : '', info);
    } catch (error) {
      await reportConflict(path);
      throw error;
    }
    return;
  }
  const disk = await invoke('fs:readTextFile', { path });
  check();
  if (choice !== 'disk') {
    await saveTextCopy(path, choice === 'copy' ? local : disk);
    check();
  }
  let text = disk;
  if (choice === 'keep') {
    const expectedSha256 = await hashText(disk);
    check();
    text = local === disk ? local : stampUpdated(local);
    info = await invoke('fs:writeTextFile', { path, content: text, expectedSha256 });
  }
  const verified = await hashText(text);
  check();
  await invoke('git:editorIncident', { path, kind: 'external-edit', verified });
  try {
    check();
    apply(text, info);
  } catch (error) {
    await reportConflict(path);
    throw error;
  }
}
