// Run against an unpacked or installed test binary in an isolated profile.
// Install playwright-core@1.56.1 in node_modules/.cache/nexnote-packaged-qa.
import { createTestRemote } from './sync-check-transport.mjs';
import { createRequire } from 'node:module';
const { _electron } = createRequire(import.meta.url)(
  '../node_modules/.cache/nexnote-packaged-qa/node_modules/playwright-core',
);
import {
  existsSync,
  mkdtempSync,
  realpathSync,
  writeFileSync,
  readFileSync,
  appendFileSync,
} from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { execFileSync } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
const home = realpathSync.native(mkdtempSync(join(tmpdir(), 'nexnote-p6-check-')));
const profile = join(home, 'profile'),
  root = join(home, 'a'),
  peer = join(home, 'b'),
  bare = join(home, 'remote.git');
const env = {
  ...process.env,
  HOME: home,
  USERPROFILE: home,
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_CONFIG_GLOBAL: join(home, 'gitconfig'),
  GIT_TERMINAL_PROMPT: '0',
  GIT_ALLOW_PROTOCOL: 'file:http',
  NO_PROXY: '127.0.0.1',
  no_proxy: '127.0.0.1',
};
delete env.ELECTRON_RUN_AS_NODE;
writeFileSync(
  env.GIT_CONFIG_GLOBAL,
  '[user]\n name = Lab\n email = lab@example.invalid\n[core]\n autocrlf = false\n',
);
const git = (cwd, ...args) =>
  execFileSync('git', args, {
    cwd,
    env,
    timeout: 20000,
    windowsHide: true,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trimEnd();
const sha = (data) => createHash('sha256').update(data).digest('hex');
const binary = resolve(process.argv[2]);
const trace = (stage, data = {}) => {
  const row = { at: Date.now(), stage, ...data };
  appendFileSync(
    process.env.NEXNOTE_CHECK_TRACE ?? join(home, 'events.jsonl'),
    JSON.stringify(row) + '\n',
  );
  console.log(JSON.stringify(row));
};
console.log(home);
trace('source', {
  installerSha256: process.env.NEXNOTE_CHECK_INSTALLER,
  binary: sha(readFileSync(binary)),
  platform: process.platform,
  arch: process.arch,
  commit: git(process.cwd(), 'rev-parse', 'HEAD'),
  version: git(home, '--version'),
});
git(home, 'init', '--bare', '-b', 'main', bare);
git(home, 'clone', bare, root);
writeFileSync(join(root, '.gitignore'), '.nexnote/\n');
writeFileSync(join(root, 'note.md'), 'seed\n');
git(root, 'add', '.gitignore', 'note.md');
git(root, 'commit', '-m', 'first');
git(root, 'push', '-u', 'origin', 'main');
git(home, 'clone', bare, peer);
let app, page, pid;
const invoke = async (channel, payload) => {
  const result = await page.evaluate(([c, p]) => window.nexnote.invoke(c, p), [channel, payload]);
  if (!result.ok) throw Error(channel + ' ' + JSON.stringify(result.error));
  return result.data;
};
async function start() {
  app = await _electron.launch({
    executablePath: binary,
    args: ['--user-data-dir=' + profile],
    env,
    timeout: 25000,
  });
  const dir = await app.evaluate(({ app }) => app.getPath('userData'));
  assert.equal(realpathSync.native(dir), profile);
  page = await app.firstWindow({ timeout: 20000 });
  page.setDefaultTimeout(45000);
  await page.waitForFunction(() => !!window.nexnote);
  await app.evaluate(
    ({ BrowserWindow }, background) => {
      for (const win of BrowserWindow.getAllWindows()) {
        if (!background) {
          win.minimize();
          continue;
        }
        win.setSkipTaskbar(true);
        // ready-to-show may fire after the preload has exposed the IPC bridge.
        win.on('show', () => win.hide());
        win.hide();
        if (win.isVisible()) throw Error('test window still visible');
      }
    },
    process.platform === 'win32' && process.argv.includes('--soak'),
  );
  pid = await app.evaluate(() => process.pid);
  if (process.argv.includes('--soak')) {
    const child = app.process();
    child.once('exit', (code, signal) =>
      console.error(JSON.stringify({ at: Date.now(), pid: child.pid, code, signal })),
    );
  }
  trace('launched', { pid });
}
const wake = () =>
  app.evaluate(({ powerMonitor }) => {
    powerMonitor.emit('resume');
  });
const status = () => invoke('git:getStatus');
let sampling = false,
  sampledAt = 0;
async function sample(force = false) {
  if (!sampling || (!force && Date.now() - sampledAt < 60000)) return;
  const state = await status();
  const stats = await app.evaluate(() => ({
    pid: process.pid,
    rss: process.memoryUsage().rss,
    uptime: process.uptime(),
    resources: process.getActiveResourcesInfo().length,
  }));
  assert.equal(stats.pid, pid);
  const handles =
    process.platform === 'win32'
      ? Number(
          execFileSync(
            'pwsh',
            [
              '-NoProfile',
              '-NonInteractive',
              '-Command',
              '(Get-Process -Id ' + pid + ').HandleCount',
            ],
            { windowsHide: true, timeout: 15000 },
          ),
        )
      : undefined;
  if (process.platform === 'win32') assert.ok(Number.isSafeInteger(handles) && handles > 0);
  sampledAt = Date.now();
  trace('sample', { ...stats, handles, state });
  assert.equal(state.runtime.incidents.length, 0);
  assert.notEqual(state.runtime.phase, 'blocked');
}
async function wait(predicate, timeout = 30000) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    await sample();
    if (await predicate()) return;
    await sleep(timeout > 30000 ? 5000 : 500);
  }
  trace('timeout', { state: await status() });
  throw Error('condition timed out');
}
const remote = await createTestRemote(home, env);
try {
  for (const clone of [root, peer]) git(clone, 'remote', 'set-url', 'origin', remote.url);
  await start();
  await wait(async () => (await invoke('vault:getState')).mode === 'onboarding');
  await invoke('vault:open', { path: root });
  trace('initial', { state: await status() });
  await invoke('fs:writeTextFile', { path: 'note.md', content: 'saved before crash\n' });
  // Block the next save on its preflight inside the lease. No app-side
  // test hook and no timer guesses: the first write has been acknowledged,
  // while the second has not yet created its write intent.
  const marker = join(home, 'held.json');
  await app.evaluate(
    (_, { root, marker }) => {
      const fs = process.getBuiltinModule('fs');
      const path = process.getBuiltinModule('path');
      const original = fs.promises.lstat;
      fs.promises.lstat = async function (file, ...args) {
        if (file === path.join(root, '.git')) {
          const dir = path.join(root, '.nexnote/sync-runtime');
          const lease = JSON.parse(fs.readFileSync(path.join(dir, 'lease.json'), 'utf8'));
          if (
            lease.state === 'held' &&
            lease.pid === process.pid &&
            !fs.existsSync(path.join(dir, 'write.json'))
          ) {
            fs.writeFileSync(marker, JSON.stringify(lease));
            return new Promise(() => {});
          }
        }
        return original.call(this, file, ...args);
      };
    },
    { root, marker },
  );
  const interrupted = invoke('fs:writeTextFile', {
    path: 'note.md',
    content: 'unacknowledged\n',
  }).catch(() => undefined);
  const deadline = Date.now() + 15000;
  while (!existsSync(marker) && Date.now() < deadline) await sleep(25);
  if (!existsSync(marker)) {
    app.process().kill('SIGKILL');
    throw Error('save did not reach lease preflight');
  }
  const held = JSON.parse(readFileSync(marker, 'utf8'));
  const closed = new Promise((r) => app.process().once('exit', r));
  process.kill(pid, 'SIGKILL');
  await closed;
  await interrupted;
  const lease = JSON.parse(readFileSync(join(root, '.nexnote/sync-runtime/lease.json'), 'utf8'));
  assert.equal(lease.state, 'held');
  assert.equal(lease.pid, pid);
  assert.equal(lease.ownerToken, held.ownerToken);
  assert.equal(lease.processStartedAt, held.processStartedAt);
  assert.equal(readFileSync(join(root, 'note.md'), 'utf8'), 'saved before crash\n');
  trace('terminated', { pid, state: lease.state, ownerMatches: lease.pid === pid });
  await start();
  await wait(async () => (await invoke('vault:getState')).vault?.root === root);
  await wake();
  await wait(
    async () =>
      (await status()).runtime?.phase === 'scheduled' &&
      git(bare, 'show', 'main:note.md') === 'saved before crash',
  );
  trace('recovered', { state: await status() });
  await invoke('vault:open', { path: peer });
  await wake();
  await wait(() => readFileSync(join(peer, 'note.md'), 'utf8') === 'saved before crash\n');
  await wait(async () => (await status()).runtime?.phase === 'scheduled');
  const initial = await status();
  assert.equal(initial.runtime.incidents.length, 0);
  assert.equal(initial.usingSystemGit, false);
  assert.equal(git(peer, 'rev-parse', 'HEAD'), git(root, 'rev-parse', 'HEAD'));
  const delay = initial.runtime.dueAt - Date.now();
  assert.ok(delay > 270000 && delay <= 300000);
  trace('switched', { state: initial, delay });
  const releaseProbe = process.argv.includes('--release-probe');
  assert(!releaseProbe || !process.argv.includes('--soak'));
  async function reconnect(target) {
    const rejected = remote.rejected();
    const before = git(bare, 'rev-parse', 'main');
    remote.setOffline(true);
    const content = readFileSync(join(target, 'note.md'), 'utf8') + 'outage ' + rejected + '\n';
    await invoke('fs:writeTextFile', { path: 'note.md', content });
    await wake();
    await wait(async () => (await status()).runtime.phase === 'backoff');
    const offline = await status();
    assert.equal(offline.runtime.code, 'NETWORK');
    assert.ok(remote.rejected() > rejected);
    assert.equal(git(bare, 'rev-parse', 'main'), before);
    trace('disconnected', { pid, before, state: offline, rejected: remote.rejected() });
    const retryIn = offline.runtime.dueAt - Date.now();
    assert.ok(retryIn > 270000 && retryIn <= 300000);
    remote.setOffline(false);
    if (releaseProbe) {
      // Exercise the app's real network poller and scheduler, leaving the
      // five-minute natural backoff timer to the full validation suite.
      await app.evaluate(async ({ net }) => {
        const original = net.isOnline;
        let polls = 0;
        try {
          net.isOnline = () => ++polls > 1;
          await new Promise((resolve) => setTimeout(resolve, 12000));
          if (polls < 2) throw Error('network poller did not run');
        } finally {
          net.isOnline = original;
        }
      });
    }
    await wait(
      async () =>
        (await status()).runtime.phase === 'scheduled' &&
        git(bare, 'show', 'main:note.md') === content.trimEnd(),
      365000,
    );
    if (!releaseProbe) assert.ok(Date.now() >= offline.runtime.dueAt);
    const after = git(bare, 'rev-parse', 'main');
    assert.equal(git(target, 'rev-parse', 'HEAD'), after);
    assert.equal(git(bare, 'rev-list', '--count', before + '..' + after), '1');
    trace('reconnected', {
      pid,
      before,
      after,
      content: sha(content),
      state: await status(),
      source: releaseProbe ? 'injected-online' : 'backoff-timer',
    });
  }
  const long = process.argv.includes('--soak');
  sampling = long;
  await sample(true);
  const begin = Date.now();
  await reconnect(peer);
  const idleRound = (n) => n % 8 !== 0;
  let i = 0;
  do {
    if (i && i % 32 === 0) await reconnect(peer);
    const stable = await status();
    const before = git(bare, 'rev-parse', 'main');
    const writer = Math.floor(i / 8) % 2 === 0 ? peer : root;
    const target = idleRound(i) ? (writer === peer ? root : peer) : writer;
    const other = target === root ? peer : root;
    let note = readFileSync(join(target, 'note.md'), 'utf8');
    const idle = idleRound(i);
    if (!idle) {
      note += 'cycle ' + i + '\n';
      await invoke('fs:writeTextFile', { path: 'note.md', content: note });
    }
    const start = Date.now();
    if (releaseProbe) await wake();
    await wait(async () => {
      const { runtime } = await status();
      assert.equal(runtime.incidents.length, 0);
      assert.notEqual(runtime.phase, 'blocked');
      if (runtime.phase !== 'scheduled' || runtime.lastSuccessAt <= stable.runtime.lastSuccessAt)
        return false;
      return git(bare, 'show', 'main:note.md') === note.trimEnd();
    }, 365000);
    const after = git(bare, 'rev-parse', 'main');
    assert.equal(git(target, 'rev-parse', 'HEAD'), after);
    assert.equal(git(target, 'status', '--porcelain'), '');
    assert.equal(git(target, 'rev-list', '--count', before + '..' + after), idle ? '0' : '1');
    const stats = await app.evaluate(() => ({
      rss: process.memoryUsage().rss,
      resources: process.getActiveResourcesInfo().length,
      uptime: process.uptime(),
    }));
    const state = await status();
    assert.equal(state.runtime.queueDepth, 0);
    assert.equal(state.runtime.oldestWaitMs, 0);
    trace(idle ? 'idle' : releaseProbe ? 'resume-edit' : 'timer-edit', {
      i,
      pid,
      before,
      after,
      wait: Date.now() - start,
      stats,
      state,
      content: sha(note),
    });
    if (!idle) {
      await invoke('vault:open', { path: other });
      await wake();
      await wait(
        async () =>
          (await status()).runtime?.phase === 'scheduled' &&
          git(other, 'rev-parse', 'HEAD') === after,
      );
      assert.equal(readFileSync(join(other, 'note.md'), 'utf8'), note);
      trace('alternate', { i, after, source: 'injected-resume' });
    }
    i++;
  } while (long && Date.now() - begin < 86400000);
  await sample(true);
  trace('verified', { elapsed: Date.now() - begin, cycles: i });
} finally {
  remote.close();
  await app?.close().catch(() => {});
}
