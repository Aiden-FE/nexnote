import type { SimpleGit } from 'simple-git';
import type { Transaction } from '../sync/coordinator';
import { createHash } from 'node:crypto';

export class TargetError extends Error {
  constructor(readonly code: string) {
    super(code);
  }
}

export interface SyncTarget {
  local: string;
  remote: string;
  destination: string;
  tracking: string;
  endpointHash: string;
}

function single(value: string) {
  const text = value.trimEnd();
  if (!text || /[\n\r\0]/.test(text)) throw new TargetError('AMBIGUOUS_UPSTREAM');
  return text;
}

export class GitAdapter {
  private readonly endpoints = new WeakMap<SyncTarget, string>();
  private readonly remoteGits = new Map<string, Promise<SimpleGit>>();
  constructor(
    private readonly git: SimpleGit,
    private readonly tx: Transaction,
    private readonly remoteGit?: (url: string) => Promise<SimpleGit>,
  ) {}

  private async raw(...args: string[]) {
    this.tx.assertHeld();
    const output = await this.git.raw(args);
    this.tx.assertHeld();
    return output.trimEnd();
  }

  private async rawRemote(url: string, ...args: string[]) {
    this.tx.assertHeld();
    let pending = this.remoteGits.get(url);
    if (!pending) {
      pending = this.remoteGit ? this.remoteGit(url) : Promise.resolve(this.git);
      this.remoteGits.set(url, pending);
    }
    const git = await pending;
    const output = await git.raw(args);
    this.tx.assertHeld();
    return output.trimEnd();
  }

  async bind(): Promise<SyncTarget> {
    const local = await this.raw('symbolic-ref', '-q', 'HEAD').catch(() => '');
    if (!local.startsWith('refs/heads/')) throw new TargetError('DETACHED_HEAD');
    const prefix = 'branch.' + local.slice('refs/heads/'.length) + '.';
    const configured = await this.raw('config', '--get-all', prefix + 'remote').catch(() => '');
    if (!configured)
      throw new TargetError((await this.raw('remote')) ? 'NO_UPSTREAM' : 'NO_REMOTE');
    const remote = single(configured);
    if (remote === '.' || remote.startsWith('-')) throw new TargetError('INVALID_REMOTE');
    const destination = single(
      await this.raw('config', '--get-all', prefix + 'merge').catch(() => {
        throw new TargetError('NO_UPSTREAM');
      }),
    );
    const tracking = single(
      await this.raw('rev-parse', '--symbolic-full-name', '@{u}').catch(() => {
        throw new TargetError('NO_UPSTREAM');
      }),
    );
    if (!destination.startsWith('refs/heads/') || !tracking.startsWith('refs/remotes/'))
      throw new TargetError('INVALID_UPSTREAM');
    const fetch = single(await this.raw('remote', 'get-url', '--all', remote));
    const push = single(await this.raw('remote', 'get-url', '--push', '--all', remote));
    if (fetch !== push) throw new TargetError('AMBIGUOUS_UPSTREAM');
    const target = {
      local,
      remote,
      destination,
      tracking,
      endpointHash: createHash('sha256').update(fetch).digest('hex'),
    };
    this.endpoints.set(target, fetch);
    return target;
  }

  private endpoint(target: SyncTarget) {
    const url = this.endpoints.get(target);
    if (!url || url.startsWith('-')) throw new TargetError('INVALID_REMOTE');
    return url;
  }

  private async check(target: SyncTarget) {
    if (JSON.stringify(target) !== JSON.stringify(await this.bind()))
      throw new TargetError('TARGET_DRIFT');
  }

  async fetch(target: SyncTarget) {
    await this.check(target);
    const endpoint = this.endpoint(target);
    await this.rawRemote(
      endpoint,
      'fetch',
      '--no-tags',
      '--no-recurse-submodules',
      endpoint,
      target.destination + ':' + target.tracking,
    );
    return this.relation(target);
  }
  async relation(target: SyncTarget) {
    await this.check(target);
    const head = await this.raw('rev-parse', '--verify', 'HEAD');
    const upstream = await this.raw('rev-parse', '--verify', target.tracking);
    const counts = await this.raw('rev-list', '--left-right', '--count', head + '...' + upstream);
    if (!/^\d+\s+\d+$/.test(counts)) throw new TargetError('UNKNOWN_RELATION');
    const [ahead, behind] = counts.split(/\s+/).map(Number) as [number, number];
    return { head, upstream, ahead, behind };
  }

