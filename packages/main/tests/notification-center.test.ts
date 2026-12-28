import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  NOTIFICATION_LIMIT,
  setCurrentLanguage,
  type AppNotification,
  type NotificationDraft,
} from '@nexnote/shared';
import { AppStore } from '../src/vault/app-store';
import { NotificationCenter } from '../src/notifications/notification-center';
import { updateNotificationDraft } from '../src/notifications/update-notices';

let tmp: string;

beforeEach(async () => {
  tmp = await mkdtemp(path.join(tmpdir(), 'nexnote-notification-center-'));
  setCurrentLanguage('zh-CN');
});

afterEach(async () => {
  await rm(tmp, { recursive: true, force: true });
  setCurrentLanguage('zh-CN');
});

describe('主进程统一通知中心', () => {
  it('发布时规范化、去重、限制最近 50 条并向订阅者广播', async () => {
    const store = new AppStore(path.join(tmp, 'app.json'));
    let clock = 100;
    let sequence = 0;
    const broadcasts: AppNotification[][] = [];
    const center = new NotificationCenter(store, (items) => broadcasts.push(items), {
      now: () => ++clock,
      nextId: () => `notice-${++sequence}`,
    });

    const first = center.publish({
      source: '  git  ',
      severity: 'warning',
      title: '  Sync needs attention  ',
      body: '  Resolve the conflict locally.  ',
      dedupeKey: 'git:sync:1',
      action: { type: 'open-settings', section: 'general' },
    });
    expect(first).toMatchObject({
      id: 'notice-1',
      source: 'git',
      severity: 'warning',
      title: 'Sync needs attention',
      body: 'Resolve the conflict locally.',
      createdAt: 101,
      readAt: null,
      action: { type: 'open-settings', section: 'general' },
    });
    expect(
      center.publish({ source: 'git', title: 'x', body: 'y', dedupeKey: 'git:sync:1' }),
    ).toEqual(first);
    expect(center.list()).toHaveLength(1);
    expect(broadcasts).toHaveLength(1);

    for (let index = 0; index < NOTIFICATION_LIMIT + 5; index++) {
      center.publish({ source: 'index', title: `Index ${index}`, body: 'Background update' });
    }
    const capped = center.list();
    expect(capped).toHaveLength(NOTIFICATION_LIMIT);
    expect(capped[0]?.title).toBe(`Index ${NOTIFICATION_LIMIT + 4}`);
    expect(capped.some((notice) => notice.id === first.id)).toBe(false);
    expect(broadcasts.at(-1)).toHaveLength(NOTIFICATION_LIMIT);

    const raw = JSON.parse(await readFile(path.join(tmp, 'app.json'), 'utf8'));
    expect(raw.notifications).toHaveLength(NOTIFICATION_LIMIT);
  });

  it('已读、全部已读、删除、清空经同一份持久化列表广播，重复操作不产生变更', () => {
    const store = new AppStore(path.join(tmp, 'app.json'));
    const broadcasts: AppNotification[][] = [];
    const center = new NotificationCenter(store, (items) => broadcasts.push(items), {
      now: () => 500,
      nextId: (() => {
        let id = 0;
        return () => `n${++id}`;
      })(),
    });
    center.publish({ source: 'plugins', title: 'Plugin enabled', body: 'Ready to use.' });
    center.publish({ source: 'edits', title: 'Draft saved', body: 'Your changes are on disk.' });
    expect(broadcasts).toHaveLength(2);

    const read = center.markRead('n1');
    expect(read.find((item) => item.id === 'n1')?.readAt).toBe(500);
    expect(read.find((item) => item.id === 'n2')?.readAt).toBeNull();
    const countAfterRead = broadcasts.length;
    center.markRead('n1');
    center.markRead('missing');
    expect(broadcasts).toHaveLength(countAfterRead);

    const allRead = center.markAllRead();
    expect(allRead.every((item) => item.readAt === 500)).toBe(true);
    const countAfterAllRead = broadcasts.length;
    center.markAllRead();
    expect(broadcasts).toHaveLength(countAfterAllRead);

    expect(center.dismiss('missing')).toHaveLength(2);
    expect(center.dismiss('n2').map((item) => item.id)).toEqual(['n1']);
    expect(center.clear()).toEqual([]);
    expect(center.list()).toEqual([]);
    expect(store.get().notifications).toEqual([]);
  });

  it('模块可发布任意合法来源；重新加载 AppStore 仍保留最近通知', async () => {
    const file = path.join(tmp, 'app.json');
    const center = new NotificationCenter(new AppStore(file), () => undefined, {
      now: () => 777,
      nextId: () => 'persisted-1',
    });
    center.publish({
      source: 'updates',
      severity: 'update',
      title: 'New version 9.9.9',
      body: 'Open updates when ready.',
      dedupeKey: 'updates:available:9.9.9',
      action: { type: 'open-settings', section: 'updates' },
    });
    const reopened = new AppStore(file);
    expect(reopened.get().notifications).toEqual(center.list());
  });

  it('AppStore 丢弃损坏通知条目，并限制持久化条数', async () => {
    const file = path.join(tmp, 'app.json');
    const valid = {
      id: 'valid',
      source: 'git',
      title: 'Sync complete',
      body: 'Everything is up to date.',
      severity: 'success',
      createdAt: 123,
      readAt: null,
    };
    await writeFile(
      file,
      JSON.stringify({
        notifications: [
          valid,
          { ...valid, id: 'bad-severity', severity: 'critical' },
          { ...valid, id: 'missing-body', body: undefined },
          { ...valid, id: 'bad-read', readAt: 'later' },
          { ...valid, id: 'unknown-action', action: { type: 'open-url', url: 'https://x' } },
          ...Array.from({ length: NOTIFICATION_LIMIT + 5 }, (_, index) => ({
            ...valid,
            id: `extra-${index}`,
          })),
        ],
      }),
    );
    const sanitized = new AppStore(file).get().notifications;
    expect(sanitized).toHaveLength(NOTIFICATION_LIMIT);
    expect(sanitized[0]).toEqual(valid);
    expect(sanitized[1]?.id).toBe('unknown-action');
    expect(sanitized[1]?.action).toBeUndefined();
    expect(
      sanitized.some((notice) => ['bad-severity', 'missing-body', 'bad-read'].includes(notice.id)),
    ).toBe(false);
  });
});

