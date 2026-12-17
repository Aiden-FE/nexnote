import { describe, expect, it } from 'vitest';
import { DEFAULT_SHORTCUTS, defaultGlobalSettings } from './settings';

describe('DEFAULT_SHORTCUTS 页签循环切换（DEV-022）', () => {
  it('登记 tab.next / tab.prev 为 Ctrl+Tab / Ctrl+Shift+Tab', () => {
    expect(DEFAULT_SHORTCUTS.find((s) => s.commandId === 'tab.next')?.key).toBe('Ctrl+Tab');
    expect(DEFAULT_SHORTCUTS.find((s) => s.commandId === 'tab.prev')?.key).toBe('Ctrl+Shift+Tab');
  });

  it('默认全局设置携带 tab 循环切换绑定（进入快捷键设置分区）', () => {
    const shortcuts = defaultGlobalSettings().shortcuts;
    expect(
      shortcuts.some((s) => s.commandId === 'tab.next' && s.key === 'Ctrl+Tab' && !s.disabled),
    ).toBe(true);
    expect(
      shortcuts.some(
        (s) => s.commandId === 'tab.prev' && s.key === 'Ctrl+Shift+Tab' && !s.disabled,
      ),
    ).toBe(true);
  });
});

describe('DEFAULT_SHORTCUTS 文档打印（codex/print-docs）', () => {
  it('登记 document.print 为 Mod+P', () => {
    expect(DEFAULT_SHORTCUTS.find((s) => s.commandId === 'document.print')?.key).toBe('Mod+P');
  });
});

describe('产品级网络配置默认值', () => {
  it('所有分场景开关默认关闭，代理策略保留 system 作为显式启用的默认值', () => {
    const network = defaultGlobalSettings().network;
    expect(network.mode).toBe('system');
    expect(network.applyToAi).toBe(false);
    expect(network.applyToGit).toBe(false);
    expect(network.applyToUpdates).toBe(false);
    expect(network.applyToApp).toBe(false);
    expect(network.aiProxy).toBeNull();
    expect(network.gitProxy).toBeNull();
  });
});
