import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SettingsService, normalizeStoredGlobal } from '../src/settings/settings-service';
import { validatePayload } from '../src/ipc/validation';
import {
  defaultGlobalSettings,
  defaultVaultSettings,
  mergeGlobalPatch,
  mergeVaultPatch,
  normalizeShortcut,
} from '@nexnote/shared';

let tmp: string;
let filePath: string;

beforeEach(async () => {
  tmp = await mkdtemp(path.join(tmpdir(), 'nexnote-settings-test-'));
  filePath = path.join(tmp, 'settings.json');
});

afterEach(async () => {
  await rm(tmp, { recursive: true, force: true });
});

describe('首次启动按系统语言初始化（ADR-0023）', () => {
  it('无设置文件时按注入的初始语言生成默认值', async () => {
    const en = new SettingsService(path.join(tmp, 'en.json'), 'en-US');
    expect(en.get().appearance.language).toBe('en-US');
    const zh = new SettingsService(path.join(tmp, 'zh.json'), 'zh-CN');
    expect(zh.get().appearance.language).toBe('zh-CN');
  });

  it('已有设置文件时以文件值为准，不被初始语言覆盖', async () => {
    const file = path.join(tmp, 'existing.json');
    const { writeFile } = await import('node:fs/promises');
    await writeFile(file, JSON.stringify({ appearance: { language: 'zh-CN' } }));
    const service = new SettingsService(file, 'en-US');
    expect(service.get().appearance.language).toBe('zh-CN');
  });

  it('defaultGlobalSettings 接受显式语言，未提供时回退 zh-CN', () => {
    expect(defaultGlobalSettings('en-US').appearance.language).toBe('en-US');
    expect(defaultGlobalSettings().appearance.language).toBe('zh-CN');
  });
});

describe('normalizeStoredGlobal', () => {
  it('空输入返回默认全局设置', () => {
    expect(normalizeStoredGlobal(null)).toEqual(defaultGlobalSettings());
    expect(normalizeStoredGlobal({})).toEqual(defaultGlobalSettings());
  });

  it('旧设置缺少分场景开关时全部归一化为关闭', () => {
    const legacy = normalizeStoredGlobal({
      network: { mode: 'http', host: 'proxy.local', port: 8080 },
    });
    expect(legacy.network.applyToAi).toBe(false);
    expect(legacy.network.applyToGit).toBe(false);
    expect(legacy.network.applyToUpdates).toBe(false);
    expect(legacy.network.applyToApp).toBe(false);
  });

  it('已持久化的旧 AI/Git 开关保持原值，新增开关默认关闭', () => {
    const existing = normalizeStoredGlobal({
      network: { applyToAi: true, applyToGit: true },
    });
    expect(existing.network.applyToAi).toBe(true);
    expect(existing.network.applyToGit).toBe(true);
    expect(existing.network.applyToUpdates).toBe(false);
    expect(existing.network.applyToApp).toBe(false);
  });

  it('对非法字段值回退默认并保留合法字段', () => {
    const base = defaultGlobalSettings();
    expect(
      normalizeStoredGlobal({
        appearance: { theme: 'neon', uiFontSize: 3 },
        git: { useSystemGit: true },
      }),
    ).toMatchObject({
      // 非法 theme 回退 system；越界 uiFontSize clamp 到下限 10
      appearance: { theme: 'system', uiFontSize: 10 },
      git: { useSystemGit: true },
    });
    expect(base).toBeTruthy();
  });

  it('剪裁快捷键列表并丢弃非法项', () => {
    const global = normalizeStoredGlobal({
      shortcuts: [
        { commandId: 'app.save', key: '⌘S', disabled: false },
        { commandId: 'bogus.no.key', key: '', disabled: false },
        { commandId: 'other', key: 'ctrl+k', disabled: false },
      ],
    });
    expect(global.shortcuts).toContainEqual({
      commandId: 'app.save',
      key: 'Mod+S',
      disabled: false,
    });
    expect(global.shortcuts).toContainEqual({
      commandId: 'other',
      key: 'Ctrl+K',
      disabled: false,
    });
    expect(global.shortcuts.some((s) => s.commandId === 'bogus.no.key')).toBe(false);
  });

  it('旧设置文件缺新默认命令时补齐（设置分区展示 tab.next/tab.prev，DEV-022）', () => {
    const legacy = normalizeStoredGlobal({
      shortcuts: [
        { commandId: 'app.palette', key: 'Mod+K', disabled: false },
        { commandId: 'tab.new', key: 'Mod+T', disabled: true },
      ],
    });
    // 缺失的默认命令按默认键补齐
    expect(legacy.shortcuts).toContainEqual({
      commandId: 'tab.next',
      key: 'Ctrl+Tab',
      disabled: false,
    });
    expect(legacy.shortcuts).toContainEqual({
      commandId: 'tab.prev',
      key: 'Ctrl+Shift+Tab',
      disabled: false,
    });
    // 既有覆盖与禁用状态不被补齐覆盖（disabled 条目 key 归一化为空串是既有语义）
    expect(legacy.shortcuts).toContainEqual({
      commandId: 'tab.new',
      key: '',
      disabled: true,
    });
    expect(legacy.shortcuts).toContainEqual({
      commandId: 'app.palette',
      key: 'Mod+K',
      disabled: false,
    });
  });
});

