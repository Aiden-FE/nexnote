import Database from 'better-sqlite3';
import { getLoadablePath } from 'sqlite-vec';
import { createHash } from 'node:crypto';
import { currentBetterSqlite3Options } from '../indexer/native-binding';
import type { CandidateBlock } from '../indexer/index-service';

export type Chunk = CandidateBlock & { hash: string; text: string };
export function chunks(blocks: CandidateBlock[], tags: Map<string, string[]>, model: string) {
  const out: Chunk[] = [];
  let last = '',
    headings: string[] = [];
  for (const b of blocks) {
    if (last !== b.path) {
      headings = [];
      last = b.path;
    }
    const heading = /^(#{1,6})\s+(.+)/.exec(b.content);
    if (heading) {
      headings.length = heading[1]!.length - 1;
      headings.push(heading[2]!);
    }
    const title = [...new Set([b.title, ...headings, ...(tags.get(b.path) ?? [])].filter(Boolean))]
      .join(' > ')
      .slice(0, 300);
    const header =
      b.content.match(/^[^\n]*\|[^\n]*\n[| :-]+\n/)?.[0] ??
      b.content.match(/^\x60{3}[^\n]*\n/)?.[0] ??
      '';
    for (let start = 0; start < b.content.length;) {
      let end = Math.min(b.content.length, start + 850);
      if (end < b.content.length) {
        const line = b.content.lastIndexOf('\n', end);
        if (line > start + 500) end = line;
      }
      const content = (start ? header : '') + b.content.slice(start, end);
      const text = title + '\n' + content;
      const hash = createHash('sha256')
        .update(JSON.stringify([2, model, text]))
        .digest('hex');
      out.push({ ...b, content, text, hash });
      if (end === b.content.length) break;
      start = end - 60;
    }
  }
  return out;
}
export class SemanticStore {
  private db: Database.Database;
  constructor(file: string) {
    const db = (this.db = new Database(file, currentBetterSqlite3Options()));
    try {
      db.loadExtension(getLoadablePath().replace(/app\.asar([\\/])/, 'app.asar.unpacked$1'));
      db.pragma('journal_mode = WAL');
      db.pragma('mmap_size = 268435456');
      db.exec('CREATE TABLE IF NOT EXISTS vectors(hash TEXT PRIMARY KEY, v BLOB NOT NULL)');
    } catch (e) {
      db.close();
      throw e;
    }
  }
  close() {
    this.db.close();
  }
  clear() {
    this.db.exec('DELETE FROM vectors');
  }
  hashes() {
    return new Set(this.db.prepare('SELECT hash FROM vectors').pluck().all() as string[]);
  }
  remove(keys: Iterable<string>) {
    const remove = this.db.prepare('DELETE FROM vectors WHERE hash=?');
    this.db.transaction(() => {
      for (const hash of keys) remove.run(hash);
    })();
  }
  put(batch: Chunk[], vectors: number[][]) {
    const put = this.db.prepare('INSERT OR REPLACE INTO vectors VALUES(?,?)');
    this.db.transaction(() => {
      for (const [i, b] of batch.entries()) {
        const v = vectors[i];
        if (!v?.length || !v.every(Number.isFinite) || !Math.hypot(...v))
          throw Error('Invalid embedding');
        put.run(b.hash, Buffer.from(Float32Array.from(v).buffer));
      }
    })();
  }
  async nearest(vector: number[], limit: number, valid = () => true) {
    // Yield between row ranges so search does not monopolize Electron's main loop.
    const q = this.db.prepare(
      'SELECT hash, 1-vec_distance_cosine(v,?) AS sim FROM vectors WHERE length(v)=? AND rowid BETWEEN ? AND ? ORDER BY sim DESC LIMIT ?',
    );
    const bytes = Buffer.from(Float32Array.from(vector).buffer);
    const end = Number(this.db.prepare('SELECT max(rowid) FROM vectors').pluck().get());
    let best: Array<{ hash: string; sim: number }> = [];
    for (let i = 1; i <= end; i += 8192) {
      if (!valid() || !this.db.open) return [];
      const rows = q.all(bytes, bytes.length, i, i + 8191, limit) as typeof best;
      best = best
        .concat(rows)
        .sort((a, b) => b.sim - a.sim)
        .slice(0, limit);
      if (i + 8192 <= end) await new Promise<void>((resolve) => setImmediate(resolve));
    }
    return best;
  }
}
