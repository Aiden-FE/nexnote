import { DEFAULT_SHORTCUTS } from '@nexnote/shared';
import { useUiStore } from '../../../stores/ui-store';
import { useSettingsStore } from '../../../stores/settings-store';

export const AI_CHAT_COMMAND_ID = 'ai.toggleChat';

export function useAiChatShortcutLabel(): string | undefined {
  const overrides = useSettingsStore((s) => s.global?.shortcuts);
  const custom = overrides?.find((entry) => entry.commandId === AI_CHAT_COMMAND_ID);
  if (custom?.disabled) return undefined;
  const key =
    custom?.key || DEFAULT_SHORTCUTS.find((entry) => entry.commandId === AI_CHAT_COMMAND_ID)?.key;
  return key?.replace('Mod', navigator.platform.startsWith('Mac') ? 'Cmd' : 'Ctrl');
}

let focusBeforeChat: HTMLElement | null = null;

export function toggleAiChat(): void {
  const ui = useUiStore.getState();
  const target = document.querySelector<HTMLElement>(
    '[data-testid="chat-input"], [data-testid="ai-dock-configure"]',
  );
  const dockShown = ui.compactMode ? ui.compactDockOpen : ui.dockVisible;
  const showingAi = dockShown && (!ui.activeDockPanelId || ui.activeDockPanelId === 'ai-chat');
  if (showingAi) {
    ui.setDockVisible(false);
    const previous = focusBeforeChat;
    focusBeforeChat = null;
    requestAnimationFrame(() => {
      const current = useUiStore.getState();
      if (current.compactMode ? current.compactDockOpen : current.dockVisible) return;
      const restore = previous?.isConnected
        ? previous
        : document.querySelector<HTMLElement>('[data-testid="open-ai-dock"]');
      restore?.focus();
    });
    return;
  }

  const focused = document.activeElement;
  if (focused instanceof HTMLElement && !focused.closest('[data-testid="right-dock"]'))
    focusBeforeChat = focused;
  ui.setActiveDockPanel('ai-chat');
  if (target) target.focus();
  else useUiStore.setState({ aiChatFocusRequested: true });
}
