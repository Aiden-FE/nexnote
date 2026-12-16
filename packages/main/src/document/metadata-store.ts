import { visibleRead } from '../sync/file-visibility';
import { WriteGate, fingerprint, digest, type Change } from '../sync/write-gate';
import { VaultCoordinator } from '../sync/coordinator';
import { promises as fsp } from 'node:fs';
import * as path from 'node:path';
import type { DocumentMetadata } from './document-domain';
import { metadataPathFor } from './document-domain';
import { tCurrent } from '@nexnote/shared';

export class MetadataStore {
  constructor(
    private readonly root: string,
    private readonly gate = new WriteGate(new VaultCoordinator()),
  ) {}

  private pathFor(documentPath: string): string {
    return metadataPathFor(this.root, documentPath);
  }

  /** 列出 sidecar 目录中解码后以 dirPrefix 开头的文档路径 → sidecar 绝对路径。 */
  private async entriesUnder(
    dirPrefix: string,
  ): Promise<Array<{ documentPath: string; file: string }>> {
    const dir = path.join(this.root, '.nexnote', 'metadata');
    let names: string[];
    try {
      names = await fsp.readdir(dir);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      return [];
    }
    const result: Array<{ documentPath: string; file: string }> = [];
    for (const name of names) {
      if (!name.endsWith('.json')) continue;
      const decoded = Buffer.from(name.slice(0, -'.json'.length), 'base64url').toString('utf8');
      if (decoded.startsWith(`${dirPrefix}/`))
        result.push({ documentPath: decoded, file: path.join(dir, name) });
    }
    return result;
  }

  async read(documentPath: string): Promise<DocumentMetadata | null> {
    try {
      const file = this.pathFor(documentPath);
      const raw = await visibleRead(file, () => fsp.readFile(file, 'utf8'));
      const value: unknown = JSON.parse(raw);
      if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
      return value as DocumentMetadata;
    } catch (error) {
      if ((error as { code?: string }).code === 'ENOENT') return null;
      throw new Error(tCurrent('document.error.METADATA_READ_FAILED', { path: documentPath }));
    }
  }

  private relative(file: string) {
    return path.relative(this.root, file).split(path.sep).join('/');
  }

  async plan(documentPath: string, metadata: DocumentMetadata): Promise<Change> {
    const target = this.pathFor(documentPath);
    return {
      path: this.relative(target),
      base: await fingerprint(target),
      bytes: Buffer.from(JSON.stringify(metadata, null, 2) + '\n'),
    };
  }

  async write(documentPath: string, metadata: DocumentMetadata) {
    await this.gate.write(this.root, [await this.plan(documentPath, metadata)]);
  }

  async remove(documentPath: string) {
    await this.move([{ file: this.pathFor(documentPath) }]);
  }

  async renameUnder(fromDir: string, toDir: string) {
    const moves = (await this.entriesUnder(fromDir)).map((entry) => ({
      file: entry.file,
      to: this.pathFor(toDir + entry.documentPath.slice(fromDir.length)),
    }));
    await this.move(moves);
  }

  async removeUnder(dir: string) {
    await this.move(await this.entriesUnder(dir));
  }

  async rename(fromPath: string, toPath: string) {
    await this.move([{ file: this.pathFor(fromPath), to: this.pathFor(toPath) }]);
  }

  async planMove(from: string, to: string | undefined, isDir: boolean) {
    const files = isDir
      ? await this.entriesUnder(from)
      : [{ file: this.pathFor(from), documentPath: from }];
    return this.planFiles(
      files.map((e) => ({
        file: e.file,
        to: to ? this.pathFor(to + e.documentPath.slice(from.length)) : undefined,
      })),
    );
  }

  private async move(files: Array<{ file: string; to?: string }>) {
    const changes = await this.planFiles(files);
    if (changes.length) await this.gate.write(this.root, changes);
  }

  private async planFiles(files: Array<{ file: string; to?: string }>) {
    const changes: Change[] = [];
    for (const { file, to } of files) {
      const bytes = await fsp.readFile(file).catch((e: NodeJS.ErrnoException) => {
        if (e.code === 'ENOENT') return null;
        throw e;
      });
      if (!bytes || file === to) continue;
      changes.push({ path: this.relative(file), base: digest(bytes), bytes: null });
      if (to) changes.push({ path: this.relative(to), base: null, bytes });
    }
    return changes;
  }
}