describe('更新器事件 → 统一通知', () => {
  it('只在可用或下载完成且版本有效时创建更新通知，后台状态静默', () => {
    const available = updateNotificationDraft({ status: 'available', version: '1.2.3' });
    expect(available).toMatchObject({
      source: 'updates',
      severity: 'update',
      dedupeKey: 'updates:available:1.2.3',
      action: { type: 'open-settings', section: 'updates' },
    });
    expect(available?.title).toContain('1.2.3');

    const downloaded = updateNotificationDraft({ status: 'downloaded', version: '1.2.3' });
    expect(downloaded).toMatchObject({
      source: 'updates',
      severity: 'update',
      dedupeKey: 'updates:downloaded:1.2.3',
    });
    expect(downloaded?.title).not.toBe(available?.title);

    for (const status of ['checking', 'up-to-date', 'downloading', 'error'] as const) {
      expect(updateNotificationDraft({ status })).toBeNull();
    }
    expect(updateNotificationDraft({ status: 'available' })).toBeNull();
    expect(updateNotificationDraft({ status: 'downloaded' })).toBeNull();

    setCurrentLanguage('en-US');
    const english: NotificationDraft | null = updateNotificationDraft({
      status: 'available',
      version: '1.2.3',
    });
    expect(english?.title).toBe('New version 1.2.3');
    expect(english?.body).not.toMatch(/[\u4e00-\u9fff]/);
  });
});
