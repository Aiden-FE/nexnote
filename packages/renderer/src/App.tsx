import { useCallback, useEffect, useState } from 'react';
import type { RecentVaultEntry, VaultInfo } from '@nexnote/shared';
import { invoke, onEvent } from './lib/ipc';
import { ThemeProvider } from './theme/ThemeProvider';
import { VaultContext } from './shell/vault-context';
import { WorkspaceView } from './shell/WorkspaceView';
import { OnboardingWizard } from './onboarding/OnboardingWizard';
import { CommandPalette } from './palette/CommandPalette';
import { AiGlobalLayer } from './features/ai';
import {
  closeTranslationWorkbench,
  TranslationLayer,
  useTranslationStore,
} from './features/ai/translation';
import { SearchPanel, useJumpToInjection } from './features/search';
import { useSettingsBootstrap } from './hooks/use-settings-effects';
import { useShortcutRuntime } from './shortcuts/use-shortcut-runtime';
import { useI18n } from './lib/i18n';
import { useTabStore } from './stores/tab-store';

type StartupState =
  | { phase: 'loading' }
  | { phase: 'onboarding'; recent: RecentVaultEntry[] }
  | { phase: 'ready'; vault: VaultInfo };

function App() {
  const t = useI18n();
  const [state, setState] = useState<StartupState>({ phase: 'loading' });
  const [vaultWizardOpen, setVaultWizardOpen] = useState(false);
  const [workspaceRecents, setWorkspaceRecents] = useState<RecentVaultEntry[]>([]);

  const refresh = useCallback(async (): Promise<void> => {
    try {
      const startup = await invoke('vault:getState');
      if (startup.mode === 'ready') {
        setState({ phase: 'ready', vault: startup.vault });
      } else {
        setState({ phase: 'onboarding', recent: startup.recent });
      }
    } catch (e) {
      console.error('[app] 读取启动状态失败', e);
      setState({ phase: 'onboarding', recent: [] });
    }
  }, []);

  useEffect(() => {
    // 首次加载为异步 IPC 拉取，setState 均在 await 之后（非同步级联渲染）
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void refresh();
    return onEvent('vault:changed', () => {
      useTranslationStore.getState().selection?.onClose();
      useTranslationStore.getState().document?.onClose();
      closeTranslationWorkbench();
      setVaultWizardOpen(false);
      useTabStore.getState().resetForVault();
      void refresh();
    });
  }, [refresh]);

  const refreshWorkspaceRecents = useCallback(async (): Promise<void> => {
    try {
      setWorkspaceRecents(await invoke('vault:listRecent'));
    } catch {
      setWorkspaceRecents([]);
    }
  }, []);

  const openVaultWizard = useCallback((): void => {
    setWorkspaceRecents([]);
    setVaultWizardOpen(true);
    void refreshWorkspaceRecents();
  }, [refreshWorkspaceRecents]);

  const dismissVaultWizard = useCallback((): void => {
    setVaultWizardOpen(false);
  }, []);

  // DEV-016：设置系统启动（全局设置加载 + 主题迁移 + 视觉效果应用）
  useSettingsBootstrap();
  // DEV-016：全局快捷键运行时（替代硬编码 ⌘K/⌘S/⌘⇧F）
  useShortcutRuntime();
  useJumpToInjection();

  return (
    <ThemeProvider>
      <VaultContext.Provider value={state.phase === 'ready' ? state.vault : null}>
        {state.phase === 'loading' && (
          <div className="flex h-full w-full items-center justify-center bg-background text-sm text-muted-foreground">
            {t('app.startup.loading')}
          </div>
        )}
        {state.phase === 'onboarding' && (
          <OnboardingWizard recent={state.recent} onRecentsChanged={() => void refresh()} />
        )}
        {state.phase === 'ready' && (
          <>
            {/* 暂时隐藏而不卸载，以保留编辑器与当前工作区的会话状态。 */}
            <div className="h-full w-full" hidden={vaultWizardOpen}>
              <WorkspaceView vault={state.vault} onCreateVault={openVaultWizard} />
            </div>
            {vaultWizardOpen && (
              <OnboardingWizard
                recent={workspaceRecents}
                onRecentsChanged={() => void refreshWorkspaceRecents()}
                onDismiss={dismissVaultWizard}
              />
            )}
          </>
        )}
        <CommandPalette />
        <TranslationLayer />
        <AiGlobalLayer />
        <SearchPanel />
      </VaultContext.Provider>
    </ThemeProvider>
  );
}

export default App;
