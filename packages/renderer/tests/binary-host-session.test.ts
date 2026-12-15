// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { setCurrentLanguage } from '@nexnote/shared';

describe('binary host flush save queue (DEV-074)', () => {
  afterEach(() => {
    vi.resetModules();
    delete (window as unknown as { nexnote?: unknown }).nexnote;
    setCurrentLanguage('zh-CN');
  });

  it('renders session statuses in the active language', async () => {
    setCurrentLanguage('en-US');
    const commands: Array<(payload: unknown) => void> = [];
    (window as unknown as { nexnote: unknown }).nexnote = {
      invoke: vi.fn((channel: string) => {
        if (channel === 'binary:read')
          return Promise.resolve({
            ok: true,
            data: {
              data: { kind: 'xlsx', sheets: [{ name: 'Sheet1' }] },
              sha256: 'base',
              readonly: ['MACRO'],
            },
          });
        if (channel === 'binary:save')
          return Promise.resolve({ ok: true, data: { sha256: 'next' } });
        throw new Error(`unexpected IPC: ${channel}`);
      }),
      on: vi.fn((_channel: string, callback: (payload: unknown) => void) => {
        commands.push(callback);
        return () => undefined;
      }),
    };
    const sessionModule = await import('../src/binary-host/session');
    const stop = sessionModule.bootstrapBinaryHost();
    commands[0]?.({ command: 'load', kind: 'xlsx', path: 'notes/en.xlsx' });
    await vi.waitFor(() => expect(sessionModule.getSession()?.path).toBe('notes/en.xlsx'));

    sessionModule.markUserInteraction();
    sessionModule.markDirty({ sheets: [{ name: 'edited' }] });
    expect(sessionModule.sessionStatusText(sessionModule.getSession()?.status ?? null)).toBe(
      'Editing…',
    );
    await sessionModule.flushPending();
    expect(sessionModule.sessionStatusText(sessionModule.getSession()?.status ?? null)).toBe(
      'Saved',
    );
    expect(sessionModule.getSession()?.readonly).toEqual(['MACRO']);
    stop();
  });
  it('BINARY_CONFLICT retains dirty edits and rejects close flushes instead of resolving', async () => {
    const incidents: unknown[] = [];
    let duringConfirm: (() => void) | undefined;
    const commands: Array<(payload: unknown) => void> = [];
    const savePayloads: unknown[] = [];
    (window as unknown as { nexnote: unknown }).nexnote = {
      invoke: vi.fn((channel: string, payload?: unknown) => {
        if (channel === 'binary:read') {
          return Promise.resolve({
            ok: true,
            data: {
              data: { kind: 'xlsx', sheets: [{ name: 'Sheet1' }] },
              sha256: 'base',
              readonly: [],
            },
          });
        }
        if (channel === 'git:editorIncident') {
          incidents.push(payload);
          if ((payload as { verified?: string }).verified) duringConfirm?.();
          return Promise.resolve({ ok: true });
        }
        if (channel === 'binary:save') {
          savePayloads.push(payload);
          return Promise.resolve({
            ok: false,
            error: 'external edit detected',
            code: 'BINARY_CONFLICT',
          });
        }
        throw new Error(`unexpected IPC: ${channel}`);
      }),
      on: vi.fn((_channel: string, callback: (payload: unknown) => void) => {
        commands.push(callback);
        return () => undefined;
      }),
    };

    const sessionModule = await import('../src/binary-host/session');
    const stop = sessionModule.bootstrapBinaryHost();
    commands[0]?.({ command: 'load', kind: 'xlsx', path: 'notes/conflict.xlsx' });
    await vi.waitFor(() => expect(sessionModule.getSession()?.path).toBe('notes/conflict.xlsx'));

    // P0 契约：只有真实用户交互之后的变更才算编辑（见本文件第二个用例）。
    sessionModule.markUserInteraction();
    sessionModule.markDirty({ sheets: [{ name: 'local edit' }] });
    await expect(sessionModule.flushPending()).rejects.toMatchObject({ code: 'BINARY_CONFLICT' });
    expect(sessionModule.getSession()?.conflict).toBe(true);
    expect(savePayloads).toHaveLength(1);

    sessionModule.markDirty({ sheets: [{ name: 'newer local edit' }] });
    await expect(sessionModule.flushPending()).rejects.toMatchObject({ code: 'BINARY_CONFLICT' });
    expect(savePayloads).toHaveLength(1);

    duringConfirm = () =>
      sessionModule.markDirty({ sheets: [{ name: 'typed during verification' }] });
    await expect(sessionModule.reloadAfterConflict()).rejects.toMatchObject({
      code: 'BINARY_STATE_CHANGED',
    });
    expect(incidents.at(-1)).toEqual({ kind: 'binary-editor', path: 'notes/conflict.xlsx' });
    expect(sessionModule.getSession()?.conflict).toBe(true);
    await expect(sessionModule.flushPending()).rejects.toMatchObject({ code: 'BINARY_CONFLICT' });
    duringConfirm = undefined;
    incidents.splice(0, 2);
    await sessionModule.reloadAfterConflict();
    expect(incidents).toEqual([
      { kind: 'binary-editor', path: 'notes/conflict.xlsx' },
      { kind: 'binary-editor', path: 'notes/conflict.xlsx', verified: 'base' },
    ]);
    expect(sessionModule.getSession()).toMatchObject({ conflict: false, sha256: 'base' });
    await expect(sessionModule.flushPending()).resolves.toBeUndefined();
    stop();
  });

  it('re-renders an existing status when the host language command arrives', async () => {
    const commands: Array<(payload: unknown) => void> = [];
    (window as unknown as { nexnote: unknown }).nexnote = {
      invoke: vi.fn((channel: string) => {
        if (channel === 'binary:read')
          return Promise.resolve({
            ok: true,
            data: { data: { kind: 'xlsx', sheets: [{ name: 'Sheet1' }] }, sha256: 'base' },
          });
        return Promise.resolve({ ok: true, data: { commands: [] } });
      }),
      on: vi.fn((_channel: string, callback: (payload: unknown) => void) => {
        commands.push(callback);
        return () => undefined;
      }),
    };
    const sessionModule = await import('../src/binary-host/session');
    const stop = sessionModule.bootstrapBinaryHost();
    commands[0]?.({ command: 'load', kind: 'xlsx', path: 'notes/switch.xlsx' });
    await vi.waitFor(() => expect(sessionModule.getSession()?.path).toBe('notes/switch.xlsx'));

    sessionModule.markUserInteraction();
    sessionModule.markDirty({ sheets: [{ name: 'edited' }] });
    expect(sessionModule.sessionStatusText(sessionModule.getSession()?.status ?? null)).toBe(
      '编辑中…',
    );

    commands[0]?.({ command: 'language', kind: 'xlsx', language: 'en-US' });
    await vi.waitFor(() =>
      expect(sessionModule.sessionStatusText(sessionModule.getSession()?.status ?? null)).toBe(
        'Editing…',
      ),
    );
    stop();
  });
  it('载入首帧的 onChange 不算编辑：用户交互前不写盘，交互后才落盘（P0 回归）', async () => {
    // 根因回顾：fortune-sheet / simple-mind-map 在载入数据时会自己 emit 一次
    // onChange（payload 等于刚载入的内容）。宿主若照单全收就会「打开即写盘」——
    // 对 xlsx 更是立刻把磁盘上的表格覆盖掉。
    const commands: Array<(payload: unknown) => void> = [];
    const savePayloads: unknown[] = [];
    (window as unknown as { nexnote: unknown }).nexnote = {
      invoke: vi.fn((channel: string, payload?: unknown) => {
        if (channel === 'binary:read') {
          return Promise.resolve({
            ok: true,
            data: {
              data: {
                kind: 'xlsx',
                sheets: [{ name: 'Sheet1', celldata: [{ r: 0, c: 0, v: { v: 'x' } }] }],
              },
              sha256: 'base',
              readonly: [],
            },
          });
        }
        if (channel === 'binary:save') {
          savePayloads.push(payload);
          return Promise.resolve({ ok: true, data: { sha256: 'next' } });
        }
        throw new Error(`unexpected IPC: ${channel}`);
      }),
      on: vi.fn((_channel: string, callback: (payload: unknown) => void) => {
        commands.push(callback);
        return () => undefined;
      }),
    };

    const sessionModule = await import('../src/binary-host/session');
    const stop = sessionModule.bootstrapBinaryHost();
    commands[0]?.({ command: 'load', kind: 'xlsx', path: 'notes/first.xlsx' });
    await vi.waitFor(() => expect(sessionModule.getSession()?.path).toBe('notes/first.xlsx'));

    // 载入回调：内容与磁盘一致，不得落盘。
    sessionModule.markDirty({ sheets: [{ name: 'Sheet1', data: [[{ v: 'x' }]] }] });
    await expect(sessionModule.flushPending()).resolves.toBeUndefined();
    expect(savePayloads).toHaveLength(0);

    // 真实用户交互之后的变更才允许写盘。
    sessionModule.markUserInteraction();
    sessionModule.markDirty({ sheets: [{ name: 'Sheet1', data: [[{ v: 'edited' }]] }] });
    await expect(sessionModule.flushPending()).resolves.toBeUndefined();
    expect(savePayloads).toHaveLength(1);

    // 切换文档后交互标记重置：新文档的载入回调同样不能触发写盘。
    commands[0]?.({ command: 'load', kind: 'xlsx', path: 'notes/second.xlsx' });
    await vi.waitFor(() => expect(sessionModule.getSession()?.path).toBe('notes/second.xlsx'));
    sessionModule.markDirty({ sheets: [{ name: 'Sheet1', data: [[{ v: 'x' }]] }] });
    await expect(sessionModule.flushPending()).resolves.toBeUndefined();
    expect(savePayloads).toHaveLength(1);
    stop();
  });
});