  private async checkRemoteTree(upstream: string) {
    const guarded = await this.raw(
      'ls-tree',
      '-r',
      '-z',
      '--name-only',
      upstream,
      '--',
      '.nexnote',
    );
    if (guarded.split('\0').some((file) => file && !file.startsWith('.nexnote/metadata/')))
      throw new TargetError('MIGRATION_REMOTE_CONFIG');
  }
  async integrate(target: SyncTarget, mode: 'merge' | 'rebase', head: string, upstream: string) {
    const current = await this.fetch(target);
    if (current.head !== head || current.upstream !== upstream || !current.ahead || !current.behind)
      throw new TargetError('TARGET_DRIFT');
    await this.checkRemoteTree(upstream);
    const ignored = (
      await this.raw('ls-files', '--others', '--ignored', '--exclude-standard', '-z')
    )
      .split('\0')
      .filter(Boolean);
    if (ignored.length) {
      const incoming = (await this.raw('ls-tree', '-r', '--name-only', '-z', upstream))
        .split('\0')
        .filter(Boolean);
      const normalize = (p: string) => (process.platform === 'win32' ? p.toLowerCase() : p);
      const ignoredPaths = new Set(ignored.map(normalize));
      const ignoredDirs = new Set<string>();
      for (const file of ignoredPaths) {
        let slash = file.indexOf('/');
        while (slash !== -1) {
          ignoredDirs.add(file.slice(0, slash));
          slash = file.indexOf('/', slash + 1);
        }
      }
      for (const path of incoming.map(normalize)) {
        let parent = path;
        while (parent.includes('/')) {
          parent = parent.slice(0, parent.lastIndexOf('/'));
          if (ignoredPaths.has(parent)) throw new TargetError('IGNORED_FILE_AT_RISK');
        }
        if (ignoredDirs.has(path) || ignoredPaths.has(path))
          throw new TargetError('IGNORED_FILE_AT_RISK');
      }
    }
    const ref = 'refs/nexnote/recovery/' + this.tx.operationId;
    await this.raw('update-ref', ref, head, '0'.repeat(head.length));
    await this.check(target);
    if (
      (await this.raw('status', '--porcelain=v1', '-z')) ||
      (await this.raw('rev-parse', 'HEAD')) !== head ||
      (await this.raw('rev-parse', target.tracking)) !== upstream
    )
      throw new TargetError('TARGET_DRIFT');
    const options = ['-c', 'rerere.enabled=false', '-c', 'rerere.autoupdate=false'];
    if (mode === 'merge')
      await this.raw(
        ...options,
        'merge',
        '--no-edit',
        '--no-autostash',
        '--no-overwrite-ignore',
        upstream,
      );
    else await this.raw(...options, 'rebase', '--no-autostash', '--no-update-refs', upstream);
    await this.check(target);
    await this.raw('merge-base', '--is-ancestor', upstream, 'HEAD');
    if (mode === 'merge') await this.raw('merge-base', '--is-ancestor', head, 'HEAD');
    if (
      (await this.raw('ls-files', '-u', '-z')) ||
      (await this.raw('status', '--porcelain=v1', '-z'))
    )
      throw new TargetError('INTEGRATION_UNVERIFIED');
  }
  async fastForward(target: SyncTarget, head: string, upstream: string, removed: string[] = []) {
    await this.check(target);
    const changes = (await this.raw('status', '--porcelain=v1', '-z')).split('\0').filter(Boolean);
    if (changes.some((line) => !removed.some((path) => line === ' D ' + path)))
      throw new TargetError('WORKTREE_DIRTY');
    if (
      (await this.raw('rev-parse', 'HEAD')) !== head ||
      (await this.raw('rev-parse', target.tracking)) !== upstream
    )
      throw new TargetError('TARGET_DRIFT');
    await this.checkRemoteTree(upstream);
    await this.raw('merge', '--ff-only', '--no-autostash', '--no-overwrite-ignore', upstream);
    await this.check(target);
    if ((await this.raw('rev-parse', 'HEAD')) !== upstream)
      throw new TargetError('INTEGRATION_UNVERIFIED');
  }

  async push(target: SyncTarget, head: string, upstream: string) {
    await this.check(target);
    if (
      (await this.remoteOid(target)) !== upstream ||
      (await this.raw('rev-parse', 'HEAD')) !== head
    )
      throw new TargetError('TARGET_DRIFT');
    const endpoint = this.endpoint(target);
    await this.rawRemote(
      endpoint,
      'push',
      '--no-follow-tags',
      '--recurse-submodules=no',
      endpoint,
      head + ':' + target.destination,
    );
    await this.check(target);
    if ((await this.remoteOid(target)) !== head) throw new TargetError('PUSH_UNVERIFIED');
    if ((await this.raw('rev-parse', target.tracking)) !== head)
      await this.raw('update-ref', target.tracking, head, upstream);
  }

  private async remoteOid(target: SyncTarget) {
    const endpoint = this.endpoint(target);
    const [oid, ref] = single(
      await this.rawRemote(endpoint, 'ls-remote', '--refs', endpoint, target.destination),
    ).split('\t');
    if (ref !== target.destination) throw new TargetError('TARGET_DRIFT');
    return oid;
  }
}
