import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const bin =
  process.platform === 'win32'
    ? 'win-unpacked/NexNote.exe'
    : process.platform === 'linux'
      ? 'linux-unpacked/nexnote'
      : (process.arch === 'arm64' ? 'mac-arm64' : 'mac') + '/NexNote.app/Contents/MacOS/NexNote';
const app = join('release', bin);
if (!existsSync(app)) throw Error('Missing ' + app);
const home = mkdtempSync(join(tmpdir(), 'nexnote-model-'));
try {
  const result = spawnSync(
    app,
    [
      '--user-data-dir=' + home,
      '--disable-background-networking',
      '--host-resolver-rules=MAP * ~NOTFOUND',
    ],
    {
      env: { ...process.env, NEXNOTE_CHECK_SEMANTIC: '1' },
      timeout: 90000,
      windowsHide: true,
      stdio: 'inherit',
    },
  );
  if (result.status !== 0)
    throw result.error ?? Error('Packaged offline retrieval failed, status ' + result.status);
} finally {
  rmSync(home, { recursive: true, force: true, maxRetries: 5 });
}
