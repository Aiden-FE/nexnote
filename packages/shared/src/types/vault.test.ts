import { describe, expect, it } from 'vitest';
import { defaultVaultLayout } from './vault';

describe('defaultVaultLayout', () => {
  it('05 · Relay：宽屏默认打开上下文台，保留单 tab 栈并移除旧 split 字段', () => {
    const layout = defaultVaultLayout() as unknown as Record<string, unknown>;

    expect(layout.dockVisible).toBe(true);
    expect(layout.dockWidth).toBe(340);
    expect(layout.splitEnabled).toBeUndefined();
    expect(layout.splitRatio).toBeUndefined();
  });

  it('每次返回独立的目录折叠数组', () => {
    expect(defaultVaultLayout().treeCollapsedDirs).not.toBe(defaultVaultLayout().treeCollapsedDirs);
  });

  it('tab 顺序持久化字段缺省为空数组（DEV-022）', () => {
    const layout = defaultVaultLayout();
    expect(layout.tabOrder).toEqual([]);
    expect(defaultVaultLayout().tabOrder).not.toBe(defaultVaultLayout().tabOrder);
  });
});
