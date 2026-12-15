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
  constructor(
    private readonly git: SimpleGit,
    private readonly tx: Transaction,
  ) {}

  private async raw(...args: string[]) {
    this.tx.assertHeld();
    const output = await this.git.raw(args);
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
    await this.raw(
      'fetch',
      '--no-tags',
      '--no-recurse-submodules',
      this.endpoint(target),
      target.destination + ':' + target.tracking,
    );
    await this.check(target);
    const head = await this.raw('rev-parse', '--verify', 'HEAD');
    const upstream = await this.raw('rev-parse', '--verify', target.tracking);
    const counts = await this.raw('rev-list', '--left-right', '--count', head + '...' + upstream);
    if (!/^\d+\s+\d+$/.test(counts)) throw new TargetError('UNKNOWN_RELATION');
    const [ahead, behind] = counts.split(/\s+/).map(Number) as [number, number];
    return { head, upstream, ahead, behind };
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
    await this.raw(
      'push',
      '--no-follow-tags',
      '--recurse-submodules=no',
      this.endpoint(target),
      head + ':' + target.destination,
    );
    await this.check(target);
    if ((await this.remoteOid(target)) !== head) throw new TargetError('PUSH_UNVERIFIED');
    if ((await this.raw('rev-parse', target.tracking)) !== head)
      await this.raw('update-ref', target.tracking, head, upstream);
  }

  private async remoteOid(target: SyncTarget) {
    const [oid, ref] = single(
      await this.raw('ls-remote', '--refs', this.endpoint(target), target.destination),
    ).split('\t');
    if (ref !== target.destination) throw new TargetError('TARGET_DRIFT');
    return oid;
  }
}
