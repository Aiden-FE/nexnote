// Checks the continuous experiment. Incomplete, concatenated, stale or mismatched logs must fail.
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
const [file, installer, commit, build, binaryDir, seven] = process.argv.slice(2);
const raw = readFileSync(file, 'utf8');
const hash = (x) => createHash('sha256').update(x).digest('hex');
const rows = raw.trimEnd().split('\n').map(JSON.parse);
const source = rows[0];
assert.equal(source.stage, 'source');
assert.equal(source.installerSha256, hash(readFileSync(installer)));
assert.equal(source.commit, commit);
assert.match(commit, /^[a-f0-9]{40}$/);
assert.match(build, /^[a-f0-9]{40}$/);
const diff = execFileSync('git', ['diff', '--name-only', build, commit], { encoding: 'utf8' })
  .trim()
  .split('\n')
  .filter(Boolean);
for (const f of diff)
  assert.match(
    f,
    /^(?:packages\/main\/tests\/|\.github\/workflows\/sync-validation\.yml$|scripts\/(?:ci-smoke|ci-refresh|packaged-sync-check)\.mjs$|\.scratch\/nexnote-sync-build\/(?:check-(?:soak|validation)\.mjs$|verify-archives\.ps1$|issues\/P6-release\.md$|evidence\/P6\/[^/]+\.jsonl?$))/,
  );
const files = {};
for (const name of ['NexNote.exe', 'resources/app.asar']) {
  const actual = hash(readFileSync(join(binaryDir, name)));
  const packed = execFileSync(seven, ['x', '-so', installer, name], {
    windowsHide: true,
    maxBuffer: 768 * 1024 * 1024,
  });
  assert.equal(hash(packed), actual, name);
  files[name] = actual;
}
assert.equal(files['NexNote.exe'], source.binary);
const control = rows.filter((r) => r.stage !== 'sample');
assert.deepEqual(
  control.slice(0, 7).map((r) => r.stage),
  'source launched initial terminated launched recovered switched'.split(' '),
);
assert.equal(control[1].pid, control[3].pid);
assert(control[3].ownerMatches && control[3].state === 'held' && control[4].pid !== control[3].pid);
const samples = rows.filter((r) => r.stage === 'sample');
const first = samples[0],
  last = samples.at(-1);
assert.equal(first.pid, control[4].pid);
const range = (field) => {
  const ns = samples.map((r) => r[field] ?? r.state.runtime[field]);
  assert(ns.every((n) => Number.isSafeInteger(n) && n >= 0));
  return { min: Math.min(...ns), max: Math.max(...ns), first: ns[0], last: ns.at(-1) };
};
const trend = [];
let gap = 0;
for (const [i, s] of samples.entries()) {
  const prev = samples[i - 1];
  assert.equal(s.pid, first.pid);
  assert(s.rss > 0 && s.handles > 0 && s.uptime > 0);
  if (prev) {
    assert(s.at > prev.at && s.uptime > prev.uptime);
    gap = Math.max(gap, s.at - prev.at);
    assert(gap <= 600000);
  }
  const hour = Math.floor((s.at - first.at) / 3600000);
  const stats = (trend[hour] ??= { hour, rss: 0, handles: 0, n: 0 });
  stats.rss += s.rss;
  stats.handles += s.handles;
  stats.n++;
}
for (const v of trend) {
  v.rss = Math.round(v.rss / v.n);
  v.handles = Math.round(v.handles / v.n);
}
const counts = {};
let offline,
  head,
  cycle = 0,
  alternate;
let content = 'saved before crash\n';
let index = 7;
function next(stage) {
  const row = control[index++];
  assert.equal(row?.stage, stage, 'expected ' + stage + ' at ' + (index - 1));
  return row;
}
for (const [i, e] of rows.entries()) {
  if (i) assert(e.at >= rows[i - 1].at);
  counts[e.stage] = (counts[e.stage] ?? 0) + 1;
  if (e.state?.runtime) {
    assert.deepEqual(e.state.runtime.incidents, []);
    assert.notEqual(e.state.runtime.phase, 'blocked');
    assert(!e.state.conflict && !e.state.rebaseInProgress);
  }
  if (e.stage === 'disconnected') {
    assert.equal(e.pid, first.pid);
    assert(!offline);
    if (head) assert.equal(e.before, head);
    assert.equal(e.state.runtime.code, 'NETWORK');
    assert.equal(e.state.ahead, 1);
    offline = e;
  }
  if (e.stage === 'reconnected') {
    content += 'outage ' + evidenceRejected(offline) + '\n';
    assert.equal(hash(content), e.content);
    assert.equal(e.source, 'backoff-timer');
    assert.equal(e.before, offline.before);
    assert(e.at >= offline.state.runtime.dueAt);
    offline = null;
  }
  if (['timer-edit', 'idle'].includes(e.stage)) {
    if (cycle % 32 === 0) {
      next('disconnected');
      next('reconnected');
    }
    const edit = cycle % 8 === 0;
    assert.equal(next(edit ? 'timer-edit' : 'idle'), e);
    if (edit) {
      content += 'cycle ' + cycle + '\n';
      next('alternate');
    }
    assert.equal(hash(content), e.content);
    assert.equal(e.i, cycle++);
    assert.equal(e.before, head);
    assert(!alternate && !offline);
    if (e.stage === 'timer-edit') alternate = e;
  }
  if (['timer-edit', 'idle', 'reconnected'].includes(e.stage)) {
    assert.equal(e.pid, first.pid);
    assert.equal(e.state.runtime.phase, 'scheduled');
    assert.equal(
      e.state.ahead + e.state.behind + e.state.runtime.queueDepth + e.state.runtime.oldestWaitMs,
      0,
    );
    assert.equal(e.before === e.after, e.stage === 'idle');
    assert.match(e.content, /^[a-f0-9]{64}$/);
    head = e.after;
  }
  if (e.stage === 'alternate') {
    assert.equal(e.source, 'injected-resume');
    assert.equal(e.i, alternate.i);
    assert.equal(e.after, head);
    alternate = null;
  }
}
function evidenceRejected(row) {
  const before =
    control
      .slice(0, control.indexOf(row))
      .filter((r) => r.stage === 'disconnected')
      .at(-1)?.rejected ?? 0;
  assert(row.rejected > before);
  return before;
}
assert.equal(counts.source, 1);
assert.equal(counts.launched, 2);
assert.equal(counts.terminated, 1);
assert.equal(counts.recovered, 1);
assert.equal(counts.verified, 1, 'incomplete soak');
assert.equal(rows.at(-1).stage, 'verified');
assert.equal(next('verified'), rows.at(-1));
assert.equal(index, control.length);
assert.equal(rows.at(-2), last);
assert.equal(rows.at(-1).elapsed >= 86400000, true);
assert.equal(rows.at(-1).cycles, cycle);
assert(!alternate && !offline);
assert(counts.idle > 0 && counts.alternate >= 2 && counts.reconnected >= 2);
assert(last.at - first.at >= 86400000 && last.uptime - first.uptime >= 86400);
assert.equal(last.state.runtime.queueDepth, 0);
console.log(
  JSON.stringify(
    {
      source,
      build,
      testCommit: commit,
      diff,
      files,
      sha256: hash(raw),
      pid: first.pid,
      start: first.at,
      end: last.at,
      seconds: last.uptime - first.uptime,
      gap,
      counts,
      head,
      rss: range('rss'),
      handles: range('handles'),
      queue: range('queueDepth'),
      oldest: range('oldestWaitMs'),
      trend,
    },
    null,
    2,
  ),
);
