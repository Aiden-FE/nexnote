import { execFileSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
  appendFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { vi } from 'vitest';

function git(cwd: string, ...args: string[]) {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    timeout: 20000,
  }).trimEnd();
}

export function digest(value: Buffer | string) {
  return createHash('sha256').update(value).digest('hex');
}

function isolate(home: string) {
  for (const key of Object.keys(process.env)) {
    if (/^GIT_/i.test(key)) vi.stubEnv(key, undefined);
  }
  const global = join(home, 'gitconfig');
  writeFileSync(
    global,
    '[user]\n name = Sync Lab\n email = lab@example.invalid\n[core]\n autocrlf = false\n',
  );
  const date = '2026-01-01T00:00:00Z';
  for (const [key, value] of Object.entries({
    HOME: home,
    USERPROFILE: home,
    XDG_CONFIG_HOME: home,
    GIT_CONFIG_GLOBAL: global,
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_ATTR_NOSYSTEM: '1',
    GIT_TERMINAL_PROMPT: '0',
    GIT_ALLOW_PROTOCOL: 'file',
    GIT_AUTHOR_DATE: date,
    GIT_COMMITTER_DATE: date,
    LC_ALL: 'C',
  }))
    vi.stubEnv(key, value);
}

function createLab(
  home: string,
  record: (stage: string, data?: object) => void,
  trackConfig: boolean,
) {
  const seed = process.env.NEXNOTE_SYNC_SEED ?? '20261215';
  record('start', {
    seed,
    platform: process.platform,
    node: process.version,
    git: git(home, '--version'),
    pid: process.pid,
  });
  const remote = join(home, 'remote.git');
  const a = join(home, 'a');
  const b = join(home, 'b');
  git(home, 'init', '--bare', '-b', 'main', remote);
  git(home, 'clone', remote, a);
  writeFileSync(join(a, 'doc.md'), 'seed ' + seed + '\n');
  writeFileSync(join(a, '.gitignore'), trackConfig ? '' : '.nexnote/*\n!.nexnote/metadata/\n');
  const config = '{"version":1,"title":"本地"}';
  if (trackConfig) {
    mkdirSync(join(a, '.nexnote'));
    writeFileSync(join(a, '.nexnote/config.json'), config + '\r\n');
    git(a, 'add', '.nexnote/config.json');
  }
  git(a, 'add', 'doc.md', '.gitignore');
  git(a, 'commit', '-m', 'base');
  git(a, 'push', '-u', 'origin', 'main');
  git(home, 'clone', remote, b);
  function snapshot(stage: string, root = a) {
    const content = (path: string) =>
      existsSync(join(root, path)) ? digest(readFileSync(join(root, path))) : null;
    const rebase = ['rebase-merge', 'rebase-apply']
      .map((dir) => join(root, '.git', dir, 'head-name'))
      .find((file) => existsSync(file));
    const upstreamSpec = rebase
      ? readFileSync(rebase, 'utf8')
          .trim()
          .replace(/^refs\/heads\//, '') + '@{u}'
      : '@{u}';
    const state = {
      device: root === a ? 'a' : 'b',
      head: git(root, 'rev-parse', 'HEAD'),
      branch: rebase ? 'DETACHED' : git(root, 'symbolic-ref', 'HEAD'),
      tracking: git(root, 'rev-parse', '--symbolic-full-name', upstreamSpec),
      upstream: git(root, 'rev-parse', upstreamSpec),
      remote: git(remote, 'rev-parse', 'HEAD'),
      refs: git(remote, 'for-each-ref', '--format=%(refname) %(objectname)', 'refs/heads'),
      counts: git(root, 'rev-list', '--left-right', '--count', 'HEAD...' + upstreamSpec),
      status: git(root, '--no-optional-locks', 'status', '--porcelain=v1', '-z'),
      unmerged: git(root, 'ls-files', '-u'),
      index: digest(git(root, 'ls-files', '-s', '-z')),
      markers: ['rebase-merge', 'rebase-apply', 'MERGE_HEAD'].filter((name) =>
        existsSync(join(root, '.git', name)),
      ),
      doc: content('doc.md'),
      config: content('.nexnote/config.json'),
    };
    record(stage, state);
    return state;
  }
  return { a, b, remote, git, snapshot, config, record };
}

export async function scenario(
  name: string,
  run: (lab: ReturnType<typeof createLab>) => void | Promise<void>,
  trackConfig = false,
) {
  const home = mkdtempSync(join(tmpdir(), 'nexnote-sync-'));
  const output = process.env.NEXNOTE_SYNC_EVIDENCE ?? join(tmpdir(), 'nexnote-evidence');
  const operationId = randomUUID();
  const file = join(output, name + '-' + operationId + '.jsonl');
  let lastStage = 'setup';
  const record = (stage: string, data?: object) => {
    lastStage = stage;
    appendFileSync(
      file,
      JSON.stringify({ operationId, stage, at: new Date().toISOString(), ...data }) + '\n',
    );
  };
  try {
    mkdirSync(output, { recursive: true });
    isolate(home);
    await run(createLab(home, record, trackConfig));
    record('passed');
  } catch (error) {
    const failure = error as { status?: number; code?: string; cmd?: string };
    record('failed', {
      lastStage,
      error: error instanceof Error ? error.name : 'unknown',
      status: failure?.status,
      code: failure?.code,
      command: failure?.cmd?.split(' ')[1],
    });
    for (const device of ['a', 'b', 'remote.git']) {
      const root = join(home, device);
      if (!existsSync(root)) continue;
      for (const args of [
        ['rev-parse', 'HEAD'],
        ['rev-parse', '@{u}'],
        ['show-ref'],
        ['ls-files', '-su'],
        ['status', '--porcelain=v1', '-z'],
      ]) {
        try {
          record('failure-probe', {
            device,
            args,
            value: git(root, '--no-optional-locks', ...args),
          });
        } catch (probe) {
          record('failure-probe', {
            device,
            args,
            unavailable: true,
            status: (probe as { status?: number }).status,
          });
        }
      }
      for (const path of ['doc.md', '.nexnote/config.json']) {
        try {
          record('failure-digest', {
            device,
            path,
            sha256: digest(readFileSync(join(root, path))),
          });
        } catch {
          record('failure-digest', { device, path, unavailable: true });
        }
      }
    }
    console.error('Evidence:', file);
    throw error;
  } finally {
    vi.unstubAllEnvs();
    rmSync(home, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
  }
}

/** Git launches this second Node process before updating HEAD. Release by
 * creating a marker, independent of scheduler speed on the host. */
export function commitBarrier(root: string) {
  const hooks = join(root, '.git', 'hooks');
  mkdirSync(hooks, { recursive: true });
  writeFileSync(join(hooks, 'pre-commit'), '#!/bin/sh\nexec node .git/hooks/hold.cjs\n', {
    mode: 0o755,
  });
  writeFileSync(
    join(hooks, 'hold.cjs'),
    `
    const fs=require('node:fs');
    const timeout=setTimeout(()=>process.exit(1),15000);
    const watcher=fs.watch(__dirname,check);
    function check(){
      if(fs.existsSync(__dirname+'/released')){
        watcher.close();
        clearTimeout(timeout);
      }
    }
    fs.writeFileSync(__dirname+'/entered',String(process.pid));
    check();
  `,
  );
  return {
    entered: vi.waitFor(
      () => {
        const pid = Number(readFileSync(join(hooks, 'entered'), 'utf8'));
        if (!pid) throw new Error('Hook not ready');
        return pid;
      },
      { timeout: 8000 },
    ),
    release: () => writeFileSync(join(hooks, 'released'), ''),
  };
}
