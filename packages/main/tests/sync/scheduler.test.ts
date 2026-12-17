import { expect, it, vi, afterEach } from 'vitest';
import { AutoSyncScheduler } from '../../src/sync/scheduler';

afterEach(() => vi.useRealTimers());

it('E1: default is 300 s, paused stays paused across wake and online', async () => {
  vi.useFakeTimers();
  const run = vi.fn(async () => {});
  const scheduler = new AutoSyncScheduler(run);
  scheduler.configure();
  await vi.advanceTimersByTimeAsync(299999);
  expect(run).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1);
  expect(run).toHaveBeenCalledOnce();
  scheduler.configure(0);
  scheduler.trigger('online');
  scheduler.trigger('resume');
  await vi.advanceTimersByTimeAsync(900000);
  expect(scheduler.state.phase).toBe('paused');
  expect(run).toHaveBeenCalledOnce();
});

it('E2: 100 requests queued together, 100 while running, at most one follow-up', async () => {
  vi.useFakeTimers();
  let start!: () => void;
  let release!: () => void;
  const run = vi.fn(async (begin: (id: string) => void) => {
    start = () => begin('id');
    await new Promise<void>((resolve) => {
      release = resolve;
    });
  });
  const s = new AutoSyncScheduler(run);
  s.configure(1);
  for (let i = 0; i < 100; i++) s.trigger('online');
  expect(run).toHaveBeenCalledOnce();
  start();
  for (let i = 0; i < 100; i++) s.trigger('resume');
  release();
  await vi.advanceTimersByTimeAsync(0);
  expect(run).toHaveBeenCalledTimes(2);
  start();
  s.trigger('resume');
  release();
  await vi.advanceTimersByTimeAsync(0);
  expect(run).toHaveBeenCalledTimes(2);
  expect(s.state.phase).toBe('scheduled');
});

it('E9: transient failure backs off and resets, unsafe state stays blocked', async () => {
  vi.useFakeTimers();
  const run = vi
    .fn()
    .mockRejectedValueOnce(Error('network down'))
    .mockRejectedValueOnce(Error('network down'))
    .mockResolvedValueOnce(undefined)
    .mockRejectedValueOnce(Object.assign(Error('diverged'), { code: 'DIVERGED' }));
  const s = new AutoSyncScheduler(run);
  s.configure(1);
  await vi.advanceTimersByTimeAsync(1000);
  expect(s.state.phase).toBe('backoff');
  expect(s.state.dueAt! - Date.now()).toBe(1000);
  await vi.advanceTimersByTimeAsync(2999);
  expect(run).toHaveBeenCalledTimes(2);
  await vi.advanceTimersByTimeAsync(1);
  expect(s.state.phase).toBe('scheduled');
  await vi.advanceTimersByTimeAsync(1000);
  expect(s.state.phase).toBe('blocked');
  s.trigger('online');
  await vi.advanceTimersByTimeAsync(60000);
  expect(run).toHaveBeenCalledTimes(4);
});

it('E7: cancellation during drain cannot permanently block reopening', async () => {
  vi.useFakeTimers();
  const run = vi
    .fn()
    .mockRejectedValueOnce(Object.assign(Error('cancelled'), { code: 'VAULT_SWITCHING' }))
    .mockResolvedValue(undefined);
  const old = new AutoSyncScheduler(run);
  old.configure();
  old.trigger('resume');
  await vi.advanceTimersByTimeAsync(0);
  const reopened = new AutoSyncScheduler(run);
  reopened.configure(300, old.state);
  reopened.trigger('online');
  await vi.advanceTimersByTimeAsync(0);
  expect(run).toHaveBeenCalledTimes(2);
  expect(reopened.state.phase).toBe('scheduled');
});
it('retries a dropped transport on online', async () => {
  vi.useFakeTimers();
  const run = vi
    .fn()
    .mockRejectedValueOnce(Error('fatal: the remote end hung up unexpectedly'))
    .mockResolvedValue(undefined);
  const s = new AutoSyncScheduler(run);
  s.configure();
  s.trigger('resume');
  await vi.advanceTimersByTimeAsync(0);
  expect(s.state.phase).toBe('backoff');
  s.trigger('online');
  await vi.advanceTimersByTimeAsync(0);
  expect(s.state.phase).toBe('scheduled');
});