describe('SettingsService', () => {
  it('settings:setGlobal accepts network proxy settings and still rejects unknown top-level fields', () => {
    const validation = validatePayload('settings:setGlobal', {
      patch: {
        network: {
          applyToUpdates: true,
          applyToApp: true,
          aiProxy: {
            mode: 'https',
            host: 'ai.proxy.local',
            port: 8443,
            username: null,
            password: null,
            bypass: [],
          },
        },
      },
    });
    expect(validation).toBeNull();
    expect(validatePayload('settings:setGlobal', { patch: { unknown: true } })?.code).toBe(
      'IPC_PAYLOAD_INVALID',
    );
  });

  it('无文件时返回默认值', () => {
    const service = new SettingsService(filePath, 'zh-CN');
    expect(service.get()).toEqual(defaultGlobalSettings());
    expect(service.get().network).toMatchObject({
      applyToAi: false,
      applyToGit: false,
      applyToUpdates: false,
      applyToApp: false,
    });
  });

  it('update 持久化并保留到磁盘', () => {
    const service = new SettingsService(filePath, 'zh-CN');
    const updated = service.update({ appearance: { theme: 'dark' } });
    expect(updated.appearance.theme).toBe('dark');
    // 重新构造实例，验证已持久化
    const reloaded = new SettingsService(filePath, 'zh-CN');
    expect(reloaded.get().appearance.theme).toBe('dark');
  });

  it('update 剪除 undefined 字段，不产生 present-undefined', () => {
    const service = new SettingsService(filePath, 'zh-CN');
    const updated = service.update({
      appearance: { theme: 'light', uiFontSize: undefined as unknown as number },
    });
    expect(updated.appearance.theme).toBe('light');
  });

  it('不同的 AI 与 Git 代理配置可写入并从设置文件恢复', () => {
    const service = new SettingsService(filePath, 'zh-CN');
    const aiProxy = {
      mode: 'https' as const,
      host: 'ai.proxy.local',
      port: 8443,
      username: 'ai-user',
      password: 'ai-secret',
      bypass: [],
    };
    const gitProxy = {
      mode: 'socks5' as const,
      host: 'git.proxy.local',
      port: 1080,
      username: null,
      password: null,
      bypass: [],
    };
    service.update({ network: { aiProxy, gitProxy } });

    const reloaded = new SettingsService(filePath, 'zh-CN');
    expect(reloaded.get().network.aiProxy).toEqual(aiProxy);
    expect(reloaded.get().network.gitProxy).toEqual(gitProxy);
  });

  it('更新与应用会话开关可独立持久化并从磁盘恢复', () => {
    const service = new SettingsService(filePath, 'zh-CN');
    service.update({ network: { applyToUpdates: true, applyToApp: true } });
    const reloaded = new SettingsService(filePath, 'zh-CN');
    expect(reloaded.get().network).toMatchObject({
      applyToAi: false,
      applyToGit: false,
      applyToUpdates: true,
      applyToApp: true,
    });
    service.update({ network: { applyToUpdates: false } });
    expect(new SettingsService(filePath, 'zh-CN').get().network.applyToUpdates).toBe(false);
  });

  it('setShortcuts 规范化并持久化', () => {
    const service = new SettingsService(filePath, 'zh-CN');
    const result = service.setShortcuts([
      { commandId: 'search.open', key: 'ctrl+shift+f', disabled: false },
    ]);
    expect(result[0]?.key).toBe('Ctrl+Shift+F');
    const reloaded = new SettingsService(filePath, 'zh-CN');
    // DEV-022 起读取归一化会补齐默认命令，按 commandId 查找而非依赖数组首位。
    expect(reloaded.get().shortcuts.find((s) => s.commandId === 'search.open')?.key).toBe(
      'Ctrl+Shift+F',
    );
  });

  it('导出/导入快捷键 JSON 往返', () => {
    const service = new SettingsService(filePath, 'zh-CN');
    service.setShortcuts([{ commandId: 'app.save', key: 'Mod+S', disabled: false }]);
    const exported = service.exportShortcutsJson();
    const parsed = JSON.parse(exported);
    expect(parsed.app).toBe('nexnote');
    expect(parsed.kind).toBe('shortcuts');
    // 独立实例导入
    const importer = new SettingsService(path.join(tmp, 'other.json'));
    const imported = importer.importShortcutsJson(exported);
    expect(imported.imported).toBe(1);
    const saveEntry = imported.shortcuts.find((s) => s.commandId === 'app.save');
    expect(saveEntry?.key).toBe('Mod+S');
  });

  it('导入非法 JSON / 错误结构返回 0 导入', () => {
    const service = new SettingsService(filePath, 'zh-CN');
    expect(service.importShortcutsJson('not json').imported).toBe(0);
    expect(service.importShortcutsJson(JSON.stringify({ foo: 1 })).imported).toBe(0);
  });

  it('search 按标题/关键字命中', () => {
    const service = new SettingsService(filePath, 'zh-CN');
    expect(service.search('主题').length).toBeGreaterThan(0);
    expect(service.search('autosave').some((e) => e.id === 'editor.autoSaveMs')).toBe(true);
    expect(service.search('用户名').some((e) => e.id === 'git.commitUserName')).toBe(true);
    expect(service.search('邮箱').some((e) => e.id === 'git.commitUserEmail')).toBe(true);
    expect(service.search('').length).toBe(0);
  });

  it('05 · 主题预设名称进入设置搜索（双语目录，不硬编码中文到主进程）', () => {
    const service = new SettingsService(filePath, 'zh-CN');
    for (const query of [
      '暖纸',
      '雾蓝',
      '鼠尾草',
      '玫瑰灰',
      '深海',
      '炭灯',
      '深松',
      '梅酒',
      '石墨',
    ]) {
      expect(
        service.search(query).some((entry) => entry.id === 'appearance.theme'),
        query,
      ).toBe(true);
    }
    for (const query of ['parchment', 'sea mist', 'rosewood', 'cobalt', 'graphite']) {
      expect(
        service.search(query).some((entry) => entry.id === 'appearance.theme'),
        query,
      ).toBe(true);
    }
  });

  it('search 中英关键词互通（ADR-0023 双语索引）', () => {
    const service = new SettingsService(filePath, 'zh-CN');
    // 中文标题命中
    expect(service.search('主题').some((e) => e.id === 'appearance.theme')).toBe(true);
    // 英文标题命中同一条目（界面层再按当前语言成文）
    expect(service.search('theme').some((e) => e.id === 'appearance.theme')).toBe(true);
    expect(service.search('autosave').some((e) => e.id === 'editor.autoSaveMs')).toBe(true);
    // 条目只暴露 titleKey，不含已成文标题
    expect(service.search('主题')[0]).not.toHaveProperty('title');
    expect(service.search('主题')[0]?.titleKey).toBeTruthy();
  });

  it('search 条目 sectionId 与设置页实际位置一致（归属整理）', () => {
    const service = new SettingsService(filePath, 'zh-CN');
    // 全局外观的编辑器字体/字号在常规分区，而非编辑器分区
    for (const id of ['appearance.editorFontFamily', 'appearance.editorFontSize']) {
      expect(service.search(id).find((e) => e.id === id)?.sectionId).toBe('general');
    }
    // 更新设置唯一入口是更新分区
    expect(service.search('更新通道').every((e) => e.sectionId === 'updates')).toBe(true);
    // 翻译默认目标语言入口在常规分区；无 UI 的配置不得进入搜索索引
    expect(service.search('翻译').some((e) => e.id === 'ai.translationTargetLanguage')).toBe(true);
    expect(service.search('同步策略').some((e) => e.id === 'git.syncStrategy')).toBe(false);
  });

  it('onChange 通知订阅者', () => {
    const service = new SettingsService(filePath, 'zh-CN');
    let fired = 0;
    service.onChange(() => void fired++);
    service.update({ appearance: { theme: 'dark' } });
    expect(fired).toBe(1);
  });
});

