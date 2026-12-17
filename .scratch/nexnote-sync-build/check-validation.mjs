// Offline verifier for downloaded validation artifacts. No release credentials or publication.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
const [dir, sha] = process.argv.slice(2);
assert.match(sha, /^[a-f0-9]{40}$/);
const manifestPath = process.argv[4];
const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
assert.equal(manifest.run.head_sha, sha);
assert.equal(manifest.run.head_branch, 'codex/sync-validation');
assert.equal(manifest.run.status, 'completed');
assert.equal(manifest.jobs.length, 38);
const replacement = manifest.armRetry;
let failedJobs = manifest.jobs.filter((j) => j.conclusion !== 'success');
if (replacement) {
  // Only a cancelled, unassigned ARM job may be recovered by a separate
  // native ARM worker. Never override an actual test failure.
  assert.equal(failedJobs.length, 1);
  assert.equal(failedJobs[0].conclusion, 'cancelled');
  assert.match(failedJobs[0].name, /^smoke \(macos-15, --mac dmg --arm64/);
  assert.equal(replacement.cancelled.id, failedJobs[0].id);
  assert(!replacement.cancelled.runner_name && !replacement.cancelled.steps.length);
  assert.equal(replacement.run.head_branch, manifest.run.head_branch);
  assert.equal(replacement.run.conclusion, 'success');
  assert.equal(replacement.jobs.length, 1);
  assert.equal(replacement.jobs[0].conclusion, 'success');
  assert.match(replacement.jobs[0].name, /^smoke \(macos-26, --mac dmg --arm64/);
  assert.match(replacement.run.head_sha, /^[a-f0-9]{40}$/);
  assert.equal(execFileSync('git', ['diff', '--name-only', sha, replacement.run.head_sha],
    {encoding:'utf8'}).trim(), '.github/workflows/sync-validation.yml');
  failedJobs = [];
} else if (manifest.run.conclusion !== 'success' || failedJobs.length) process.exitCode = 1;
assert.equal(new Set(manifest.artifacts.map((a) => a.name)).size, 42);
assert(manifest.artifacts.every((a) => a.name.endsWith('-' +
  (replacement && a.name.includes('-macos-26-') ? replacement.run.head_sha : sha))));
const bindings = JSON.parse(
  execFileSync(
    'pwsh',
    [
      '-NonInteractive',
      '-NoProfile',
      '-File',
      join(import.meta.dirname, 'verify-archives.ps1'),
      dir,
      manifestPath,
    ],
    { encoding: 'utf8', windowsHide: true },
  ),
);
const read = (file) => {
  const raw = readFileSync(join(dir, file), 'utf8');
  assert.equal(hash(raw), bindings[file.replaceAll('\\', '/')], file);
  return raw;
};
const lines = (text) => text.trimEnd().split('\n').map(JSON.parse);
const hash = (text) => createHash('sha256').update(text).digest('hex');
const digest = /^[a-f0-9]{64}$/;
const same = ({ at, stage, ...state }) => state;
const stable = (row) => {
  assert.equal(row.status, '');
  assert.equal(row.unmerged, '');
  assert.deepEqual(row.markers, []);
  assert.equal(row.head, row.remote);
  assert.match(row.index, digest);
  assert.match(row.doc, digest);
};
const result = { commit: sha, purpose: 'internal-validation', matrix: {}, smoke: {} };
result.run = manifest.run;
if (replacement) result.armRetry = replacement;
result.failedJobs = failedJobs;
result.manifestSha256 = hash(readFileSync(manifestPath));
result.files = bindings;
for (const key of Object.keys(bindings)) {
  const raw = read(key);
  if (!key.endsWith('.jsonl') || !key.startsWith('sync-')) continue;
  const events = lines(raw);
  assert.equal(events.at(-1).stage, 'passed', key);
  assert(!events.some((e) => e.stage === 'failed'), key);
}
const ids = new Set();
function suite(os, group, name, n, check, minOrders = 0, seed = '20261215') {
  const folder =
    group === 'mixed'
      ? 'mixed-' + os + '-' + seed + '-' + sha
      : 'sync-' + os + '-' + group + '-' + sha;
  const files = readdirSync(join(dir, folder)).filter(
    (f) => f.startsWith(name + '-') && f.endsWith('.jsonl'),
  );
  assert.equal(files.length, 1, folder + ' ' + name);
  const raw = read(join(folder, files[0]));
  const rows = lines(raw),
    start = rows[0],
    end = rows.at(-1);
  assert.equal(start.platform, os.startsWith('windows') ? 'win32' : 'linux');
  assert.equal(start.seed, seed);
  assert.equal(start.stage, 'start');
  assert.equal(end.stage, 'passed');
  assert.equal(start.operationId, end.operationId);
  assert(!ids.has(start.operationId));
  ids.add(start.operationId);
  assert(!rows.some((e) => /fail|skip/.test(e.stage)));
  let index = 0,
    begin = 1;
  const orders = new Set();
  for (const [i, row] of rows.entries()) {
    if (row.stage !== 'verified') continue;
    if (row.i !== undefined) assert.equal(row.i, index % 100);
    const parts = rows.slice(begin, i);
    const get = (stage) => {
      const matches = parts.filter((e) => e.stage === stage && e.head);
      assert.equal(matches.length, 1, name + ' ' + stage + ' #' + index);
      return matches[0];
    };
    if (row.order) orders.add(row.order.join(','));
    check(row, get, parts, index, rows);
    index++;
    begin = i + 1;
  }
  assert.equal(index, n, name);
  assert(orders.size >= minOrders, name);
  return {
    runs: index,
    orders: orders.size,
    seed,
    operationId: start.operationId,
    sha256: hash(raw),
    git: start.git,
  };
}
for (const os of ['ubuntu-24.04', 'windows-2022']) {
  const m = (result.matrix[os] = {});
  const run = (group, name, ...args) => (m[name] = suite(os, group, name, ...args));
  let minOverlap = Infinity;
  const orders = [new Set(), new Set()];
  run(
    'desktop',
    'desktop-empty',
    200,
    (r, get, parts, i, rows) => {
      const paired = i >= 100;
      assert.equal(r.id, paired ? 'E9' : 'E0');
      orders[+paired].add(r.order.join(','));
      assert.equal(new Set(r.pids).size, paired ? 2 : 1);
      const snapshots = parts.filter((s) => s.stage === r.id + '-' + r.i);
      assert.equal(snapshots.length, paired ? 2 : 1);
      for (const [k, s] of snapshots.entries()) {
        stable(s);
        assert.deepEqual(same(s), same(rows[r.devices[k] + 1]));
        assert.equal(r.finishes[r.devices[k]], r.i + 1 + (paired && r.devices[k] === 0 ? 100 : 0));
      }
      if (paired)
        minOverlap = Math.min(
          minOverlap,
          Math.min(r.finishAt, r.peerEnd) - Math.max(r.startAt, r.peerStart),
        );
    },
    20,
  );
  assert(minOverlap > 0 && orders.every((set) => set.size >= 20));
  m.minOverlapMs = minOverlap;
  m.E0_E9_orders = orders.map((set) => set.size);
  run('desktop', 'isolation-drill', 1, (r, get) => {
    assert.equal(r.incidents, 0);
    assert.equal(get('still-isolated').head, get('isolated').head);
    assert.equal(get('recovered').head, get('healthy').head);
  });
  run(
    'paired',
    'paired-edits',
    100,
    (r, get, parts, i) => {
      assert.equal(r.trigger, i % 2 ? 'auto-sync' : 'sync');
      assert.equal(r.binary, i % 3 === 1);
      assert.equal(get('paused').head, get('before').head);
      const writer = get('pushed'),
        peer = get('integrated');
      stable(writer);
      stable(peer);
      assert.equal(writer.tracking, 'refs/remotes/origin/main');
      assert.equal(writer.refs, 'refs/heads/main ' + peer.head);
      assert.equal(get('fetched').upstream, peer.upstream);
      assert.equal(get('fetched').counts, '0\t1');
      assert.match(r.sha256, digest);
    },
    20,
  );
  run(
    'switch',
    'switch-load',
    100,
    (r, get, parts, i) => {
      assert.equal(r.point, ['fetch', 'push', 'integrate'][i % 3]);
      for (const key of ['head', 'index', 'doc'])
        assert.equal(get('peer-before')[key], get('peer-after')[key]);
      stable(get('after'));
      assert.equal(get('after').doc, r.doc);
    },
    20,
  );
  run(
    'edit',
    'edited-data',
    100,
    (r, get, parts, i) => {
      assert.equal(r.writes, i + 1);
      assert.equal(get('before').head, get('blocked').head);
      stable(get('after'));
      for (const key of ['draft', 'peer', 'binary']) assert.match(r[key], digest);
    },
    20,
  );
  for (const mode of ['merge', 'rebase'])
    run(
      'conflict',
      'conflict-rounds-' + mode,
      50,
      (r, get) => {
        assert.equal(r.mode, mode);
        assert.equal(r.replayed, 0);
        assert.match(r.edit, digest);
        assert.match(r.ref, /^refs\/nexnote\/recovery\//);
        assert.deepEqual(same(get('conflict')), same(get('frozen')));
        assert(get('conflict').unmerged);
        stable(get('synced'));
      },
      20,
    );
  for (const point of ['head', 'index', 'worktree', 'lease', 'root'])
    run('doctor', 'doctor-drift-' + point, 50, (r, get) => {
      assert.equal(r.point, point);
      assert.equal(r.code, { lease: 'LOCK_BLOCKED', root: 'ROOT_CHANGED' }[point] ?? 'STATE_DRIFT');
      assert.deepEqual(same(get('drift')), same(get('untouched')));
      if (point === 'root') assert.deepEqual(same(get('peer')), same(get('peer-untouched')));
    });
  for (const point of ['fetch', 'ff-after', 'push', 'write', 'lease'])
    run('exit', 'terminate-' + point, 50, (r, get, parts) => {
      assert.equal(r.point, point);
      if (point === 'lease') {
        assert(r.pid > 0);
        assert.deepEqual(same(get('before')), same(get('after')));
      } else {
        assert(parts.some((e) => e.stage === 'terminated' && e.pid > 0 && e.point === point));
        assert.equal(get('recovered').doc, r.doc);
        assert.match(r.doc, digest);
      }
    });
  m.mixed = [];
  for (let s = 20261215; s <= 20261224; s++)
    m.mixed.push(
      suite(
        os,
        'mixed',
        'mixed-events',
        100,
        (r, get, parts, i) => {
          assert.equal(r.detected, i + 1);
          for (const name of [
            'timer',
            'watcher',
            'online',
            'resume',
            'ipc',
            'confidence',
            'network',
            'switch',
          ])
            assert(r.order.includes(name));
          for (const side of ['left', 'right']) {
            stable(get(side));
            assert.equal(get(side).doc, r.expected);
          }
        },
        20,
        String(s),
      ),
    );
}

for (const [os, platform] of Object.entries({
  'windows-2022': 'win32-x64',
  [replacement ? 'macos-26' : 'macos-15']: 'darwin-arm64',
  'macos-15-intel': 'darwin-x64',
  'ubuntu-24.04': 'linux-x64',
})) {
  const candidate = os === 'macos-26' ? replacement.run.head_sha : sha;
  const folder = 'installed-' + os + '-' + candidate + '/';
  const report = JSON.parse(read(folder + 'upgrade.json'));
  const raw = read(folder + 'installed-sync.jsonl');
  const events = lines(raw);
  const [
    source,
    first,
    initial,
    kill,
    restart,
    recovered,
    switched,
    offline,
    retry,
    edit,
    alternate,
    verified,
  ] = events;
  assert.equal(report.commit, candidate);
  assert.equal(report.platform, platform);
  assert.equal(report.upgrade, true);
  assert.equal(report.before, report.after);
  for (const k of ['previous', 'original', 'before', 'installerSha256'])
    assert.match(report[k], digest);
  assert.equal(source.commit, candidate);
  assert.equal(source.installerSha256, report.installerSha256);
  assert.equal(source.platform + '-' + source.arch, platform);
  assert.deepEqual(
    events.map((e) => e.stage),
    'source launched initial terminated launched recovered switched disconnected reconnected timer-edit alternate verified'.split(
      ' ',
    ),
  );
  assert.equal(first.pid, kill.pid);
  assert.equal(kill.state, 'held');
  assert(kill.ownerMatches && restart.pid !== kill.pid);
  for (const { state } of [recovered, switched, retry, edit]) {
    assert.equal(state.runtime.phase, 'scheduled');
    assert.equal(state.usingSystemGit, false);
    assert.deepEqual(state.runtime.incidents, []);
    assert(!state.conflict && !state.rebaseInProgress);
    assert.equal(state.ahead + state.behind + state.runtime.queueDepth, 0);
  }
  assert(switched.delay > 270000 && switched.delay <= 300000);
  assert.equal(offline.state.runtime.code, 'NETWORK');
  assert.equal(offline.before, retry.before);
  assert.equal(retry.source, 'backoff-timer');
  assert(retry.at >= offline.state.runtime.dueAt);
  assert.notEqual(retry.before, retry.after);
  assert.equal(retry.after, edit.before);
  assert.equal(edit.after, alternate.after);
  assert.equal(alternate.source, 'injected-resume');
  assert(verified.cycles > 0);
  const smoke = read('smoke-' + os + '-' + candidate + '/results.json');
  const ui = JSON.parse(smoke);
  assert.equal(ui.candidateSha, candidate);
  assert.equal(ui.appVersion, report.installedVersion);
  assert.equal(ui.platform, source.platform);
  const failures = ui.checks.filter((c) => c.passed !== true).map((c) => c.name);
  assert(ui.checks.length >= 271);
  const performance = ui.checks.find((c) => c.detail?.includes('fps='));
  assert(performance);
  {
    const match = /fps=([\d.]+) wheels=(\d+) zoomed=true cachedEdges=(\d+)/.exec(
      performance.detail,
    );
    if (!match || Number(match[1]) < 30 || Number(match[2]) < 50 || Number(match[3]) < 2000) {
      assert(failures.includes(performance.name), 'inconsistent reported graph performance');
      process.exitCode = 1;
    }
  }
  result.smoke[os] = {
    ...report,
    installedTrace: hash(raw),
    uiTrace: hash(smoke),
    checks: ui.checks.length,
    failures,
    performance: performance.detail,
    firstPid: first.pid,
    restartPid: restart.pid,
    networkRetryMs: retry.at - offline.at,
  };
  if (failures.length) process.exitCode = 1;
}
result.outcome = process.exitCode ? 'failed' : 'passed';
console.log(JSON.stringify(result, null, 2));
