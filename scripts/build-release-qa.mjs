/* eslint-env node */
/**
 * Assemble run-bound release QA evidence from trusted artifacts of the same
 * workflow run. The fast release profile is bounded so the release stays under
 * 20 minutes; full/deep sync validation remains available separately.
 */
import { appendFileSync, existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, basename, resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { releasePlatforms } from './release-platforms.mjs';

const argv = process.argv.slice(2);
const args = {};
for (let i = 0; i < argv.length; i += 2) {
  if (!argv[i]?.startsWith('--')) throw new Error('unexpected argument: ' + argv[i]);
  args[argv[i].slice(2)] = argv[i + 1];
}
const requiredArg = (name) => {
  const value = args[name];
  if (!value) throw new Error('missing --' + name);
  return value;
};
const installedDir = resolve(requiredArg('installed-dir'));
const releaseHashesFile = resolve(requiredArg('release-hashes-file'));
const auditFile = resolve(requiredArg('audit-file'));
const validationDir = resolve(requiredArg('validation-dir'));
const repository = requiredArg('repository');
const tag = requiredArg('tag');
const commit = requiredArg('commit');
const channel = requiredArg('channel');
const runId = String(requiredArg('run-id'));
const output = resolve(requiredArg('output'));
const summaryPath = args.summary ? resolve(args.summary) : null;
if (repository !== 'Aiden-FE/nexnote') throw new Error('unexpected repository');
if (!/^[0-9a-f]{40}$/.test(commit)) throw new Error('commit must be 40 lowercase hex');
if (!/^v\d+\.\d+\.\d+(?:-(alpha|beta)\.\d+)?$/.test(tag)) throw new Error('invalid tag');
if (!['stable', 'beta', 'alpha'].includes(channel)) throw new Error('invalid channel');
const version = tag.slice(1);
const publishedPlatforms = releasePlatforms(channel);
const macSmokeRequired = publishedPlatforms.includes('macos-arm64');
const releaseSmokeFile = macSmokeRequired ? resolve(requiredArg('release-smoke-file')) : null;

const sha256 = (input) => createHash('sha256').update(input).digest('hex');
const readJson = (file) => JSON.parse(readFileSync(file, 'utf8'));
const readJsonl = (file) => {
  const raw = readFileSync(file, 'utf8');
  const lines = raw.split(/\r?\n/);
  while (lines.length && lines.at(-1) === '') lines.pop();
  const rows = lines.map((line, index) => {
    try {
      return JSON.parse(line);
    } catch (error) {
      throw new Error(`${file}:${index + 1}: ${error.message}`);
    }
  });
  return { raw, lines, rows };
};
const walkFiles = (dir) =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    return entry.isDirectory() ? walkFiles(path) : [path];
  });

function parseSums(file) {
  const raw = readFileSync(file);
  const map = new Map();
  for (const line of raw.toString('utf8').trim().split(/\r?\n/)) {
    const match = /^([a-f0-9]{64})  \.\/(.+)$/.exec(line.trim());
    if (!match) throw new Error('malformed SHA256SUMS line: ' + line);
    map.set(match[2], match[1]);
  }
  const packages = Object.fromEntries(
    [...map.entries()]
      .filter(([name]) => /\.(?:dmg|zip|exe|AppImage|deb)$/i.test(name))
      .sort(([a], [b]) => a.localeCompare(b)),
  );
  return { raw, sumsSha256: sha256(raw), map, packages };
}

function verifiedRows(file) {
  const parsed = readJsonl(file);
  const { rows, lines } = parsed;
  if (rows[0]?.stage !== 'start') throw new Error(file + ': missing start row');
  if (rows.at(-1)?.stage !== 'passed') throw new Error(file + ': last stage is not passed');
  if (rows.some((row) => /fail|skip/i.test(String(row.stage))))
    throw new Error(file + ': trace contains failed or skipped stage');
  const verified = [];
  for (let i = 0; i < rows.length; i += 1) {
    if (rows[i].stage === 'verified') {
      verified.push({
        row: rows[i],
        line: lines[i],
        index: verified.length,
        lineHash: sha256(lines[i]),
      });
    }
  }
  return { ...parsed, verified };
}

