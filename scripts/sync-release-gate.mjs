import { createHash } from 'node:crypto';
import { openSync, closeSync, readSync, lstatSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { releasePlatforms } from './release-platforms.mjs';

export const repetitions = {
  E0: 100,
  E1: 100,
  E2: 100,
  E3: 100,
  E4: 100,
  E5: 250,
  E6: 100,
  E7: 100,
  'E8-fetch': 50,
  'E8-integrate': 50,
  'E8-push': 50,
  'E8-write': 50,
  'E8-lease': 50,
  E9: 100,
  E10: 50,
  E11: 50,
  E12: 50,
  mixed: 1000,
  upgrade: 1,
  observability: 1,
  network: 1,
  locks: 1,
  paths: 1,
  crlf: 1,
  watcher: 1,
};
export const fastRepetitions = {
  E0: 20,
  E1: 20,
  E2: 20,
  E3: 20,
  E4: 20,
  E5: 50,
  E6: 20,
  E7: 20,
  'E8-fetch': 10,
  'E8-integrate': 10,
  'E8-push': 10,
  'E8-write': 10,
  'E8-lease': 10,
  E9: 20,
  E10: 20,
  E11: 20,
  E12: 20,
  mixed: 20,
  upgrade: 1,
  observability: 1,
  network: 1,
  locks: 1,
  paths: 1,
  crlf: 1,
  watcher: 1,
};
export const profiles = {
  full: { repetitions, minOrders: 20 },
  release: { repetitions: fastRepetitions, minOrders: 10 },
};
export const platforms = ['windows-x64', 'macos-arm64', 'macos-x64', 'linux-x64'];
export const smokeSteps = [
  'install',
  'upgrade',
  'autoSync',
  'wake',
  'crash',
  'restart',
  'switchVault',
];
export const auditSteps = [
  'source',
  'registration',
  'package',
  'normal',
  'restart',
  'failureInjection',
  'isolation',
];
export const soakSteps = ['edit', 'idle', 'reconnect', 'wake', 'alternate'];
export const zeroMetrics = [
  'selfConflicts',
  'overlaps',
  'wrongVault',
  'emptyCommits',
  'contentLoss',
  'unsafeRecovery',
  'deadlocks',
  'lostRequests',
  'infiniteRetries',
  'legacyExecutions',
  'missingEvidence',
];
export const points = {
  E1: ['manual', 'timer'],
  E2: ['fetch', 'rebase', 'push'],
  E5: ['head', 'worktree', 'index', 'root', 'lease'],
  E6: ['merge', 'rebase'],
  E7: ['fetch', 'rebase', 'push'],
  E10: ['merge', 'rebase', 'text', 'binary'],
  E11: ['merge', 'rebase'],
  E12: ['text', 'binary'],
  mixed: ['timer', 'ipc', 'watcher', 'confidence', 'switch', 'network'],
};
export function traceDigest(rows) {
  return createHash('sha256').update(JSON.stringify(rows)).digest('hex');
}
const hex = /^[a-f0-9]{64}$/;
function requireEvidence(value, key) {
  if (!value) throw Error('sync evidence invalid: ' + key);
}
function text(value) {
  return typeof value === 'string' && value.trim().length > 0;
}
function proof(row, key, want, installerSha256) {
  requireEvidence(
    row?.status === 'passed' &&
      row.failed === 0 &&
      row.skipped === 0 &&
      Array.isArray(row.evidence) &&
      row.evidence.length > 0 &&
      row.sha256 === traceDigest(row.evidence) &&
      row.evidence.every(
        (event) =>
          event?.step === key &&
          event.status === 'passed' &&
          event.commit === want.commit &&
          event.channel === want.channel &&
          (!installerSha256 || event.installerSha256 === installerSha256) &&
          text(event.operationId) &&
          hex.test(event.snapshot),
      ),
    key,
  );
  for (const event of row.evidence) clean(event.metrics, key + '/' + event.operationId);
}
function clean(metrics, key) {
  for (const name of zeroMetrics) requireEvidence(metrics?.[name] === 0, key + '/' + name);
}
function checkEnvironment(row, platform, version) {
  requireEvidence(
    row?.platform === platform &&
      row.version === version &&
      text(row.os) &&
      text(row.git) &&
      text(row.entrypoint),
    platform,
  );
}
function hashPackage(path) {
  const stat = lstatSync(path);
  requireEvidence(stat.isFile() && stat.size > 0, 'empty or linked artifact');
  const fd = openSync(path, 'r');
  try {
    const hash = createHash('sha256'),
      buf = Buffer.allocUnsafe(1024 * 1024);
    let bytes;
    while ((bytes = readSync(fd, buf, 0, buf.length, null))) hash.update(buf.subarray(0, bytes));
    return hash.digest('hex');
  } finally {
    closeSync(fd);
  }
}
export function packageDigests(dir) {
  const files = readdirSync(dir)
    .filter((f) => /\.(?:dmg|zip|exe|AppImage|deb)$/i.test(f))
    .sort();
  requireEvidence(files.length > 0, 'no installers');
  return Object.fromEntries(files.map((f) => [f, hashPackage(join(dir, f))]));
}
export function validateSync(report, want, dir, profileName = 'full', digestsOverride = null) {
  const profile = profiles[profileName];
  requireEvidence(profile, 'profile');
  requireEvidence(
    report?.schemaVersion === 1 &&
      report.defaultAutoSync === true &&
      report.intervalSeconds === 300,
    'schema or defaults',
  );
  requireEvidence(
    profileName === 'full'
      ? report.profile === undefined || report.profile === 'full'
      : report.profile === profileName,
    'profile',
  );
  const version = want.tag.slice(1);
  const tag = /^v\d+\.\d+\.\d+(?:-(alpha|beta)\.\d+)?$/.exec(want.tag);
  requireEvidence(tag && (tag[1] ?? 'stable') === want.channel, 'tag channel');
  requireEvidence(
    report.version === version && report.commit === want.commit && report.channel === want.channel,
    'candidate',
  );
  const digests = digestsOverride ?? packageDigests(dir);
  requireEvidence(
    Object.keys(digests).length === Object.keys(report.packages ?? {}).length,
    'package count',
  );
  for (const [file, hash] of Object.entries(digests))
    requireEvidence(report.packages[file] === hash, file);
  const smokePlatforms = profileName === 'release' ? releasePlatforms(want.channel) : platforms;
  if (profileName === 'release' && want.channel === 'alpha') {
    requireEvidence(
      !Object.keys(digests).some((name) => /-mac-(?:arm64|x64)\./.test(name)),
      'unexpected macOS installer in Alpha',
    );
    requireEvidence(
      report.matrix?.['windows-x64'] && report.matrix['linux-x64'],
      'Alpha Windows and Linux sync matrix',
    );
  }
  requireEvidence(
    Object.keys(report.smoke ?? {}).every((platform) => smokePlatforms.includes(platform)),
    'unexpected smoke platform',
  );
  const byPlatform = {};
  for (const platform of smokePlatforms) {
    const smoke = report.smoke?.[platform];
    checkEnvironment(smoke, platform, version);
    const suffix = {
      'windows-x64': '-win-x64.exe',
      'linux-x64': '-linux-x86_64.AppImage',
      'macos-arm64': '-mac-arm64.dmg',
      'macos-x64': '-mac-x64.dmg',
    }[platform];
    const installer = 'NexNote-' + version + suffix;
    requireEvidence(
      digests[installer] &&
        smoke.installer === installer &&
        smoke.installerSha256 === digests[installer],
      installer,
    );
    byPlatform[platform] = digests[installer];
    for (const step of smokeSteps) {
      const result = smoke.steps?.[step];
      proof(result, platform + '/' + step, want, smoke.installerSha256);
      requireEvidence(
        hex.test(result.before) && hex.test(result.after) && result.contentVerified === true,
        step,
      );
    }
  }
  const matrix = report.matrix ?? {};
  requireEvidence(
    matrix['windows-x64'] && platforms.slice(1).some((p) => matrix[p]),
    'Windows / POSIX',
  );
  for (const [platform, row] of Object.entries(matrix)) {
    checkEnvironment(row, platform, version);
    requireEvidence(
      platforms.includes(platform) && row.installerSha256 === byPlatform[platform],
      platform,
    );
    for (const [id, min] of Object.entries(profile.repetitions)) {
      const scenario = row.scenarios?.[id];
      proof(scenario, platform + '/matrix/' + id, want, row.installerSha256);
      requireEvidence(
        Number.isSafeInteger(scenario.runs) &&
          scenario.runs >= min &&
          scenario.passed === scenario.runs &&
          scenario.required === min &&
          text(scenario.seed) &&
          text(scenario.injection) &&
          scenario.contentVerified === scenario.runs &&
          scenario.recoveryVerified === scenario.runs,
        id,
      );
      const traces = scenario.evidence;
      requireEvidence(
        traces.length === scenario.runs &&
          new Set(traces.map((e) => e.operationId)).size === scenario.runs &&
          traces.every(
            (e) =>
              text(e.seed) &&
              !e.seed.includes(',') &&
              e.recovered === true &&
              e.contentVerified === true &&
              text(e.order) &&
              text(e.injection) &&
              e.installerSha256 === row.installerSha256,
          ),
        id + '/traces',
      );
      requireEvidence(
        scenario.seed === [...new Set(traces.map((e) => e.seed))].sort().join(',') &&
          scenario.injection === [...new Set(traces.map((e) => e.injection))].sort().join(',') &&
          scenario.orders === new Set(traces.map((e) => e.order)).size,
        id + '/counts',
      );
      const pointMinimum =
        id === 'E5' || id === 'E6'
          ? Math.max(1, Math.floor(scenario.runs / (points[id]?.length ?? 1)))
          : 1;
      for (const point of points[id] ?? [id])
        requireEvidence(
          traces.filter((e) => e.injection === point).length >= pointMinimum,
          id + '/' + point,
        );
      if (['E0', 'E1', 'E2', 'E3', 'E4', 'E7', 'E9'].includes(id))
        requireEvidence(
          Number.isSafeInteger(scenario.orders) &&
            scenario.orders >= profile.minOrders &&
            scenario.orders <= scenario.runs,
          id + '/orders',
        );
      clean(scenario.metrics, id);
    }
  }
  for (const step of auditSteps) proof(report.audit?.[step], step, want);
  const soak = report.soak;
  // Only an explicit opt-out is valid. A submitted investigation still has
  // to satisfy all of the continuous-run and resource checks below.
  if (soak?.mode === 'on-demand' && soak.status === 'not-requested') {
    requireEvidence(Object.keys(soak).length === 2, 'unexpected soak evidence');
    return;
  }
  proof(soak, 'soak', want, soak?.installerSha256);
  clean(soak.metrics, 'soak');
  requireEvidence(
    platforms.includes(soak.platform) &&
      byPlatform[soak.platform] === soak.installerSha256 &&
      soak.continuous === true &&
      soak.resourceLeak === false &&
      soak.queueDepth === 0 &&
      soak.converged === true,
    'soak recovery',
  );
  requireEvidence(
    Number.isSafeInteger(soak.start) &&
      Number.isSafeInteger(soak.end) &&
      soak.start > 0 &&
      soak.end <= Date.now() &&
      soak.end - soak.start >= 86400000,
    '24h',
  );
  const samples = soak.evidence;
  const first = samples[0];
  requireEvidence(
    first.at === soak.start && samples.at(-1).at === soak.end && samples.at(-1).queueDepth === 0,
    'soak bounds',
  );
  for (const [i, sample] of samples.entries()) {
    const previous = samples[i - 1];
    requireEvidence(
      Number.isSafeInteger(sample.at) &&
        Number.isSafeInteger(sample.pid) &&
        sample.pid > 0 &&
        sample.pid === first.pid &&
        Number.isFinite(sample.uptime) &&
        sample.uptime >= 0 &&
        Number.isSafeInteger(sample.rss) &&
        sample.rss > 0 &&
        [sample.handles, sample.queueDepth, sample.oldestWaitMs].every(
          (n) => Number.isSafeInteger(n) && n >= 0,
        ) &&
        (!previous ||
          (sample.at > previous.at &&
            sample.at - previous.at <= 600000 &&
            sample.uptime > previous.uptime)),
      'soak sample ' + i,
    );
  }
  for (const step of soakSteps)
    proof(soak.steps?.[step], 'soak/' + step, want, soak.installerSha256);
}