it.each(['restart', 'online', 'timer'] as const)(
  'rechecks a prolonged lease block on %s without losing the request',
  async (mode) => {
    vi.useFakeTimers();
    let held = true;
    const run = vi.fn(async () => {
      if (held) throw Object.assign(Error('locked'), { code: 'LOCK_BLOCKED' });
    });
    const app = new AutoSyncScheduler(run);
    app.configure(300);
    app.trigger('timer');
    await vi.advanceTimersByTimeAsync(35000);
    expect(app.state.phase).toBe('blocked');
    const before = run.mock.calls.length;
    held = false;
    if (mode === 'restart') app.configure(300, app.state);
    if (mode === 'online') app.trigger('online');
    await vi.advanceTimersByTimeAsync(mode === 'timer' ? 310000 : 100);
    expect(run.mock.calls.length).toBe(before + 1);
    expect(app.state.phase).toBe('scheduled');
    app.stop();
  },
);

it.each([
  ['Failed to connect to 127.0.0.1 port 40123', 'backoff', 'NETWORK'],
  ['unable to access http://localhost:40309/: Connection refused', 'backoff', 'NETWORK'],
  ['The requested URL returned error: 403', 'blocked', 'AUTH_REQUIRED'],
  ['The requested URL returned error: 503', 'backoff', 'NETWORK'],
  ['HTTP 401 Unauthorized', 'blocked', 'AUTH_REQUIRED'],
])(
  'E9: classifies transport diagnostics without treating ports as credentials: %s',
  async (message, phase, code) => {
    vi.useFakeTimers();
    const scheduler = new AutoSyncScheduler(async () => {
      throw Error(message);
    });
    scheduler.configure();
    scheduler.trigger('resume');
    await vi.advanceTimersByTimeAsync(0);
    expect(scheduler.state).toMatchObject({ phase, code });
  },
);

it.each([
  '推送失败。请检查远程地址、网络、SSH key 或 HTTPS 凭证：fatal: unable to access https://github.com/example/repo.git/: schannel: server closed abruptly (missing close_notify)',
  '推送失败。请检查远程地址、网络、SSH key 或 HTTPS 凭证：fatal: unable to access https://github.com/example/repo.git/: Recv failure: Connection was reset',
  'fatal: unable to access https://github.com/example/repo.git/: Connection was reset',
])(
  'E9: treats TLS and connection reset failures as retryable network errors: %s',
  async (message) => {
    vi.useFakeTimers();
    const scheduler = new AutoSyncScheduler(async () => {
      throw Object.assign(Error(message), { code: 'REMOTE_OPERATION_FAILED' });
    });
    scheduler.configure();
    scheduler.trigger('resume');
    await vi.advanceTimersByTimeAsync(0);
    expect(scheduler.state).toMatchObject({ phase: 'backoff', code: 'NETWORK', retries: 1 });
  },
);

it('E9: respects stable NETWORK_ERROR and AUTH_FAILED codes without guessing from text', async () => {
  vi.useFakeTimers();
  const network = new AutoSyncScheduler(async () => {
    throw Object.assign(Error('remote transport stopped'), { code: 'NETWORK_ERROR' });
  });
  network.configure();
  network.trigger('resume');
  await vi.advanceTimersByTimeAsync(0);
  expect(network.state).toMatchObject({ phase: 'backoff', code: 'NETWORK' });

  const auth = new AutoSyncScheduler(async () => {
    throw Object.assign(Error('remote transport stopped'), { code: 'AUTH_FAILED' });
  });
  auth.configure();
  auth.trigger('resume');
  await vi.advanceTimersByTimeAsync(0);
  expect(auth.state).toMatchObject({ phase: 'blocked', code: 'AUTH_FAILED' });
});

it.each(['ECONNRESET', 'ENOTFOUND', 'EAI_AGAIN', 'ENETUNREACH'])(
  'E9: treats Node network code %s as a retryable transport failure',
  async (code) => {
    vi.useFakeTimers();
    const scheduler = new AutoSyncScheduler(async () => {
      throw Object.assign(Error('transport aborted'), { code });
    });
    scheduler.configure();
    scheduler.trigger('resume');
    await vi.advanceTimersByTimeAsync(0);
    expect(scheduler.state).toMatchObject({ phase: 'backoff', code: 'NETWORK' });
  },
);

it('coalesces a 500-file watcher burst without 500 persistent schedule and status writes', async () => {
  const observe = vi.fn();
  let release!: () => void;
  const active = new Promise<void>((resolve) => {
    release = resolve;
  });
  const scheduler = new AutoSyncScheduler(async (begin) => {
    begin('one');
    await active;
  }, observe);
  scheduler.configure();
  for (let i = 0; i < 500; i++) scheduler.trigger('external');
  const count = observe.mock.calls.length;
  expect(scheduler.state.rerunRequested).toBe(true);
  release();
  scheduler.stop();
  expect(count).toBe(4);
});
