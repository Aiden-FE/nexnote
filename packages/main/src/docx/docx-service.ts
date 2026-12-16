import * as path from 'node:path';
import { createHash } from 'node:crypto';
import type { VaultFsService } from '../fs/fs-service';
import { formatForPath } from '../document/document-domain';
import { MetadataStore } from '../document/metadata-store';
import { projectDocxToMarkdown } from './docx-markdown';
import { markdownToDocx } from './docx-writer';
import { tCurrent } from '@nexnote/shared';

export interface DocxImportInput {
  /** renderer 已持有字节时走 base64（外部路径一律经主进程 dialogs.pickFile 后转 base64）。 */
  base64?: string;
  /** base64 模式下的文件名（缺省「导入文档.docx」）。 */
  name?: string;
}

/** 单个导入 DOCX 的字节上限（防 renderer 借导入通道搬运超大任意文件）。 */
export const MAX_DOCX_BYTES = 200 * 1024 * 1024;

/**
 * DOCX 领域服务（DEV-098 撤销仓库内编辑后收窄）：
 * - 导入即转换：外部 .docx → `.md` 块文档（Markdown 投影），vault 内不落 .docx 字节；
 * - 导出：Markdown → 新 .docx（导出目标已存在时拒绝，不覆写既有文件）。
 * 仓库内 docx 编辑（readPreview / createEditCopy / openEdit / save）已删除。
 */
export class DocxService {
  constructor(
    private readonly fs: VaultFsService,
    private readonly getRoot: () => string | null,
  ) {}

  private requireRoot(): string {
    const root = this.getRoot();
    if (!root) throw new DocxServiceError(tCurrent('docx.error.NO_VAULT'), 'NO_VAULT');
    return root;
  }

  /**
   * 导入 .docx（base64）并转换为块文档：fail-closed 校验后经 projectDocxToMarkdown 投影，
   * 产物为 `<stem>.md`（同名去重：`论文.md`、`论文 2.md`…），sidecar 记录
   * {format:'native-block', sourceDocx, sourceSha256} 以便溯源。Word 专属排版不保留。
   */
  async importDocx(input: DocxImportInput, targetDir: string): Promise<{ path: string }> {
    const root = this.requireRoot();
    const session = this.fs.capture();
    if (!input.base64) {
      throw new DocxServiceError(
        tCurrent('docx.error.DOCX_IMPORT_SOURCE_MISSING'),
        'DOCX_IMPORT_SOURCE',
      );
    }
    const encoded = input.base64;
    if (
      encoded.length > Math.ceil((MAX_DOCX_BYTES * 4) / 3) + 4 ||
      encoded.length % 4 !== 0 ||
      !/^[A-Za-z0-9+/]*={0,2}$/.test(encoded)
    ) {
      throw new DocxServiceError(
        tCurrent('docx.error.DOCX_IMPORT_SOURCE_INVALID'),
        'DOCX_IMPORT_SOURCE',
      );
    }
    let bytes: Buffer;
    try {
      bytes = Buffer.from(encoded, 'base64');
    } catch {
      throw new DocxServiceError(
        tCurrent('docx.error.DOCX_IMPORT_SOURCE_INVALID'),
        'DOCX_IMPORT_SOURCE',
      );
    }
    if (bytes.length === 0)
      throw new DocxServiceError(tCurrent('docx.error.DOCX_EMPTY'), 'DOCX_INVALID_ZIP');
    if (bytes.length > MAX_DOCX_BYTES) {
      throw new DocxServiceError(tCurrent('docx.error.DOCX_TOO_LARGE'), 'DOCX_TOO_LARGE');
    }
    const raw = (input.name ?? '导入文档.docx').trim();
    const base =
      path.basename(raw).length > 0 ? path.basename(raw).replace(/\.docx$/i, '') : '导入文档';
    // fail-closed 预检：损坏 / 加密文件在此即被拒绝，不产生半截 .md。
    const markdown = projectDocxToMarkdown(bytes);
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    let relPath = targetDir ? `${targetDir}/${base}.md` : `${base}.md`;
    let n = 1;
    while (await this.fs.exists(relPath)) {
      n += 1;
      const candidate = `${base} ${n}.md`;
      relPath = targetDir ? `${targetDir}/${candidate}` : candidate;
    }
    const written = await this.fs.importBinaryFile(
      relPath,
      Buffer.from(markdown + '\n'),
      {
        createParentDirs: true,
        sidecar: (file) =>
          new MetadataStore(root, this.fs.writes).plan(file, {
            format: 'native-block',
            sourceDocx: path.basename(raw) || '导入文档.docx',
            sourceSha256: sha256,
          }),
      },
      session,
    );
    return { path: written };
  }

  /**
   * 导出 .md 为新 .docx：默认写同目录 `<stem>.docx`（重名自动去抖），或显式 targetPath
   * （已存在则拒绝）。绝不覆盖任何已有文件，也绝不写回源 .md。
   */
  async exportDocx(relPath: string, targetPath?: string): Promise<{ path: string }> {
    const root = this.requireRoot();
    const session = this.fs.capture();
    const format = formatForPath(relPath);
    if (format !== 'markdown') {
      throw new DocxServiceError(
        tCurrent('docx.error.DOCX_EXPORT_SOURCE', { path: relPath }),
        'DOCX_EXPORT_SOURCE',
      );
    }
    const markdown = await this.fs.readTextFile(relPath);
    const bytes = markdownToDocx(markdown);
    const dir = path.posix.dirname(relPath);
    const stem = path.posix.basename(relPath, path.posix.extname(relPath));
    if (targetPath !== undefined) {
      if (formatForPath(targetPath) !== 'docx') {
        throw new DocxServiceError(tCurrent('docx.error.DOCX_EXPORT_TARGET'), 'DOCX_EXPORT_TARGET');
      }
      if (targetPath !== relPath && (await this.fs.exists(targetPath))) {
        throw new DocxServiceError(
          tCurrent('docx.error.TARGET_EXISTS', { path: targetPath }),
          'TARGET_EXISTS',
        );
      }
      const written = await this.fs.importBinaryFile(
        targetPath,
        bytes,
        { createParentDirs: true },
        session,
      );
      return { path: written };
    }
    const defaultTarget = dir === '.' ? `${stem}.docx` : `${dir}/${stem}.docx`;
    // fs.importBinaryFile 的去抖策略保证绝不覆盖（`name.docx`、`name 2.docx`…）。
    const written = await this.fs.importBinaryFile(
      defaultTarget,
      bytes,
      {
        createParentDirs: true,
        sidecar: (file) =>
          new MetadataStore(root, this.fs.writes).plan(file, {
            format: 'docx',
            exportedFrom: relPath,
          }),
      },
      session,
    );
    return { path: written };
  }
}

export class DocxServiceError extends Error {
  constructor(
    message: string,
    readonly code: string,
  ) {
    super(message);
    this.name = 'DocxServiceError';
  }
}
