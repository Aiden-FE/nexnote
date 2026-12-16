// Only run installers on a disposable hosted runner. No release credentials.
import { execFileSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
  mkdtempSync,
  realpathSync,
  renameSync,
  chmodSync,
} from 'node:fs';
import { join, resolve } from 'node:path';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const { _electron } = createRequire(import.meta.url)(
  '../node_modules/.cache/nexnote-packaged-qa/node_modules/playwright-core',
);
assert.equal(process.env.RUNNER_ENVIRONMENT, 'github-hosted');
const release = /^refs\/tags\/v\d+\.\d+\.\d+(?:-(?:alpha|beta)\.\d+)?$/.test(
  process.env.GITHUB_REF,
);
assert(release || process.env.GITHUB_REF === 'refs/heads/codex/sync-validation');
const base = realpathSync.native(mkdtempSync(join(process.env.RUNNER_TEMP, 'installed-')));
const profile = join(base, 'profile');
const fixture = join(base, 'old-vault');
const report = join(process.env.RUNNER_TEMP, 'upgrade.json');
const platform = process.platform + '-' + process.arch;
const [suffix, digest] = {
  'win32-x64': ['win-x64.exe', '1d29ad19c4c03c1b86f89c8567a0aa7b1cd1ba59844492d14074a30b21007155'],
  'darwin-arm64': [
    'mac-arm64.dmg',
    'f64f9ad37629a0b7ab4b32c349b609e32e4f11f460cd81e54af44381655d4af4',
  ],
  'darwin-x64': ['mac-x64.dmg', '44827b41e50b35956af2a6cc74dafd28ebe83053e61f32293a2b7963589afc53'],
  'linux-x64': [
    'linux-x86_64.AppImage',
    '1986b0e19f53e5406164bc090966498a2f815bdba45df5ffecedc431d20583f3',
  ],
}[platform];
const version = JSON.parse(readFileSync('package.json', 'utf8')).version;
const file = 'NexNote-' + version + '-' + suffix;
const candidate = resolve('release', file);
const oldName = 'NexNote-0.0.37-' + suffix;
const old = join(base, oldName);
const hash = (f) => createHash('sha256').update(readFileSync(f)).digest('hex');
const run = (bin, args, cwd = base) =>
  execFileSync(bin, args, {
    cwd,
    windowsHide: true,
    timeout: 180000,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'inherit'],
  }).trimEnd();
function downloadPrevious() {
  run('curl', [
    '-fsSL',
    '--retry',
    '3',
    '-o',
    old,
    'https://github.com/Aiden-FE/nexnote/releases/download/v0.0.37/' + oldName,
  ]);
  assert.equal(hash(old), digest);
}
function install(artifact, prior) {
  const dest = join(base, 'app');
  if (process.platform === 'win32') {
    run(artifact, ['/S', '/D=' + dest]);
    return join(dest, 'NexNote.exe');
  }
  if (!prior) renameSync(dest, join(base, 'previous'));
  if (process.platform === 'darwin') {
    const mount = join(base, 'volume');
    run('hdiutil', ['attach', '-readonly', '-nobrowse', '-mountpoint', mount, artifact]);
    try {
      run('ditto', [join(mount, 'NexNote.app'), dest + '.tmp.app']);
    } finally {
      run('hdiutil', ['detach', mount]);
    }
    mkdirSync(dest);
    renameSync(dest + '.tmp.app', join(dest, 'NexNote.app'));
    return join(dest, 'NexNote.app/Contents/MacOS/NexNote');
  }
  chmodSync(artifact, 0o755);
  run(artifact, ['--appimage-extract']);
  renameSync(join(base, 'squashfs-root'), dest);
  const helper = join(dest, 'chrome-sandbox');
  run('sudo', ['chown', 'root:root', helper]);
  run('sudo', ['chmod', '4755', helper]);
  return join(dest, 'nexnote');
}
mkdirSync(fixture);
const git = (...args) => run('git', args, fixture);
git('init', '-b', 'main');
git('config', 'user.name', 'QA');
git('config', 'user.email', 'qa@example.invalid');
const doc = join(fixture, 'legacy.md');
const baseline = join(fixture, 'baseline.md');
writeFileSync(baseline, 'before upgrade exercise\n');
const original = hash(baseline);
git('add', 'baseline.md');
git('commit', '-m', 'before');
const head = git('rev-parse', 'HEAD');

