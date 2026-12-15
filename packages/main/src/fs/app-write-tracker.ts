import { basename, dirname, join } from 'node:path';
import { vaultIdentity } from '../sync/vault-identity';
import { createHash } from 'node:crypto';
import { createReadStream, readFileSync } from 'node:fs';
// Resolve the parent only. A delete can be observed after the file disappears.
function writeKey(file: string) {
  return join(vaultIdentity(dirname(file)), basename(file));
}
/**
 * 应用写入登记（origin 追踪的根源修复，DEV-020 冲突误判）：
 *
 * 主进程在「应用自身写入落盘」的每个落盘点登记绝对路径；vault watcher
 * 产生 change/add 事件时查询该登记，命中则给 FsChangeEvent 打上
 * `origin: 'app'`。渲染层据此绝不把应用自身写入弹成外部修改冲突
 * （旧方案仅靠内容基线比对，在 awaitWriteFinish 延迟窗口内继续输入时会误判）。
 *
 * - TTL：登记只保留一小段时间（覆盖 chokidar awaitWriteFinish 的延迟即可）
 * - 上限：有界 Map 防止超长会话内存泄漏；超出时逐出最旧登记
 */
export const APP_WRITE_TTL_MS = 10_000;
export const APP_WRITE_MAX_ENTRIES = 500;

export class AppWriteTracker {
  /** 插入序 = 登记时间序（record 时先删后插刷新顺序），供逐出最旧条目。 */
  private readonly recent = new Map<
    string,
    { at: number; expected?: string | null; operationId?: string; parentOperationId?: string }
  >();

  constructor(
    private readonly ttlMs: number = APP_WRITE_TTL_MS,
    private readonly maxEntries: number = APP_WRITE_MAX_ENTRIES,
    private readonly now: () => number = Date.now,
  ) {}

  /** 登记一次应用写入落盘（绝对路径）。 */
  record(
    absPath: string,
    expected?: string | null,
    operationId?: string,
    parentOperationId?: string,
  ): void {
    absPath = writeKey(absPath);
    const now = this.now();
    this.pruneExpired(now);
    // 先删后插：重复登记刷新插入序（最新写入排在最后）
    this.recent.delete(absPath);
    this.recent.set(absPath, { at: now, expected, operationId, parentOperationId });
    while (this.recent.size > this.maxEntries) {
      const oldest = this.recent.keys().next().value;
      if (oldest === undefined) break;
      this.recent.delete(oldest);
    }
  }

  /** 该绝对路径是否在 TTL 内由应用写入过。 */
  isRecent(absPath: string): boolean {
    try {
      absPath = writeKey(absPath);
    } catch {
      return false;
    }
    const recordedAt = this.recent.get(absPath);
    if (recordedAt === undefined) return false;
    if (this.now() - recordedAt.at > this.ttlMs) {
      this.recent.delete(absPath);
      return false;
    }
    if (recordedAt.expected === undefined) return true;
    try {
      if (createHash('sha256').update(readFileSync(absPath)).digest('hex') === recordedAt.expected)
        return true;
    } catch (error) {
      if (recordedAt.expected === null && (error as NodeJS.ErrnoException).code === 'ENOENT')
        return true;
    }
    this.recent.delete(absPath);
    return false;
  }

  async matches(absPath: string) {
    try {
      absPath = writeKey(absPath);
    } catch {
      return false;
    }
    const entry = this.recent.get(absPath);
    if (!entry || this.now() - entry.at > this.ttlMs || entry.expected === undefined) return false;
    const hash = createHash('sha256');
    let actual: string | null;
    try {
      for await (const chunk of createReadStream(absPath)) hash.update(chunk);
      actual = hash.digest('hex');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') return false;
      actual = null;
    }
    if (this.recent.get(absPath) !== entry) return false;
    if (actual === entry.expected) return true;
    this.recent.delete(absPath);
    return false;
  }

  private pruneExpired(now: number): void {
    for (const [entryPath, recordedAt] of this.recent) {
      if (now - recordedAt.at > this.ttlMs) this.recent.delete(entryPath);
    }
  }
}
