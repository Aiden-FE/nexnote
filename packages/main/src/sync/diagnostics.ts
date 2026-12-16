import { vaultIdentity } from './vault-identity';
import Database from 'better-sqlite3';
import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

type Kind = 'external-edit' | 'binary-editor' | 'git-integration';
type Incident = {
  incidentId: string;
  dismissed: boolean;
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
    'trackingBefore',
    'trackingAfter',
    'targetHash',
    'anomaly',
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
    private readonly limits = { ordinary: 100 * 1024 * 1024, resolved: 200 * 1024 * 1024 },
    private readonly afterOrdinaryRotation?: () => void,
  ) {}
  private withDb<T>(root: string, run: (db: Database.Database) => T): T {
    const dir = join(this.dir, hash(vaultIdentity(root)));
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const db = new Database(join(dir, 'diagnostics.sqlite'));
    try {
      db.exec(`CREATE TABLE IF NOT EXISTS incidents(
     incidentId TEXT PRIMARY KEY, kind TEXT, pathHash TEXT, fingerprint TEXT, code TEXT, phase TEXT, resolved INTEGER
    );
    CREATE UNIQUE INDEX IF NOT EXISTS active ON incidents(fingerprint) WHERE resolved IS NULL;
    CREATE TABLE IF NOT EXISTS failed_repairs(fingerprint TEXT PRIMARY KEY, action TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS events(id INTEGER PRIMARY KEY, at INTEGER, incident TEXT, body TEXT);
    CREATE INDEX IF NOT EXISTS linked ON events(incident,id);`);
      return run(db);
    } finally {
      db.close();
    }
  }
  private append(db: Database.Database, entry: Row, incident: string | null = null) {
    const at = this.now();
    const result = db
      .prepare('INSERT INTO events(at,incident,body) VALUES(?,?,?)')
      .run(at, incident, JSON.stringify(project({ ...entry, at, incidentId: incident })));
    if (Number(result.lastInsertRowid) % 1024 === 0) this.prune(db);
  }
  record(root: string, event: Row) {
    this.withDb(root, (db) => db.transaction(() => this.append(db, event)).immediate());
  }
  open(root: string) {
    return this.withDb(root, (db) =>
      (
        db
          .prepare(
            `SELECT i.*, EXISTS(SELECT 1 FROM events e WHERE e.incident=i.incidentId AND json_extract(e.body,'$.phase')='dismissed') dismissed FROM incidents i WHERE resolved IS NULL ORDER BY kind='git-integration' DESC,rowid`,
          )
          .all() as Incident[]
      ).map((row) => ({ ...row, dismissed: Boolean(row.dismissed) })),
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
    if (
      code === 'SELF_CONFLICT' &&
      (kind !== 'git-integration' ||
        !context.operationId ||
        context.anomaly !== 'new-marker-during-fetch' ||
        context.behind !== 0 ||
        typeof context.trackingBefore !== 'string' ||
        !/^[a-f0-9]{64}$/.test(context.trackingBefore) ||
        context.trackingBefore !== context.trackingAfter)
    )
      throw Error('MISSING_EVIDENCE');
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
  repair(
    root: string,
    action: string,
    snapshot: string,
    stage: 'started' | 'failed' | 'completed' | 'transient',
    operationId: string,
  ) {
    const fingerprint = hash(JSON.stringify([action, snapshot]));
    this.withDb(root, (db) =>
      db
        .transaction(() => {
          const phase =
            stage === 'started' ? 'resolving' : stage === 'failed' ? 'blocked' : 'awaiting-action';
          if (
            stage === 'started' &&
            db.prepare('SELECT 1 FROM failed_repairs WHERE fingerprint=?').get(fingerprint)
          )
            throw Object.assign(new Error('REPAIR_ALREADY_FAILED'), {
              code: 'REPAIR_ALREADY_FAILED',
            });
          if (stage === 'failed')
            db.prepare('INSERT OR IGNORE INTO failed_repairs VALUES(?,?)').run(fingerprint, action);
          const active = db
            .prepare(
              "SELECT incidentId FROM incidents WHERE kind='git-integration' AND resolved IS NULL",
            )
            .all() as { incidentId: string }[];
          const event = { phase, action, fingerprint, operationId, stage };
          if (!active.length) this.append(db, event);
          for (const { incidentId } of active) {
            db.prepare('UPDATE incidents SET phase=? WHERE incidentId=?').run(phase, incidentId);
            this.append(db, event, incidentId);
          }
        })
        .immediate(),
    );
  }
  dismiss(root: string, id: string) {
    this.withDb(root, (db) =>
      db
        .transaction(() => {
          if (db.prepare('SELECT 1 FROM incidents WHERE incidentId=? AND resolved IS NULL').get(id))
            this.append(db, { phase: 'dismissed' }, id);
        })
        .immediate(),
    );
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
    this.withDb(root, (db) => db.transaction(() => this.prune(db)).immediate());
  }
  private prune(db: Database.Database) {
    db.prepare('DELETE FROM events WHERE incident IS NULL AND at < ?').run(this.now() - 30 * day);
    db.prepare(
      `DELETE FROM events WHERE id IN (
     SELECT id FROM (SELECT id,SUM(length(CAST(body AS BLOB))) OVER (ORDER BY id DESC) AS bytes FROM events WHERE incident IS NULL) WHERE bytes>?
    )`,
    ).run(this.limits.ordinary);
    this.afterOrdinaryRotation?.();
    db.prepare(
      `DELETE FROM incidents WHERE resolved IS NOT NULL AND (resolved<? OR incidentId IN (
      SELECT incidentId FROM (SELECT incidentId,SUM(SUM(length(CAST(body AS BLOB)))) OVER (ORDER BY resolved DESC,incidentId) AS bytes
      FROM incidents JOIN events ON incident=incidentId WHERE resolved IS NOT NULL GROUP BY incidentId) WHERE bytes>?
    ))`,
    ).run(this.now() - 90 * day, this.limits.resolved);
    db.exec(
      'DELETE FROM events WHERE incident IS NOT NULL AND incident NOT IN (SELECT incidentId FROM incidents)',
    );
  }
  timeline(root: string, before = Number.MAX_SAFE_INTEGER) {
    if (!Number.isSafeInteger(before) || before <= 0) throw Error('INVALID_CURSOR');
    return this.withDb(root, (db) => {
      const rows = db
        .prepare('SELECT id,body FROM events WHERE id<? ORDER BY id DESC LIMIT 51')
        .all(before) as { id: number; body: string }[];
      return {
        events: rows.slice(0, 50).map((row) => project(JSON.parse(row.body) as Row)),
        before: rows.length > 50 ? rows[49]!.id : undefined,
      };
    });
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
