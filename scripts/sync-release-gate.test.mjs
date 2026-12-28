import { assemble } from './collect-sync-evidence.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { create, validate, validateArtifact } from './release-evidence.mjs';
import { releasePlatforms } from './release-platforms.mjs';
import {
  points,
  traceDigest,
  repetitions,
  fastRepetitions,
  zeroMetrics,
  auditSteps,
  soakSteps,
  smokeSteps,
  platforms,
  validateSync,
  packageDigests,
} from './sync-release-gate.mjs';

const table = (keys, fn) => Object.fromEntries(keys.map((id, i) => [id, fn(id, i)]));
const hash = 'a'.repeat(64);
const proof = () => ({
  status: 'passed',
  skipped: 0,
  failed: 0,
  evidence: 'fixture.jsonl',
  sha256: hash,
});
const metrics = () => table(zeroMetrics, () => 0);
for (const channel of ['stable', 'beta', 'alpha']) {
  test('synthetic gate controls for ' + channel, async (t) => {
    const dir = mkdtempSync(join(tmpdir(), 'nexnote-policy-'));
    const version = '1.2.3' + (channel === 'stable' ? '' : '-' + channel + '.1');
    const want = {
      commit: 'c'.repeat(40),
      tag: 'v' + version,
      channel,
      repository: 'Aiden-FE/nexnote',
    };
    const previous = globalThis.fetch;
    try {
      const files = ['win-x64.exe', 'mac-arm64.dmg', 'mac-x64.dmg', 'linux-x86_64.AppImage'].map(
        (f) => 'NexNote-' + version + '-' + f,
      );
      for (const f of files) writeFileSync(join(dir, f), f);
      const packages = packageDigests(dir);
      const env = (platform, i) => ({
        platform,
        version,
        git: 'fixture',
        entrypoint: 'test',
        os: 'test',
        installer: files[i],
        installerSha256: packages[files[i]],
      });
      const report = {
        schemaVersion: 1,
        version,
        channel,
        commit: want.commit,
        defaultAutoSync: true,
        intervalSeconds: 300,
        packages,
        smoke: table(platforms, (p, i) => ({
          ...env(p, i),
          steps: table(smokeSteps, () => ({
            ...proof(),
            before: hash,
            after: hash,
            contentVerified: true,
          })),
        })),
        matrix: table(platforms.slice(0, 2), (p, i) => ({
          ...env(p, i),
          scenarios: table(Object.keys(repetitions), (id) => {
            const runs = repetitions[id];
            return {
              ...proof(),
              runs,
              required: runs,
              passed: runs,
              seed: '123',
              injection: id,
              orders: 20,
              metrics: metrics(),
              contentVerified: runs,
              recoveryVerified: runs,
            };
          }),
        })),
        audit: table(auditSteps, proof),
        soak: {
          ...proof(),
          ...env(platforms[0], 0),
          steps: table(soakSteps, proof),
          metrics: metrics(),
          continuous: true,
          resourceLeak: false,
          queueDepth: 0,
          converged: true,
          start: Date.now() - 86400010,
          end: Date.now(),
        },
      };
      function bind(row, key, runs = 1, installerSha256, id) {
        const variants = points[id] ?? [id];
        row.evidence = Array.from({ length: runs }, (_, index) => ({
          step: key,
          commit: want.commit,
          channel,
          metrics: metrics(),
          operationId: key + '-' + index,
          snapshot: hash,
          status: 'passed',
          contentVerified: true,
          recovered: true,
          installerSha256,
          seed: row.seed,
          order: String(index % 20),
          injection: variants[index % variants.length],
        }));
        row.sha256 = traceDigest(row.evidence);
        if (id) {
          row.injection = variants.slice().sort().join(',');
          row.orders = Math.min(runs, 20);
        }
      }
      for (const p of platforms)
        for (const key of smokeSteps)
          bind(report.smoke[p].steps[key], p + '/' + key, 1, report.smoke[p].installerSha256);
      for (const [p, row] of Object.entries(report.matrix))
        for (const [id, value] of Object.entries(row.scenarios))
          bind(value, p + '/matrix/' + id, value.runs, row.installerSha256, id);
      for (const step of auditSteps) bind(report.audit[step], step);
      for (const step of soakSteps)
        bind(report.soak.steps[step], 'soak/' + step, 1, report.soak.installerSha256);
      bind(report.soak, 'soak', 289, report.soak.installerSha256);
      report.soak.evidence.forEach((e, i) =>
        Object.assign(e, {
          at: report.soak.start + i * 300000,
          pid: 1,
          uptime: i * 300,
          rss: 100,
          handles: 4,
          queueDepth: 0,
          oldestWaitMs: 0,
        }),
      );
      report.soak.end = report.soak.evidence.at(-1).at;
      report.soak.sha256 = traceDigest(report.soak.evidence);
      const check = (r) => validateSync(r, want, dir);
      check(report);
      await t.test(
        'routine releases still require matrix and installer evidence without a soak',
        () => {
          const routine = { ...report, soak: { mode: 'on-demand', status: 'not-requested' } };
          check(routine);
          assert.throws(() => check({ ...routine, matrix: {} }));
          assert.throws(() => check({ ...routine, smoke: {} }));
          assert.throws(() => check({ ...routine, soak: { ...routine.soak, failed: 1 } }));
        },
      );
      const traces = [];
      function collect(row) {
        if (row.evidence) {
          traces.push(
            ...row.evidence.map((e) => ({
              ...e,
              metrics: metrics(),
              commit: want.commit,
              channel,
            })),
          );
        }
        for (const [key, nested] of Object.entries(row))
          if (key !== 'evidence' && typeof nested === 'object') collect(nested);
      }
      collect(report);
      const input = { ...want, allRequiredChecksPassed: true, sync: report, traces };
      check(assemble(input, dir).sync);
      const splitRuns = structuredClone(input);
      const mixed = splitRuns.traces.filter((e) => e.step === 'windows-x64/matrix/mixed');
      mixed.forEach((e, i) => {
        e.seed = String(20261215 + Math.floor(i / 100));
      });
      const split = assemble(splitRuns, dir).sync;
      assert.equal(
        split.matrix['windows-x64'].scenarios.mixed.seed,
        [...new Set(mixed.map((e) => e.seed))].join(','),
      );
      split.matrix['windows-x64'].scenarios.mixed.seed = mixed[0].seed;
      assert.throws(() => check(split), /sync evidence/);
      assert.throws(() => assemble({ ...input, traces: traces.slice(1) }, dir));
      assert.throws(() =>
        assemble({ ...input, traces: [...traces, { ...traces[0], status: 'failed' }] }, dir),
      );

      function alter(row, change) {
        change(row.evidence[0]);
        row.sha256 = traceDigest(row.evidence);
      }
      for (const [label, change] of Object.entries({
        hiddenFailure: (r) =>
          alter(r.matrix['windows-x64'].scenarios.E1, (e) => e.metrics.contentLoss++),
        missingMeasurement: (r) =>
          alter(r.matrix['windows-x64'].scenarios.E3, (e) => delete e.metrics.overlaps),
        staleCommit: (r) => alter(r.audit.source, (e) => (e.commit = 'd'.repeat(40))),
        wrongPlatformBuild: (r) =>
          alter(r.smoke['macos-x64'].steps.install, (e) => (e.installerSha256 = hash)),
        wrongSoakBuild: (r) => alter(r.soak.steps.wake, (e) => (e.installerSha256 = hash)),
        hiddenSmoke: (r) =>
          alter(r.smoke['windows-x64'].steps.crash, (e) => e.metrics.lostRequests++),
        hiddenAudit: (r) => alter(r.audit.source, (e) => e.metrics.legacyExecutions++),
        hiddenWake: (r) => alter(r.soak.steps.wake, (e) => e.metrics.contentLoss++),
        missingSampling: (r) => alter(r.soak, (e) => delete e.at),
        processRestart: (r) => alter(r.soak, (e) => e.pid++),
        gap: (r) => {
          r.soak.evidence.splice(10, 5);
          r.soak.sha256 = traceDigest(r.soak.evidence);
        },
        hiddenSoakFailure: (r) => alter(r.soak, (e) => e.metrics.lostRequests++),
        rawOverride: (r) => alter(r.audit.restart, (e) => (e.channel = 'other')),
        brokenProof: (r) => (r.audit.normal.evidence = 'does-not-exist'),
        injection: (r) => (r.matrix['windows-x64'].scenarios.E5.injection = 'head'),
        fakeTrace: (r) => (r.matrix['windows-x64'].scenarios.E1.evidence[0].recovered = false),
        missing: (r) => delete r.matrix['windows-x64'].scenarios.E1,
        posix: (r) => delete r.matrix['macos-arm64'],
        mixed: (r) => (r.matrix['windows-x64'].scenarios.mixed.runs = 999),
        short: (r) => (r.soak.end = r.soak.start + 86399999),
        skipped: (r) => r.smoke['macos-x64'].steps.restart.skipped++,
        failed: (r) => r.matrix['macos-arm64'].scenarios.E4.failed++,
        conflict: (r) => r.matrix['windows-x64'].scenarios.E1.metrics.selfConflicts++,
        incomplete: (r) => delete r.matrix['windows-x64'].scenarios['E8-write'],
        audit: (r) => delete r.audit.package,
        seed: (r) => delete r.matrix['windows-x64'].scenarios.E9.seed,
        order: (r) => (r.matrix['windows-x64'].scenarios.E2.orders = 19),
        wrongChannel: (r) => (r.channel = 'other'),
      })) {
        await t.test(label, () => {
          const bad = structuredClone(report);
          change(bad);
          assert.throws(() => check(bad), /sync evidence/);
        });
      }
      const body = JSON.stringify({ ...want, allRequiredChecksPassed: true, sync: report });
      Object.assign(process.env, {
        GITHUB_RUN_ID: '123',
        GITHUB_REF_NAME: want.tag,
        GITHUB_REPOSITORY: want.repository,
        GITHUB_SHA: want.commit,
        RELEASE_CHANNEL: channel,
        QA_EVIDENCE_URL:
          'https://raw.githubusercontent.com/Aiden-FE/nexnote/' + want.commit + '/qa.json',
        QA_EVIDENCE_SHA256: createHash('sha256').update(body).digest('hex'),
        QA_ALL_REQUIRED_CHECKS_PASSED: 'true',
      });
      globalThis.fetch = async () => new Response(body);
      const file = join(dir, 'manifest.json');
      await create(file, dir);
      const manifest = JSON.parse(readFileSync(file, 'utf8'));
      validate(manifest, dir);
      assert.throws(() => validate({ ...manifest, runId: 'other' }, dir));
      assert.throws(() =>
        validate({ ...manifest, attestation: { ...manifest.attestation, sync: {} } }, dir),
      );
      writeFileSync(join(dir, files[0]), 'changed');
      assert.throws(() => validate(manifest, dir), /win-x64.exe/);
    } finally {
      globalThis.fetch = previous;
      rmSync(dir, { recursive: true, force: true });
    }
  });
}

