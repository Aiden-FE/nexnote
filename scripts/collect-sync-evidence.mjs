import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { packageDigests, traceDigest, profiles, validateSync } from './sync-release-gate.mjs';

// The runner supplies measured outcomes. Never manufacture pass records for absent steps.
export function assemble(input, dir, packageDigestsOverride = null) {
  const { repository, tag, commit, channel, allRequiredChecksPassed } = input;
  const profileName = input.profile ?? 'full';
  const profile = profiles[profileName];
  if (!profile) throw Error('Unknown sync profile: ' + profileName);
  const sync = structuredClone(input.sync);
  if (!sync || !Array.isArray(input.traces)) throw Error('Missing measured sync input');
  sync.profile = profileName;
  const groups = new Map();
  for (const row of input.traces) {
    if (!row.step || row.status !== 'passed' || row.commit !== commit || row.channel !== channel)
      throw Error('Missing, failed or mismatched measurement: ' + row.step);
    if (!groups.has(row.step)) groups.set(row.step, []);
    groups.get(row.step).push(row);
  }
  function proof(key) {
    const evidence = groups.get(key);
    if (!evidence?.length) throw Error('Missing evidence: ' + key);
    groups.delete(key);
    return { status: 'passed', failed: 0, skipped: 0, evidence, sha256: traceDigest(evidence) };
  }
  for (const [platform, row] of Object.entries(sync.matrix)) {
    row.scenarios = {};
    for (const [id, required] of Object.entries(profile.repetitions)) {
      const result = proof(platform + '/matrix/' + id);
      const events = result.evidence;
      const metrics = {};
      for (const event of events) {
        if (!event.metrics) throw Error('missing metrics');
        for (const [name, n] of Object.entries(event.metrics)) {
          if (!Number.isSafeInteger(n) || n !== 0) throw Error('failed metric ' + name);
          metrics[name] = (metrics[name] ?? 0) + n;
        }
      }
      row.scenarios[id] = {
        ...result,
        metrics,
        runs: events.length,
        passed: events.length,
        required,
        seed: [...new Set(events.map((e) => e.seed))].sort().join(','),
        injection: [...new Set(events.map((e) => e.injection))].sort().join(','),
        orders: new Set(events.map((e) => e.order)).size,
        contentVerified: events.filter((e) => e.contentVerified === true).length,
        recoveryVerified: events.filter((e) => e.recovered === true).length,
      };
    }
  }
  for (const [platform, row] of Object.entries(sync.smoke))
    for (const [key, value] of Object.entries(row.steps))
      Object.assign(value, proof(platform + '/' + key));
  for (const key of Object.keys(sync.audit)) sync.audit[key] = proof(key);
  if (sync.soak.mode !== 'on-demand') {
    for (const key of Object.keys(sync.soak.steps)) sync.soak.steps[key] = proof('soak/' + key);
    Object.assign(sync.soak, proof('soak'));
  }
  if (groups.size) throw Error('Unknown measurement: ' + groups.keys().next().value);
  sync.packages = packageDigestsOverride ?? packageDigests(dir);
  validateSync(sync, input, dir, profileName, sync.packages);
  return { repository, tag, commit, channel, allRequiredChecksPassed, sync };
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [input, dir, output] = process.argv.slice(2);
  const data = assemble(JSON.parse(readFileSync(input, 'utf8')), dir);
  writeFileSync(output, JSON.stringify(data) + '\n', { flag: 'wx' });
}
