import { randomUUID } from 'node:crypto';
type Trigger = 'timer' | 'online' | 'resume' | 'external' | 'write' | 'retry' | 'restart';
export interface ScheduleState {
  phase: 'idle' | 'scheduled' | 'pending' | 'running' | 'backoff' | 'blocked' | 'paused';
  requestId?: string;
  operationId?: string;
  parentOperationId?: string;
  firstAt?: number;
  lastAt?: number;
  dueAt?: number;
  sources: Trigger[];
  retries: number;
  code?: string;
  rerunRequested: boolean;
}

function initial(phase: ScheduleState['phase']): ScheduleState {
  return { phase, sources: [], retries: 0, rerunRequested: false };
}
function failure(error: unknown) {
  const code = (error as { code?: string })?.code;
  const text = String(error);
  if (
    /authentication failed|permission denied|could not read username|(?:HTTP(?:\/\d(?:\.\d)?)?|returned error:|status(?: code)?:?)\s*40[13]\b|\b40[13] (?:unauthorized|forbidden)/i.test(
      text,
    )
  )
    return 'AUTH_REQUIRED';
  if (
    /network|remote end hung up|unexpected disconnect|could not resolve|couldn't connect|failed to connect|connection (?:reset|refused)|timed? out|ECONN|ENETUNREACH|(?:HTTP(?:\/\d(?:\.\d)?)?|returned error:|status(?: code)?:?)\s*50[234]\b/i.test(
      text,
    )
  )
    return 'NETWORK';
  return code ?? 'SYNC_FAILED';
}

export class AutoSyncScheduler {
  state = initial('idle');
  private timer?: ReturnType<typeof setTimeout>;
  private generation = 0;
  private interval = 0;
  private requested?: number;
  private active = false;
  private lockSince?: number;
  constructor(
    private readonly run: (started: (id: string) => void) => Promise<unknown>,
    private readonly observe: (state: ScheduleState) => void = () => {},
  ) {}

  configure(seconds = 300, restored?: ScheduleState) {
    if (this.active) {
      this.requested = seconds;
      return;
    }
    this.stop();
    this.interval = Number.isFinite(seconds) ? Math.max(0, Math.round(seconds)) * 1000 : 300000;
    if (!this.interval) {
      this.set(initial('paused'));
      return;
    }
    if (restored?.phase === 'blocked' && restored.code !== 'VAULT_SWITCHING') {
      this.set(restored);
      if (restored.code === 'LOCK_BLOCKED') this.arm(0, 'restart');
      return;
    }
    if (restored && ['running', 'pending', 'backoff'].includes(restored.phase)) {
      this.set({ ...restored, phase: 'backoff', rerunRequested: false });
      this.arm(Math.max(0, (restored.dueAt ?? Date.now()) - Date.now()), 'restart');
    } else this.schedule();
  }

  stop() {
    ++this.generation;
    clearTimeout(this.timer);
    this.interval = 0;
    this.requested = undefined;
    this.lockSince = undefined;
    this.active = false;
    this.state = initial('paused');
  }

  private set(next: ScheduleState) {
    this.state = next;
    this.observe(next);
  }

  private arm(delay: number, source: Trigger) {
    clearTimeout(this.timer);
    const generation = this.generation;
    this.timer = setTimeout(() => {
      if (generation === this.generation) this.trigger(source);
    }, delay);
    this.timer.unref?.();
  }

  private schedule() {
    this.lockSince = undefined;
    this.set({ ...initial('scheduled'), dueAt: Date.now() + this.interval });
    this.arm(this.interval, 'timer');
  }

  manualSuccess() {
    if (this.interval && !this.active) this.schedule();
  }
  trigger(source: Trigger) {
    if (!this.interval) return;
    if (
      this.state.phase === 'blocked' &&
      (this.state.code !== 'LOCK_BLOCKED' ||
        !['retry', 'restart', 'resume', 'online'].includes(source))
    )
      return;
    if (this.state.phase === 'backoff' && !['retry', 'online', 'restart'].includes(source)) return;
    const now = Date.now();
    const next = {
      ...this.state,
      requestId: this.state.requestId ?? randomUUID(),
      firstAt: this.state.firstAt ?? now,
      lastAt: now,
      sources: [...new Set([...this.state.sources, source])],
    };
    if (this.active) {
      const rerunRequested = this.state.phase === 'running' || this.state.rerunRequested;
      if (rerunRequested === this.state.rerunRequested && this.state.sources.includes(source)) {
        // The durable request already represents this trigger. Persist the latest
        // timestamp with the next transition instead of rewriting it per file.
        this.state = { ...next, rerunRequested };
      } else this.set({ ...next, rerunRequested });
      return;
    }
    clearTimeout(this.timer);
    this.set({ ...next, phase: 'pending', dueAt: undefined });
    void this.dispatch(false);
  }

  private async dispatch(followup: boolean) {
    const generation = this.generation;
    this.active = true;
    let failed: string | undefined;
    try {
      await this.run((operationId) => {
        if (generation === this.generation)
          this.set({ ...this.state, phase: 'running', operationId });
      });
    } catch (error) {
      failed = failure(error);
    }
    if (generation !== this.generation) return;
    this.active = false;
    if (this.requested !== undefined) {
      this.configure(this.requested);
      return;
    }
    if (failed === 'VAULT_SWITCHING') {
      this.schedule();
      return;
    }
    if (failed) {
      const lock = failed === 'LOCK_BLOCKED';
      if (lock) this.lockSince ??= Date.now();
      const retries = this.state.retries + 1;
      const retry = lock ? Date.now() - this.lockSince! < 30000 : failed === 'NETWORK';
      const delay = lock
        ? Math.min(250 * 2 ** (retries - 1), 2000)
        : this.interval * Math.min(2 ** (retries - 1), 4);
      this.set({
        ...this.state,
        phase: retry ? 'backoff' : 'blocked',
        code: failed,
        retries,
        dueAt: retry ? Date.now() + delay : lock ? Date.now() + this.interval : undefined,
      });
      if (retry) this.arm(delay, 'retry');
      else if (lock) this.arm(this.interval, 'retry');
      return;
    }
    if (!followup && this.state.rerunRequested) {
      this.set({
        ...this.state,
        requestId: randomUUID(),
        parentOperationId: this.state.operationId,
        operationId: undefined,
        phase: 'pending',
        rerunRequested: false,
      });
      await this.dispatch(true);
    } else this.schedule();
  }
}