for (const channel of ['stable', 'beta', 'alpha']) {
  test(`bounded ${channel} release accepts real platform scope and run-bound evidence`, () => {
    const dir = mkdtempSync(join(tmpdir(), 'nexnote-release-fast-'));
    const version = '1.2.3' + (channel === 'stable' ? '' : `-${channel}.1`);
    const want = {
      repository: 'Aiden-FE/nexnote',
      tag: 'v' + version,
      commit: 'c'.repeat(40),
      channel,
    };
    const hash = 'a'.repeat(64);
    const metrics = () => table(zeroMetrics, () => 0);
    const shipped = releasePlatforms(channel);
    const files = {
      'windows-x64': `NexNote-${version}-win-x64.exe`,
      'macos-arm64': `NexNote-${version}-mac-arm64.dmg`,
      'macos-x64': `NexNote-${version}-mac-x64.dmg`,
      'linux-x64': `NexNote-${version}-linux-x86_64.AppImage`,
    };
    try {
      for (const platform of shipped) writeFileSync(join(dir, files[platform]), files[platform]);
      const packages = packageDigests(dir);
      const env = (platform) => ({
        platform,
        version,
        git: 'fixture',
        entrypoint: 'test',
        os: 'test',
        installer: files[platform],
        installerSha256: packages[files[platform]],
      });
      const report = {
        schemaVersion: 1,
        profile: 'release',
        version,
        channel,
        commit: want.commit,
        defaultAutoSync: true,
        intervalSeconds: 300,
        packages,
        smoke: table(shipped, (platform) => ({
          ...env(platform),
          steps: table(smokeSteps, () => ({
            status: 'passed',
            failed: 0,
            skipped: 0,
            evidence: [],
            sha256: '',
            before: hash,
            after: hash,
            contentVerified: true,
          })),
        })),
        matrix: table(['windows-x64', 'linux-x64'], (platform) => ({
          ...env(platform),
          scenarios: table(Object.keys(fastRepetitions), (id) => {
            const runs = fastRepetitions[id];
            return {
              status: 'passed',
              failed: 0,
              skipped: 0,
              evidence: [],
              sha256: '',
              metrics: metrics(),
              runs,
              passed: runs,
              required: runs,
              seed: id === 'mixed' ? '20261215,20261216' : version,
              injection: '',
              orders: 0,
              contentVerified: runs,
              recoveryVerified: runs,
            };
          }),
        })),
        audit: table(auditSteps, () => ({
          status: 'passed',
          failed: 0,
          skipped: 0,
          evidence: [],
          sha256: '',
        })),
        soak: { mode: 'on-demand', status: 'not-requested' },
      };
      function bind(row, key, runs, installerSha256, id, seed) {
        const variants = points[id] ?? [id];
        row.evidence = Array.from({ length: runs }, (_, index) => ({
          step: key,
          commit: want.commit,
          channel: want.channel,
          metrics: metrics(),
          operationId: key + '-' + index,
          snapshot: hash,
          status: 'passed',
          contentVerified: true,
          recovered: true,
          installerSha256,
          seed: seed ?? version,
          order: 'order-' + (index % Math.min(runs, 10)),
          injection: variants[index % variants.length],
        }));
        row.sha256 = traceDigest(row.evidence);
        row.orders = new Set(row.evidence.map((event) => event.order)).size;
        row.injection = [...new Set(row.evidence.map((event) => event.injection))].sort().join(',');
      }
      for (const platform of shipped) {
        for (const step of smokeSteps)
          bind(
            report.smoke[platform].steps[step],
            platform + '/' + step,
            1,
            report.smoke[platform].installerSha256,
          );
      }
      for (const [platform, row] of Object.entries(report.matrix)) {
        for (const [id, scenario] of Object.entries(row.scenarios)) {
          const seed = id === 'mixed' ? '20261215' : version;
          bind(scenario, platform + '/matrix/' + id, scenario.runs, row.installerSha256, id, seed);
          if (id === 'mixed') {
            scenario.evidence.forEach(
              (event, i) => (event.seed = i < 10 ? '20261215' : '20261216'),
            );
            scenario.sha256 = traceDigest(scenario.evidence);
          }
        }
      }
      for (const step of auditSteps) bind(report.audit[step], step, 1);

      validateSync(report, want, dir, 'release');
      assert.throws(() => validateSync(report, want, dir), /sync evidence/);
      const missingProof = structuredClone(report);
      delete missingProof.smoke['windows-x64'].steps.upgrade;
      assert.throws(() => validateSync(missingProof, want, dir, 'release'), /windows-x64\/upgrade/);
      if (channel === 'alpha') {
        const unexpectedMac = structuredClone(report);
        unexpectedMac.packages[files['macos-arm64']] = hash;
        assert.throws(
          () => validateSync(unexpectedMac, want, dir, 'release', unexpectedMac.packages),
          /unexpected macOS installer/,
        );
        const missingLinuxMatrix = structuredClone(report);
        delete missingLinuxMatrix.matrix['linux-x64'];
        assert.throws(
          () => validateSync(missingLinuxMatrix, want, dir, 'release'),
          /Linux sync matrix/,
        );
      } else {
        const missingMac = structuredClone(report);
        delete missingMac.smoke['macos-arm64'];
        assert.throws(() => validateSync(missingMac, want, dir, 'release'), /macos-arm64/);
      }

      const body = JSON.stringify({
        ...want,
        runId: '321',
        qaProfile: 'release',
        allRequiredChecksPassed: true,
        sync: report,
      });
      const file = join(dir, 'release-qa-evidence.json');
      writeFileSync(file, body);
      Object.assign(process.env, {
        GITHUB_REPOSITORY: want.repository,
        GITHUB_RUN_ID: '321',
        GITHUB_REF_NAME: want.tag,
        GITHUB_SHA: want.commit,
        RELEASE_CHANNEL: channel,
        QA_EVIDENCE_SHA256: createHash('sha256').update(body).digest('hex'),
        QA_ALL_REQUIRED_CHECKS_PASSED: 'true',
      });
      validateArtifact(file, dir);
      writeFileSync(file, body + ' ');
      assert.throws(() => validateArtifact(file, dir), /SHA-256/);
      const wrongRun = JSON.stringify({
        ...want,
        runId: '999',
        qaProfile: 'release',
        allRequiredChecksPassed: true,
        sync: report,
      });
      writeFileSync(file, wrongRun);
      process.env.QA_EVIDENCE_SHA256 = createHash('sha256').update(wrongRun).digest('hex');
      assert.throws(() => validateArtifact(file, dir), /runId/);
    } finally {
      delete process.env.QA_EVIDENCE_URL;
      rmSync(dir, { recursive: true, force: true });
    }
  });
}