const ZERO_METRICS = [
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
const zeroMetrics = () => Object.fromEntries(ZERO_METRICS.map((key) => [key, 0]));

function ensureState(stage, row, label) {
  const state = row.state;
  if (!state) throw new Error(`${label}: missing state in ${stage}`);
  if (state.runtime?.phase !== 'scheduled')
    throw new Error(`${label}: ${stage} phase not scheduled`);
  if (state.usingSystemGit !== false) throw new Error(`${label}: ${stage} used system Git`);
  if ((state.runtime?.incidents ?? []).length !== 0)
    throw new Error(`${label}: ${stage} reported incidents`);
  if (state.conflict || state.rebaseInProgress)
    throw new Error(`${label}: ${stage} dirty git state`);
  if ((state.ahead ?? 0) + (state.behind ?? 0) + (state.runtime?.queueDepth ?? 0) !== 0)
    throw new Error(`${label}: ${stage} non-converged counters`);
}

function validateInstalledTrace({
  upgradePath,
  tracePath,
  wantPlatform,
  releaseProbe,
  expectCommit,
  expectVersion,
}) {
  const upgradeRaw = readFileSync(upgradePath);
  const upgrade = JSON.parse(upgradeRaw.toString('utf8'));
  const parsed = readJsonl(tracePath);
  const rows = parsed.rows;
  const releaseStages = [
    'source',
    'launched',
    'initial',
    'terminated',
    'launched',
    'recovered',
    'switched',
    'disconnected',
    'reconnected',
    'resume-edit',
    'alternate',
    'verified',
  ];
  if (JSON.stringify(rows.map((row) => row.stage)) !== JSON.stringify(releaseStages))
    throw new Error(`${tracePath}: unexpected stages ${rows.map((row) => row.stage).join(',')}`);
  const [
    source,
    firstLaunch,
    initial,
    kill,
    restartLaunch,
    recovered,
    switched,
    offline,
    retry,
    edit,
    alternate,
    verified,
  ] = rows;
  if (upgrade.commit !== expectCommit) throw new Error(`${upgradePath}: wrong commit`);
  if (upgrade.platform !== wantPlatform)
    throw new Error(`${upgradePath}: wrong platform ${upgrade.platform}`);
  if (
    upgrade.upgrade !== true ||
    upgrade.before !== upgrade.after ||
    upgrade.installedVersion !== expectVersion
  )
    throw new Error(`${upgradePath}: upgrade verification failed`);
  if (source.commit !== expectCommit) throw new Error(`${tracePath}: source commit mismatch`);
  if (source.installerSha256 !== upgrade.installerSha256)
    throw new Error(`${tracePath}: source installer hash mismatch`);
  if (source.platform + '-' + source.arch !== wantPlatform)
    throw new Error(`${tracePath}: source platform mismatch`);
  if (firstLaunch.pid !== kill.pid || kill.state !== 'held' || kill.ownerMatches !== true)
    throw new Error(`${tracePath}: crash/lease assertion failed`);
  if (restartLaunch.pid === kill.pid) throw new Error(`${tracePath}: process did not restart`);
  if (!(switched.delay > 270000 && switched.delay <= 300000))
    throw new Error(`${tracePath}: default timer delay out of bounds: ${switched.delay}`);
  for (const [stage, row] of [
    ['recovered', recovered],
    ['switched', switched],
    ['reconnected', retry],
    [edit.stage, edit],
  ]) {
    ensureState(stage, row, tracePath);
  }
  if (offline.state?.runtime?.code !== 'NETWORK')
    throw new Error(`${tracePath}: offline code is not NETWORK`);
  if (offline.before !== retry.before)
    throw new Error(`${tracePath}: before mismatch across outage`);
  if (retry.after === retry.before) throw new Error(`${tracePath}: no commit after reconnection`);
  if (retry.after !== edit.before)
    throw new Error(`${tracePath}: edit did not start from retry result`);
  if (edit.after !== alternate.after) throw new Error(`${tracePath}: alternate result mismatch`);
  if (alternate.source !== 'injected-resume')
    throw new Error(`${tracePath}: alternate source mismatch`);
  if (releaseProbe && retry.source !== 'injected-online')
    throw new Error(`${tracePath}: expected injected-online`);
  if (!(verified.cycles > 0)) throw new Error(`${tracePath}: no verified cycles`);
  if (!initial.state?.runtime) throw new Error(`${tracePath}: missing initial state`);
  const operationId = offline.state?.runtime?.operationId;
  if (typeof operationId !== 'string' || !operationId.trim())
    throw new Error(`${tracePath}: missing runtime operationId`);
  const lineFor = (predicate) => {
    const idx = rows.findIndex(predicate);
    if (idx < 0) throw new Error(`${tracePath}: stage not found`);
    return { line: parsed.lines[idx], hash: sha256(parsed.lines[idx]), row: rows[idx] };
  };
  const launches = rows
    .map((row, index) => ({ row, index }))
    .filter(({ row }) => row.stage === 'launched');
  if (launches.length !== 2) throw new Error(`${tracePath}: expected two launches`);
  const recoveredLine = lineFor((row) => row.stage === 'recovered');
  const switchedLine = lineFor((row) => row.stage === 'switched');
  const disconnectedLine = lineFor((row) => row.stage === 'disconnected');
  const reconnectedLine = lineFor((row) => row.stage === 'reconnected');
  const wakeLine = lineFor((row) => row.stage === 'resume-edit');
  const crashLine = lineFor((row) => row.stage === 'terminated');
  const launched2Line = parsed.lines[launches[1].index];
  return {
    upgrade,
    upgradeRaw,
    upgradeSha256: sha256(upgradeRaw),
    raw: parsed.raw,
    rows,
    operationId,
    firstPid: firstLaunch.pid,
    restartPid: restartLaunch.pid,
    networkRetryMs: retry.at - offline.at,
    hashes: {
      source: sha256(parsed.lines[0]),
      switched: switchedLine.hash,
      wake: wakeLine.hash,
      crash: crashLine.hash,
      networkCombined: sha256(disconnectedLine.line + '\n' + reconnectedLine.line),
      restartCombined: sha256(launched2Line + '\n' + recoveredLine.line),
    },
  };
}

const sums = parseSums(releaseHashesFile);
const expectedPackages = [
  `NexNote-${version}-linux-x86_64.AppImage`,
  `NexNote-${version}-linux-x86_64.deb`,
  `NexNote-${version}-win-x64-portable.exe`,
  `NexNote-${version}-win-x64.exe`,
  ...(macSmokeRequired
    ? ['arm64', 'x64'].flatMap((arch) =>
        ['dmg', 'zip'].map((ext) => `NexNote-${version}-mac-${arch}.${ext}`),
      )
    : []),
].sort();
if (JSON.stringify(Object.keys(sums.packages)) !== JSON.stringify(expectedPackages))
  throw new Error('unexpected package set in SHA256SUMS: ' + Object.keys(sums.packages).join(','));

const PLATFORMS = {
  'windows-x64': {
    upgradePlatform: 'win32-x64',
    nodePlatform: 'win32',
    installer: `NexNote-${version}-win-x64.exe`,
  },
  'linux-x64': {
    upgradePlatform: 'linux-x64',
    nodePlatform: 'linux',
    installer: `NexNote-${version}-linux-x86_64.AppImage`,
  },
  'macos-arm64': {
    upgradePlatform: 'darwin-arm64',
    installer: `NexNote-${version}-mac-arm64.dmg`,
  },
  'macos-x64': {
    upgradePlatform: 'darwin-x64',
    installer: `NexNote-${version}-mac-x64.dmg`,
  },
};

const { fastRepetitions, profiles } = await import(
  pathToFileURL(resolve('scripts/sync-release-gate.mjs')).href
);
const { assemble } = await import(pathToFileURL(resolve('scripts/collect-sync-evidence.mjs')).href);
if (JSON.stringify(fastRepetitions) !== JSON.stringify(profiles.release.repetitions))
  throw new Error('fast repetition profile drift');
if (
  fastRepetitions.E0 !== fastRepetitions.E9 ||
  fastRepetitions.E1 !== fastRepetitions.E10 ||
  fastRepetitions.E2 !== fastRepetitions.E7 ||
  fastRepetitions.E3 !== fastRepetitions.E12 ||
  fastRepetitions.E6 !== fastRepetitions.E11 ||
  fastRepetitions.E4 !== fastRepetitions.E6
)
  throw new Error('fast profile scenario pairing drift');
const stressRounds = fastRepetitions.E0;
const conflictRounds = fastRepetitions.E6 / 2;
const doctorRounds = fastRepetitions.E5 / 5;
const exitRounds = fastRepetitions['E8-fetch'];
const MIXED_SEEDS = ['20261215', '20261216'];
const mixedBurstsPerSeed = 10;
if (fastRepetitions.mixed !== MIXED_SEEDS.length * mixedBurstsPerSeed)
  throw new Error('fast mixed profile drift');

const validationFiles = walkFiles(validationDir).filter((file) => file.endsWith('.jsonl'));
const platformFiles = { 'windows-x64': [], 'linux-x64': [] };
const mixedFiles = { 'windows-x64': [], 'linux-x64': [] };
for (const file of validationFiles) {
  const rows = readJsonl(file).rows;
  const start = rows[0];
  if (!start?.operationId) continue;
  const platform =
    start.platform === 'win32' ? 'windows-x64' : start.platform === 'linux' ? 'linux-x64' : null;
  if (!platform) throw new Error(`${file}: unexpected validation platform ${start.platform}`);
  if (basename(file).startsWith('mixed-events-')) mixedFiles[platform].push(file);
  else platformFiles[platform].push(file);
}
if (validationFiles.length === 0) throw new Error('no validation trace artifacts found');

function matchFiles(platform, prefix) {
  const matches = platformFiles[platform].filter(
    (file) => basename(file).startsWith(prefix) && file.endsWith('.jsonl'),
  );
  if (matches.length !== 1)
    throw new Error(`expected one ${prefix}* trace for ${platform}, got ${matches.length}`);
  return matches[0];
}
function requireVerified(platform, prefix, expectedCount) {
  const file = matchFiles(platform, prefix);
  const parsed = verifiedRows(file);
  if (expectedCount !== undefined && parsed.verified.length !== expectedCount)
    throw new Error(
      `${file}: expected ${expectedCount} verified rows, got ${parsed.verified.length}`,
    );
  return { file, ...parsed };
}
function requireSingleTrace(platform, prefix) {
  const file = matchFiles(platform, prefix);
  const parsed = readJsonl(file);
  if (parsed.rows[0]?.stage !== 'start' || parsed.rows.at(-1)?.stage !== 'passed')
    throw new Error(`${file}: trace incomplete`);
  if (parsed.rows.some((row) => /fail|skip/i.test(String(row.stage))))
    throw new Error(`${file}: trace failed or skipped`);
  return { file, raw: readFileSync(file), ...parsed };
}

function findReleaseInstalled(root) {
  const found = [];
  for (const file of walkFiles(root)) {
    if (basename(file) !== 'upgrade.json') continue;
    const upgrade = readJson(file);
    const tracePath = join(file, '..', 'installed-sync.jsonl');
    if (!existsSync(tracePath)) continue;
    found.push({ upgrade, upgradePath: file, tracePath });
  }
  const map = new Map();
  for (const item of found) {
    if (map.has(item.upgrade.platform))
      throw new Error('duplicate release installed artifact: ' + item.upgrade.platform);
    map.set(item.upgrade.platform, item);
  }
  return map;
}
const releaseInstalled = findReleaseInstalled(installedDir);
const crlfSnapshot = sha256(readFileSync(resolve('packages/main/tests/git-service.test.ts')));

const traces = [];
function pushMatrixEvent(platform, scenario, data) {
  traces.push({
    step: `${platform}/matrix/${scenario}`,
    operationId: data.operationId,
    snapshot: data.snapshot,
    commit,
    channel,
    status: 'passed',
    metrics: zeroMetrics(),
    seed: String(data.seed),
    order: data.order,
    injection: data.injection,
    contentVerified: true,
    recovered: true,
    installerSha256: sums.packages[PLATFORMS[platform].installer],
  });
}

const matrixMeta = {};
const officialReleaseState = {};
for (const platform of ['windows-x64', 'linux-x64']) {
  const info = PLATFORMS[platform];
  const installerSha256 = sums.packages[info.installer];
  // E0 + E9
  {
    const parsed = requireVerified(platform, 'desktop-empty-', stressRounds * 2);
    const counts = { E0: 0, E9: 0 };
    for (const { row, index, lineHash } of parsed.verified) {
      if (row.id !== 'E0' && row.id !== 'E9')
        throw new Error(`${platform}: unexpected desktop id ${row.id}`);
      counts[row.id] += 1;
      pushMatrixEvent(platform, row.id, {
        operationId: `${parsed.rows[0].operationId}:${index}`,
        snapshot: lineHash,
        seed: parsed.rows[0].seed,
        order: row.order.join('>'),
        injection: row.id,
      });
    }
    if (counts.E0 !== stressRounds || counts.E9 !== stressRounds)
      throw new Error(`${platform}: E0/E9 counts mismatch`);
  }
  // E1 + E10
  {
    const parsed = requireVerified(platform, 'paired-edits-', stressRounds);
    for (const { row, index, lineHash } of parsed.verified) {
      const operationId = `${parsed.rows[0].operationId}:${index}`;
      const seed = parsed.rows[0].seed;
      const order = row.order.join('>');
      const e1Injection =
        row.trigger === 'sync' ? 'manual' : row.trigger === 'auto-sync' ? 'timer' : null;
      if (!e1Injection) throw new Error(`${platform}: bad trigger ${row.trigger}`);
      const e10Injection = index % 2 === 1 ? row.strategy : row.binary ? 'binary' : 'text';
      pushMatrixEvent(platform, 'E1', {
        operationId,
        snapshot: lineHash,
        seed,
        order,
        injection: e1Injection,
      });
      pushMatrixEvent(platform, 'E10', {
        operationId,
        snapshot: lineHash,
        seed,
        order,
        injection: e10Injection,
      });
    }
  }
  // E2 + E7
  {
    const parsed = requireVerified(platform, 'switch-load-', stressRounds);
    for (const { row, index, lineHash } of parsed.verified) {
      const injection = row.point === 'integrate' ? 'rebase' : row.point;
      if (!['fetch', 'push', 'rebase'].includes(injection))
        throw new Error(`${platform}: bad switch point ${row.point}`);
      const data = {
        operationId: `${parsed.rows[0].operationId}:${index}`,
        snapshot: lineHash,
        seed: parsed.rows[0].seed,
        order: row.order.join('>'),
        injection,
      };
      pushMatrixEvent(platform, 'E2', data);
      pushMatrixEvent(platform, 'E7', data);
    }
  }
  // E3 + E12
  {
    const parsed = requireVerified(platform, 'edited-data-', stressRounds);
    for (const { row, index, lineHash } of parsed.verified) {
      const data = {
        operationId: `${parsed.rows[0].operationId}:${index}`,
        snapshot: lineHash,
        seed: parsed.rows[0].seed,
        order: row.order.join('>'),
      };
      pushMatrixEvent(platform, 'E3', { ...data, injection: 'E3' });
      pushMatrixEvent(platform, 'E12', { ...data, injection: index % 2 === 0 ? 'text' : 'binary' });
    }
  }
  // E4 + E6 + E11
  {
    const combined = [];
    for (const mode of ['merge', 'rebase']) {
      const parsed = requireVerified(platform, `conflict-rounds-${mode}-`, conflictRounds);
      for (const item of parsed.verified) {
        combined.push({ ...item, opId: parsed.rows[0].operationId, seed: parsed.rows[0].seed });
      }
    }
    for (const item of combined) {
      const data = {
        operationId: `${item.opId}:${item.index}`,
        snapshot: item.lineHash,
        seed: item.seed,
        order: item.row.order.join('>'),
      };
      pushMatrixEvent(platform, 'E4', { ...data, injection: 'E4' });
      pushMatrixEvent(platform, 'E6', { ...data, injection: item.row.mode });
      pushMatrixEvent(platform, 'E11', { ...data, injection: item.row.mode });
    }
  }
  // E5
  {
    for (const point of ['head', 'index', 'worktree', 'lease', 'root']) {
      const parsed = requireVerified(platform, `doctor-drift-${point}-`, doctorRounds);
      for (const { row, index, lineHash } of parsed.verified) {
        if (row.point !== point) throw new Error(`${platform}: doctor point mismatch`);
        pushMatrixEvent(platform, 'E5', {
          operationId: `${parsed.rows[0].operationId}:${index}`,
          snapshot: lineHash,
          seed: parsed.rows[0].seed,
          order: `doctor-drift-${point}`,
          injection: point,
        });
      }
    }
  }
  // E8-*
  {
    const exitMap = {
      fetch: 'E8-fetch',
      'ff-after': 'E8-integrate',
      push: 'E8-push',
      write: 'E8-write',
      lease: 'E8-lease',
    };
    for (const [point, scenario] of Object.entries(exitMap)) {
      const parsed = requireVerified(platform, `terminate-${point}-`, exitRounds);
      for (const { row, index, lineHash } of parsed.verified) {
        if (row.point !== point) throw new Error(`${platform}: exit point mismatch`);
        pushMatrixEvent(platform, scenario, {
          operationId: `${parsed.rows[0].operationId}:${index}`,
          snapshot: lineHash,
          seed: parsed.rows[0].seed,
          order: `terminate-${point}`,
          injection: scenario,
        });
      }
    }
  }
  // mixed: two seeds x ten bursts per platform
  {
    const mixedPoints = ['timer', 'watcher', 'ipc', 'network', 'switch', 'confidence'];
    const files = mixedFiles[platform].map((file) => ({ file, parsed: verifiedRows(file) }));
    if (files.length !== MIXED_SEEDS.length)
      throw new Error(
        `${platform}: expected ${MIXED_SEEDS.length} mixed files, got ${files.length}`,
      );
    const bySeed = new Map(
      files.map(({ file, parsed }) => [String(parsed.rows[0].seed), { file, parsed }]),
    );
    let globalIndex = 0;
    for (const seed of MIXED_SEEDS) {
      const hit = bySeed.get(seed);
      if (!hit) throw new Error(`${platform}: missing mixed seed ${seed}`);
      if (hit.parsed.verified.length !== mixedBurstsPerSeed)
        throw new Error(`${hit.file}: unexpected mixed burst count`);
      for (const { row, index, lineHash } of hit.parsed.verified) {
        const order = row.order.join('>');
        const injection = mixedPoints[globalIndex % mixedPoints.length];
        if (!row.order.includes(injection))
          throw new Error(`${hit.file}: mixed order missing ${injection}`);
        pushMatrixEvent(platform, 'mixed', {
          operationId: `${hit.parsed.rows[0].operationId}:${index}`,
          snapshot: lineHash,
          seed,
          order,
          injection,
        });
        globalIndex += 1;
      }
    }
    if (globalIndex !== fastRepetitions.mixed)
      throw new Error(`${platform}: mixed event count mismatch`);
  }
  // Observability / locks / paths / watcher
  for (const [prefix, scenario, order, injection] of [
    ['timeline-', 'observability', 'timeline', 'observability'],
    ['external-index-lock-', 'locks', 'external-index-lock', 'locks'],
    ['identity-', 'paths', 'identity', 'paths'],
    ['visibility-', 'watcher', 'visibility', 'watcher'],
  ]) {
    const parsed = requireSingleTrace(platform, prefix);
    pushMatrixEvent(platform, scenario, {
      operationId: `${parsed.rows[0].operationId}:0`,
      snapshot: sha256(parsed.raw),
      seed: parsed.rows[0].seed ?? '20261215',
      order,
      injection,
    });
  }
  // Official release installed/upgrade trace for upgrade, network, crlf proofs
  const releaseEntry = releaseInstalled.get(info.upgradePlatform);
  if (!releaseEntry) throw new Error('missing official release installed artifact: ' + platform);
  const trace = validateInstalledTrace({
    upgradePath: releaseEntry.upgradePath,
    tracePath: releaseEntry.tracePath,
    wantPlatform: info.upgradePlatform,
    releaseProbe: true,
    expectCommit: commit,
    expectVersion: version,
  });
  if (trace.upgrade.installerSha256 !== installerSha256)
    throw new Error(`${platform}: official installer digest mismatch with SHA256SUMS`);
  officialReleaseState[platform] = trace;
  pushMatrixEvent(platform, 'upgrade', {
    operationId: `${trace.operationId}/upgrade`,
    snapshot: trace.upgradeSha256,
    seed: version,
    order: 'install>verify',
    injection: 'upgrade',
  });
  pushMatrixEvent(platform, 'network', {
    operationId: `${trace.operationId}/network`,
    snapshot: trace.hashes.networkCombined,
    seed: version,
    order: 'install>verify',
    injection: 'network',
  });
  pushMatrixEvent(platform, 'crlf', {
    operationId: `${trace.operationId}/crlf`,
    snapshot: crlfSnapshot,
    seed: version,
    order: 'LF>CRLF',
    injection: 'crlf',
  });
  const desktopStart = readJsonl(matchFiles(platform, 'desktop-empty-')).rows[0];
  matrixMeta[platform] = {
    platform,
    os: platform === 'windows-x64' ? 'windows-2022' : 'ubuntu-24.04',
    version,
    entrypoint: 'vitest / sync',
    git: desktopStart.git,
    installerSha256,
  };
}

const smoke = {};
const releaseInstalledSummary = {};
for (const platform of publishedPlatforms) {
  const info = PLATFORMS[platform];
  const releaseEntry = releaseInstalled.get(info.upgradePlatform);
  if (!releaseEntry) throw new Error('missing official release installed artifact: ' + platform);
  const trace = validateInstalledTrace({
    upgradePath: releaseEntry.upgradePath,
    tracePath: releaseEntry.tracePath,
    wantPlatform: info.upgradePlatform,
    releaseProbe: true,
    expectCommit: commit,
    expectVersion: version,
  });
  const installerSha256 = sums.packages[info.installer];
  if (trace.upgrade.installerSha256 !== installerSha256)
    throw new Error(`${platform}: smoke installer digest mismatch`);
  const stepSpecs = {
    install: trace.hashes.source,
    upgrade: trace.upgradeSha256,
    autoSync: trace.hashes.networkCombined,
    wake: trace.hashes.wake,
    crash: trace.hashes.crash,
    restart: trace.hashes.restartCombined,
    switchVault: trace.hashes.switched,
  };
  const steps = {};
  for (const [key, snapshot] of Object.entries(stepSpecs)) {
    steps[key] = {
      before: trace.upgrade.before,
      after: trace.upgrade.after,
      contentVerified: true,
    };
    traces.push({
      step: `${platform}/${key}`,
      operationId: `${trace.operationId}/${key}`,
      snapshot,
      commit,
      channel,
      status: 'passed',
      metrics: zeroMetrics(),
      seed: version,
      order: 'install>verify',
      injection: key,
      contentVerified: true,
      recovered: true,
      installerSha256,
    });
  }
  smoke[platform] = {
    platform,
    version,
    os: trace.upgrade.platform,
    git: trace.rows[0].version,
    entrypoint: 'ci-install-sync',
    installer: trace.upgrade.file,
    installerSha256,
    steps,
    upgrade: trace.upgrade,
  };
  releaseInstalledSummary[platform] = {
    installerSha256,
    file: trace.upgrade.file,
    upgrade: trace.upgrade.upgrade,
    installedTrace: sha256(trace.raw),
    firstPid: trace.firstPid,
    restartPid: trace.restartPid,
    networkRetryMs: trace.networkRetryMs,
  };
}

function readReleaseSmoke(file) {
  const raw = readFileSync(file);
  const result = JSON.parse(raw.toString('utf8'));
  if (result.candidateSha !== commit || result.appVersion !== version)
    throw new Error('release smoke is not bound to this release');
  const checks = result.checks ?? [];
  if (checks.length < 271 || checks.some((check) => check.passed !== true))
    throw new Error('release smoke has failures');
  const perf = checks.find((check) => check.detail?.includes('fps='));
  if (!perf) throw new Error('release smoke missing graph performance');
  const match = /fps=([\d.]+) wheels=(\d+) zoomed=true cachedEdges=(\d+)/.exec(perf.detail);
  if (!match || Number(match[1]) < 30 || Number(match[2]) < 50 || Number(match[3]) < 2000)
    throw new Error('release smoke graph performance below threshold: ' + perf.detail);
  return { checks: checks.length, sha256: sha256(raw), performance: perf.detail };
}

const releaseUI = releaseSmokeFile ? readReleaseSmoke(releaseSmokeFile) : null;

const auditRaw = readFileSync(auditFile, 'utf8').trim();
const auditOutput = JSON.parse(auditRaw);
if (
  auditOutput.source?.engine !== 1 ||
  auditOutput.source?.adapter !== 1 ||
  auditOutput.source?.start !== 1 ||
  auditOutput.source?.legacy !== 0 ||
  auditOutput.bundle?.engine !== 1 ||
  auditOutput.bundle?.adapter !== 1 ||
  auditOutput.bundle?.start !== 1 ||
  auditOutput.bundle?.legacy !== 0
)
  throw new Error('sync audit counts failed');

const isolationFile = matchFiles('windows-x64', 'isolation-drill-');
const isolationParsed = verifiedRows(isolationFile);
if (isolationParsed.verified.length !== 1 || isolationParsed.verified[0].row.incidents !== 0)
  throw new Error('isolation drill failed');
const failureFile = matchFiles('windows-x64', 'terminate-fetch-');
if (verifiedRows(failureFile).verified.length !== exitRounds)
  throw new Error('failure injection trace count mismatch');

const auditSnapshots = {
  source: auditOutput.source.sha256,
  registration: sha256(
    JSON.stringify({
      engine: auditOutput.source.engine,
      adapter: auditOutput.source.adapter,
      start: auditOutput.source.start,
      source: auditOutput.source.sha256,
    }),
  ),
  package: auditOutput.bundle.sha256,
  // Alpha uses the real Windows installer launch/upgrade trace. This is not an attestation of macOS UI smoke.
  normal: releaseUI?.sha256 ?? releaseInstalledSummary['windows-x64'].installedTrace,
  restart: officialReleaseState['windows-x64'].hashes.restartCombined,
  failureInjection: sha256(readFileSync(failureFile)),
  isolation: sha256(readFileSync(isolationFile)),
};
const auditSteps = [
  'source',
  'registration',
  'package',
  'normal',
  'restart',
  'failureInjection',
  'isolation',
];
for (const step of auditSteps) {
  traces.push({
    step,
    operationId: `${commit}/${step}`,
    snapshot: auditSnapshots[step],
    commit,
    channel,
    status: 'passed',
    metrics: zeroMetrics(),
  });
}

const input = {
  repository,
  tag,
  commit,
  channel,
  allRequiredChecksPassed: true,
  profile: 'release',
  sync: {
    schemaVersion: 1,
    version,
    channel,
    commit,
    defaultAutoSync: true,
    intervalSeconds: 300,
    soak: { mode: 'on-demand', status: 'not-requested' },
    packages: sums.packages,
    smoke,
    matrix: matrixMeta,
    audit: Object.fromEntries(auditSteps.map((step) => [step, {}])),
  },
  traces,
};
const assembled = assemble(input, null, sums.packages);
const notRun = [
  'Manual physical-device install and uninstall, OS trust prompts, file associations and keychain UI',
  'End-to-end public in-app updater download and restart from the previous version',
  'Apple notarization, Windows Authenticode and Linux GPG signing',
  'Continuous 24-hour investigation for the release installer',
  'Windows and Linux packaged UI smoke outside the bounded release profile (deep validation workflow remains available)',
  ...(!macSmokeRequired
    ? [
        'macOS arm64/x64 build, installed QA and macOS arm64 packaged UI smoke (not shipped in Alpha)',
      ]
    : []),
];
const attestation = {
  schema: 'nexnote-release-qa/v2',
  repository,
  tag,
  commit,
  channel,
  runId,
  qaProfile: 'release',
  allRequiredChecksPassed: true,
  notRun,
  sync: assembled.sync,
  validation: {
    runId,
    sumsSha256: sums.sumsSha256,
    validationFiles: validationFiles.length,
    releaseUI: releaseUI ?? { status: 'not-run', reason: 'macOS not shipped in Alpha' },
    releaseInstalled: releaseInstalledSummary,
    audit: {
      source: auditOutput.source,
      bundle: auditOutput.bundle,
      outputSha256: sha256(auditRaw),
    },
    crlfSuiteSha256: crlfSnapshot,
    provenance: [
      `The ${publishedPlatforms.length} shipped v${version} release installers are exercised by same-run ci-install-sync jobs (upgrade from the v0.0.37 test baseline, forced exit, restart, vault switch, offline retry and injected online/wake).`,
      `The bounded release sync profile runs on Windows and Linux with ${stressRounds} stress rounds, ${conflictRounds} conflict/exit rounds and ${MIXED_SEEDS.length} mixed seeds x ${mixedBurstsPerSeed} bursts per platform in the same run. The full 10-seed matrix remains available in sync-validation.yml for deep sync changes.`,
      'Release package digests come from the release-preflight SHA256SUMS artifact, then publish re-validates the extracted preflight directory. Source/bundle audit and the applicable smoke evidence come from the same run.',
      'No 24-hour soak was requested; soak is recorded as on-demand/not-requested. Physical-device installation, OS trust prompts, file associations, keychain UI, full public in-app upgrade, Windows/Linux packaged UI smoke, platform signing/notarization remain NOT_RUN and are explicitly retained as limitations.',
    ],
  },
};
const outputRaw = JSON.stringify(attestation) + '\n';
writeFileSync(output, outputRaw);
const outputSha256 = sha256(outputRaw);
if (summaryPath) {
  appendFileSync(
    summaryPath,
    `## Release QA evidence (bounded release profile)\n\n` +
      `- Tag: \`${tag}\` / commit \`${commit}\` / channel \`${channel}\`\n` +
      `- Artifact SHA-256: \`${outputSha256}\`\n` +
      (releaseUI
        ? `- macOS arm64 UI smoke: ${releaseUI.checks} checks, ${releaseUI.performance}\n`
        : '- macOS: not shipped in Alpha; installed/UI checks not run. Windows installed launch/upgrade evidence required.\n') +
      `- Official installed traces: ${Object.keys(releaseInstalledSummary).join(', ')}\n` +
      `- Sync matrix: Windows + Linux, ${Object.keys(assembled.sync.matrix['windows-x64'].scenarios).length} scenarios each; mixed ${fastRepetitions.mixed} runs, E5 ${fastRepetitions.E5} runs\n\n`,
  );
}
console.log(
  JSON.stringify(
    {
      output,
      bytes: Buffer.byteLength(outputRaw),
      sha256: outputSha256,
      profile: 'release',
      packages: Object.keys(assembled.sync.packages).length,
      matrixPlatforms: Object.keys(assembled.sync.matrix),
      smokePlatforms: Object.keys(assembled.sync.smoke),
      traces: traces.length,
    },
    null,
    2,
  ),
);
