import type { VaultInfo } from '@nexnote/shared';
import { ensureVault, validateVaultRoot, vaultInfoFor } from './vault-manager';
import type { AppStore } from './app-store';
import type { WindowManager } from '../window';
import { VaultCoordinator, type Transaction } from '../sync/coordinator';

/**
 * 当前窗口绑定的 vault 会话（一个窗口 = 一个 vault；多窗口在 DEV-019 后扩展为按窗口隔离）。
 * open/close 会广播 vault:changed 事件给渲染层。
 */
export class VaultSession {
  private currentVault: VaultInfo | null = null;
  private transitions: Promise<void> = Promise.resolve();
  private revision = 0;
  readonly coordinator: VaultCoordinator;

  constructor(
    private readonly deps: {
      appStore: AppStore;
      windows: WindowManager;
      coordinator?: VaultCoordinator;
      preflight?: (root: string) => Promise<{ preserve: boolean }>;
      resumeWrites?: (root: string) => Promise<void>;
      flushEditors?: () => Promise<void>;
      freezeInput?: () => () => void;
      /** vault 变化回调（DEV-003 文件监视等外部联动；open 时先完成初始化再提交 session） */
      onChanged?: (vault: VaultInfo | null) => void | Promise<void>;
    },
  ) {
    this.coordinator = deps.coordinator ?? new VaultCoordinator();
  }

  get generation() {
    return this.revision;
  }

  private transition<T>(change: (tx?: Transaction) => Promise<T>): Promise<T> {
    const next = this.transitions.then(async () => {
      const previous = this.currentVault;
      if (!previous) return change();
      const resume = this.deps.freezeInput?.();
      try {
        await this.deps.resumeWrites?.(previous.root);
        await this.deps.flushEditors?.();
        return await this.coordinator.drain(previous.root, change);
      } finally {
        resume?.();
      }
    });
    this.transitions = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  prepareExit(finish: () => Promise<void> = async () => {}) {
    return this.transition(finish);
  }

  getCurrent(): VaultInfo | null {
    return this.currentVault;
  }

  async open(
    root: string,
    beforeCommit?: (candidate: VaultInfo, tx: Transaction) => Promise<void>,
  ): Promise<VaultInfo> {
    return this.transition(async (drain) => {
      const safe = await validateVaultRoot(root);
      await this.deps.preflight?.(safe);
      if (safe !== this.currentVault?.root) await this.deps.resumeWrites?.(safe);
      const bind = (tx: Transaction) => this.bind(safe, tx, beforeCommit);
      return safe === this.currentVault?.root
        ? bind(drain!)
        : this.coordinator.run(safe, 'initialize', bind);
    });
  }

  private async bind(
    root: string,
    tx: Transaction,
    beforeCommit?: (candidate: VaultInfo, tx: Transaction) => Promise<void>,
  ): Promise<VaultInfo> {
    const state = await this.deps.preflight?.(root);
    tx.assertHeld();
    const info = state?.preserve ? vaultInfoFor(root) : await ensureVault(root);
    // Guard/preflight belongs to the same transaction as index/watch binding. Until it
    // resolves, getCurrent/lastVault/broadcast must continue exposing the old session.
    if (!state?.preserve) await beforeCommit?.(info, tx);
    tx.assertHeld();
    // 原子性：guard/index/watch/git 等初始化全部成功后才提交 currentVault/持久化/广播。
    const previous = this.currentVault;
    try {
      await this.deps.onChanged?.(info);
    } catch (e) {
      // 失败不上线：保留旧 session，并把外部联动（索引等）回滚到旧 root。
      try {
        await this.deps.onChanged?.(previous);
      } catch {
        /* 回滚尽力而为，不掩盖原始错误 */
      }
      throw e;
    }
    this.currentVault = info;
    this.revision++;
    this.deps.appStore.setLastVault(info.root);
    this.deps.appStore.touchRecent(info.root);
    this.emitChanged();
    return info;
  }

  close(): Promise<void> {
    return this.transition(async () => {
      await this.deps.onChanged?.(null);
      this.currentVault = null;
      this.revision++;
      this.deps.appStore.setLastVault(null);
      this.emitChanged();
    });
  }

  /** 启动时恢复上次 vault；目录已不存在则静默跳过并清除记录。 */
  async restoreLast(
    beforeCommit?: (candidate: VaultInfo, tx: Transaction) => Promise<void>,
  ): Promise<VaultInfo | null> {
    const last = this.deps.appStore.get().lastVaultPath;
    if (!last) return null;
    let safe: string;
    try {
      safe = await validateVaultRoot(last);
    } catch {
      this.deps.appStore.setLastVault(null);
      return null;
    }
    return this.open(safe, beforeCommit);
  }

  private emitChanged(): void {
    this.deps.windows.sendToMainWindow('vault:changed', { vault: this.currentVault });
  }
}
