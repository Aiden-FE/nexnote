import { VaultFsService } from '../fs/fs-service';
import { fingerprint, type Change } from '../sync/write-gate';
import { createHash } from 'node:crypto';
import { promises as fsp } from 'node:fs';
import * as path from 'node:path';
import {
  DOCUMENT_CAPABILITIES,
  type DocumentMetadata,
  type DocumentPayload,
  type DocumentRef,
  documentRef,
  formatForPath,
  mergeDocumentMetadata,
} from './document-domain';
import { MetadataStore } from './metadata-store';
import { tCurrent } from '@nexnote/shared';

export class DocumentService {
  private readonly metadata: MetadataStore;

  constructor(
    private readonly root: string,
    private readonly fs = new VaultFsService(() => root),
  ) {
    this.metadata = new MetadataStore(root, fs.writes);
  }

  resolve(documentPath: string): DocumentRef {
    return documentRef(this.root, documentPath);
  }

  async read(documentPath: string): Promise<DocumentPayload> {
    const ref = this.resolve(documentPath);
    const absolute = this.absolute(ref.path);
    const bytes = await fsp.readFile(absolute);
    const sidecar = await this.metadata.read(ref.path);
    return {
      ref,
      text: ref.format === 'docx' ? '' : bytes.toString('utf8'),
      metadata: mergeDocumentMetadata({}, sidecar),
      revision: await this.revision(bytes, absolute),
    };
  }

  async write(
    documentPath: string,
    text: string,
    metadata?: DocumentMetadata,
  ): Promise<DocumentPayload> {
    const ref = this.resolve(documentPath);
    // docx/xlsx/mindmap 的写盘走专用二进制通道（binary:*），本方法是 UTF-8 文本通道，
    // 即使仓库内副本可原地覆写（DEV-074）也不在这里直写。
    if (ref.format !== 'markdown' || !DOCUMENT_CAPABILITIES[ref.format].write) {
      throw new Error(
        tCurrent('document.error.FORMAT_NOT_DIRECT_WRITABLE', { format: ref.format }),
      );
    }
    const absolute = this.absolute(ref.path);
    return this.fs.mutate(async (tx) => {
      const plan: Change[] = [
        { path: ref.path, bytes: Buffer.from(text), base: await fingerprint(absolute) },
      ];
      if (metadata) plan.push(await this.metadata.plan(ref.path, metadata));
      await this.fs.writes.apply(tx, plan);
      return this.read(ref.path);
    });
  }

  async writeMetadata(documentPath: string, metadata: DocumentMetadata): Promise<void> {
    this.resolve(documentPath);
    await this.metadata.write(documentPath, metadata);
  }

  async rename(fromPath: string, toPath: string): Promise<DocumentRef> {
    const from = this.resolve(fromPath);
    const to = this.resolve(toPath);
    await this.fs.rename(from.path, to.path);
    return to;
  }

  private absolute(documentPath: string): string {
    const absolute = path.resolve(this.root, documentPath);
    const relative = path.relative(this.root, absolute);
    if (relative.startsWith('..') || path.isAbsolute(relative))
      throw new Error(tCurrent('document.error.PATH_OUTSIDE_VAULT'));
    return absolute;
  }

  private async revision(bytes: Buffer, absolute: string) {
    const stats = await fsp.stat(absolute);
    return {
      size: stats.size,
      mtimeMs: stats.mtimeMs,
      sha256: createHash('sha256').update(bytes).digest('hex'),
    };
  }
}

export { formatForPath };