async function check(executablePath, expected, first) {
  console.log('Launch version', expected);
  const instance = await _electron.launch({
    executablePath,
    args: ['--user-data-dir=' + profile],
    timeout: 45000,
  });
  try {
    assert.equal(await instance.evaluate(({ app }) => app.getVersion()), expected);
    assert.equal(await instance.evaluate(({ app }) => app.getPath('userData')), profile);
    const page = await instance.firstWindow({ timeout: 45000 });
    page.setDefaultTimeout(45000);
    await page.waitForFunction(() => !!window.nexnote);
    if (first) {
      await page.waitForSelector('[data-testid=onboarding]');
      const result = await page.evaluate(
        (path) => window.nexnote.invoke('vault:open', { path }),
        fixture,
      );
      assert.equal(result.ok, true, JSON.stringify(result.error));
    }
    await page.waitForFunction(
      async (expected) =>
        (await window.nexnote.invoke('vault:getState')).data?.vault?.root === expected,
      fixture,
    );
    const seed = await page.evaluate(() =>
      window.nexnote.invoke('fs:readTextFile', { path: 'baseline.md' }),
    );
    assert.equal(seed.data, 'before upgrade exercise\n', JSON.stringify(seed.error));
    if (first) {
      const saved = await page.evaluate(() =>
        window.nexnote.invoke('fs:writeTextFile', {
          path: 'legacy.md',
          content: 'saved on previous version\n',
        }),
      );
      assert.equal(saved.ok, true, JSON.stringify(saved));
    }
    const result = await page.evaluate(() =>
      window.nexnote.invoke('fs:readTextFile', { path: 'legacy.md' }),
    );
    assert.equal(result.data, 'saved on previous version\n');
  } finally {
    console.log('Closing', expected);
    if (first && process.platform === 'darwin') {
      // The previous release can cancel Quit while it saves the window.
      const win = await instance.firstWindow({ timeout: 10000 });
      const closed = win.waitForEvent('close', { timeout: 45000 });
      await instance.evaluate(({ BrowserWindow }) => {
        BrowserWindow.getAllWindows().forEach((w) => w.close());
      });
      await closed;
    }
    const deadline = setTimeout(() => {
      console.error('Quit timed out for', expected);
      instance.process().kill('SIGKILL');
      process.exitCode = 1;
    }, 60000);
    try {
      await instance.close();
    } finally {
      clearTimeout(deadline);
    }
    console.log('Closed', expected);
  }
}
const installerSha256 = hash(candidate);
let binary;
try {
  downloadPrevious();
  await check(install(old, true), '0.0.37', true);
  const before = hash(doc);
  binary = install(candidate, false);
  await check(binary, version, false);
  assert.equal(hash(baseline), original);
  assert.equal(hash(doc), before);
  git('merge-base', '--is-ancestor', head, 'HEAD');
  writeFileSync(
    report,
    JSON.stringify({
      commit: process.env.GITHUB_SHA,
      platform,
      file,
      installerSha256,
      previous: digest,
      head,
      original,
      before,
      after: hash(doc),
      installedVersion: version,
      upgrade: true,
    }),
  );
} catch (error) {
  // Preserve an upgrade failure while still collecting independent crash evidence.
  console.error('Upgrade validation failed', error);
  process.exitCode = 1;
  binary ??= install(candidate, !existsSync(join(base, 'app')));
}
execFileSync(
  process.execPath,
  ['scripts/packaged-sync-check.mjs', binary, ...(release ? ['--release-probe'] : [])],
  {
    windowsHide: true,
    stdio: 'inherit',
    timeout: 900000,
    env: {
      ...process.env,
      NEXNOTE_CHECK_TRACE: join(process.env.RUNNER_TEMP, 'installed-sync.jsonl'),
      NEXNOTE_CHECK_INSTALLER: installerSha256,
    },
  },
);