describe('shared 设置工具函数', () => {
  it('normalizeShortcut 处理字形与别名且修饰符有序', () => {
    expect(normalizeShortcut('⌘⇧F')).toBe('Mod+Shift+F');
    expect(normalizeShortcut('cmd+s')).toBe('Mod+S');
    expect(normalizeShortcut('control+shift+alt+k')).toBe('Ctrl+Alt+Shift+K');
    expect(normalizeShortcut('  Mod + Shift + E ')).toBe('Mod+Shift+E');
    expect(normalizeShortcut('')).toBe('');
  });

  it('mergeVaultPatch clamp 自动保存与提交间隔', () => {
    const base = defaultVaultSettings();
    expect(mergeVaultPatch(base, { editor: { autoSaveMs: 1 } }).editor.autoSaveMs).toBe(100);
    expect(
      mergeVaultPatch(base, { git: { autoCommitIntervalMs: 1_000_000_000 } }).git
        .autoCommitIntervalMs,
    ).toBe(600_000);
  });

  it('mergeVaultPatch 剪除非法分支名', () => {
    const base = defaultVaultSettings();
    const merged = mergeVaultPatch(base, { git: { defaultBranch: 'my branch' } });
    expect(merged.git.defaultBranch).toBe(base.git.defaultBranch);
    expect(mergeVaultPatch(base, { git: { defaultBranch: 'main-v2' } }).git.defaultBranch).toBe(
      'main-v2',
    );
  });

  it('mergeVaultPatch 保留合法提交身份并拒绝控制字符与非字符串', () => {
    const base = defaultVaultSettings();
    expect(base.git.commitUserName).toBe('');
    expect(base.git.commitUserEmail).toBe('');
    const merged = mergeVaultPatch(base, {
      git: { commitUserName: 'Alice', commitUserEmail: 'alice@example.com' },
    });
    expect(merged.git.commitUserName).toBe('Alice');
    expect(merged.git.commitUserEmail).toBe('alice@example.com');
    expect(
      mergeVaultPatch(base, { git: { commitUserName: 'Alice\nMallory' } }).git.commitUserName,
    ).toBe('');
    expect(
      mergeVaultPatch(base, { git: { commitUserEmail: 42 as unknown as string } }).git
        .commitUserEmail,
    ).toBe('');
  });

  it('mergeGlobalPatch 保留合法多级字段', () => {
    const base = defaultGlobalSettings();
    const merged = mergeGlobalPatch(base, { startup: { behavior: 'welcome' } });
    expect(merged.startup.behavior).toBe('welcome');
  });

  it('mergeGlobalPatch 修改一个代理时保留另一个代理', () => {
    const base = defaultGlobalSettings();
    const aiProxy = {
      mode: 'https' as const,
      host: 'ai.proxy.local',
      port: 8443,
      username: null,
      password: null,
      bypass: [],
    };
    const gitProxy = {
      mode: 'socks5' as const,
      host: 'git.proxy.local',
      port: 1080,
      username: null,
      password: null,
      bypass: [],
    };
    const withAi = mergeGlobalPatch(base, { network: { aiProxy } });
    const withBoth = mergeGlobalPatch(withAi, { network: { gitProxy } });
    expect(withBoth.network.aiProxy).toEqual(aiProxy);
    expect(withBoth.network.gitProxy).toEqual(gitProxy);
  });
});

describe('SettingsService 磁盘格式', () => {
  it('写入的 JSON 是可读的美化格式', async () => {
    const service = new SettingsService(filePath, 'zh-CN');
    service.update({ appearance: { theme: 'dark' } });
    const raw = await readFile(filePath, 'utf8');
    expect(JSON.parse(raw).appearance.theme).toBe('dark');
  });
});
