import Database from 'better-sqlite3';
import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

type Kind = 'external-edit' | 'binary-editor' | 'git-integration';
type Incident = {
  incidentId: string;
  kind: Kind;
  pathHash: string;
  fingerprint: string;
  code: string;
  phase: string;
};
type Row = Record<string, unknown>;
const hash = (text: string) => createHash('sha256').update(text).digest('hex');
const day = 86400000;
function project(input: Row) {
  const safe: Row = {};
  for (const key of [
    'stage',
    'kind',
    'phase',
    'code',
    'operationId',
    'parentOperationId',
    'requestId',
    'incidentId',
    'snapshot',
    'pathHash',
    'fingerprint',
    'action',
  ]) {
    const value = input[key];
    if (typeof value === 'string' && /^[a-zA-Z0-9_-]{1,80}$/.test(value)) safe[key] = value;
  }
  for (const key of ['at', 'retries', 'dueAt', 'ahead', 'behind', 'vaultGeneration'])
    if (Number.isSafeInteger(input[key])) safe[key] = input[key];
  return safe;
}

export class SyncDiagnostics {
  constructor(
    private readonly dir: string,
    private readonly now = Date.now,
  ) {}
  private withDb<T>(root: string, run: (db: Database.Database) => T): T {
    const dir = join(this.dir, hash(root));
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const db = new Database(join(dir, 'diagnostics.sqlite'));
    try {
      db.exec(`CREATE TABLE IF NOT EXISTS incidents(
     incidentId TEXT PRIMARY KEY, kind TEXT, pathHash TEXT, fingerprint TEXT, code TEXT, phase TEXT, resolved INTEGER
    );
    CREATE UNIQUE INDEX IF NOT EXISTS active ON incidents(fingerprint) WHERE resolved IS NULL;
    CREATE TABLE IF NOT EXISTS events(id INTEGER PRIMARY KEY, at INTEGER, incident TEXT, body TEXT);
    CREATE INDEX IF NOT EXISTS linked ON events(incident,id);`);
      return run(db);
    } finally {
      db.close();
    }
  }
  private append(db: Database.Database, entry: Row, incident: string | null = null) {
    const at = this.now();
    db.prepare('INSERT INTO events(at,incident,body) VALUES(?,?,?)').run(
      at,
      incident,
      JSON.stringify(project({ ...entry, at, incidentId: incident })),
    );
  }
  record(root: string, event: Row) {
    this.withDb(root, (db) => this.append(db, event));
  }
  open(root: string) {
    return this.withDb(
      root,
      (db) => db.prepare('SELECT * FROM incidents WHERE resolved IS NULL').all() as Incident[],
    );
  }
  detect(
    root: string,
    kind: Kind,
    path: string,
    code: string,
    snapshot: string,
    context: Row = {},
  ) {
    const pathHash = hash(path);
    const fingerprint = hash(JSON.stringify([kind, pathHash, code, snapshot]));
    return this.withDb(root, (db) =>
      db
        .transaction(() => {
          const previous = db
            .prepare('SELECT * FROM incidents WHERE fingerprint=? AND resolved IS NULL')
            .get(fingerprint) as Incident | undefined;
          if (previous) return previous.incidentId;
          const id = randomUUID();
          db.prepare('INSERT INTO incidents VALUES(?,?,?,?,?,?,NULL)').run(
            id,
            kind,
            pathHash,
            fingerprint,
            code,
            'awaiting-action',
          );
          for (const phase of ['detected', 'classified', 'awaiting-action'])
            this.append(
              db,
              { ...context, kind, code, pathHash, fingerprint, phase, snapshot: hash(snapshot) },
              id,
            );
          return id;
        })
        .immediate(),
    );
  }
  dismiss(root: string, id: string) {
    this.withDb(root, (db) => this.append(db, { phase: 'dismissed' }, id));
  }
  resolve(root: string, id: string, verifiedSnapshot: string) {
    if (!verifiedSnapshot) throw Error('MISSING_VERIFICATION');
    this.withDb(root, (db) =>
      db
        .transaction(() => {
          if (
            !db
              .prepare(
                "UPDATE incidents SET phase='resolved',resolved=? WHERE incidentId=? AND resolved IS NULL",
              )
              .run(this.now(), id).changes
          )
            throw Error('STALE_INCIDENT');
          this.append(db, { phase: 'resolved', snapshot: hash(verifiedSnapshot) }, id);
        })
        .immediate(),
    );
  }
  rotate(root: string) {
    this.withDb(root, (db) =>
      db
        .transaction(() => {
          db.prepare('DELETE FROM events WHERE incident IS NULL AND at < ?').run(
            this.now() - 30 * day,
          );
          db.prepare(
            `DELETE FROM events WHERE id IN (
     SELECT id FROM (SELECT id,SUM(length(body)) OVER (ORDER BY id DESC) AS bytes FROM events WHERE incident IS NULL) WHERE bytes>?
    )`,
          ).run(100 * 1024 * 1024);
          db.prepare(
            `DELETE FROM incidents WHERE resolved IS NOT NULL AND (resolved<? OR incidentId IN (
      SELECT incidentId FROM (SELECT incidentId,SUM(SUM(length(body))) OVER (ORDER BY resolved DESC,incidentId) AS bytes
      FROM incidents JOIN events ON incident=incidentId WHERE resolved IS NOT NULL GROUP BY incidentId) WHERE bytes>?
    ))`,
          ).run(this.now() - 90 * day, 200 * 1024 * 1024);
          db.exec(
            'DELETE FROM events WHERE incident IS NOT NULL AND incident NOT IN (SELECT incidentId FROM incidents)',
          );
        })
        .immediate(),
    );
  }
  preview(root: string) {
    return this.withDb(root, (db) => {
      const events = db.prepare('SELECT body FROM events ORDER BY id').all() as { body: string }[];
      return JSON.stringify(
        { version: 1, events: events.map((e) => project(JSON.parse(e.body) as Row)) },
        null,
        2,
      );
    });
  }
}
