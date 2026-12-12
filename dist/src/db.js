import { DatabaseSync } from 'node:sqlite';
import { existsSync, mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
export class HttpError extends Error {
    status;
    constructor(status, message) {
        super(message);
        this.name = 'HttpError';
        this.status = status;
    }
}
export function openDatabase(path) {
    if (path !== ':memory:')
        mkdirSync(dirname(path), { recursive: true });
    const db = new DatabaseSync(path);
    db.exec('PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL;');
    return db;
}
export function one(db, sql, ...params) {
    return db.prepare(sql).get(...params);
}
export function all(db, sql, ...params) {
    return db.prepare(sql).all(...params);
}
export function run(db, sql, ...params) {
    return db.prepare(sql).run(...params);
}
let nextSavepoint = 0;
/**
 * The callback must be synchronous so the connection cannot be reused between
 * statements. Use a deferred transaction to take a read snapshot without locking writers.
 */
export function transaction(db, operation, mode = 'IMMEDIATE') {
    const nested = db.isTransaction;
    const point = `cs_${++nextSavepoint}`;
    db.exec(nested ? `SAVEPOINT ${point}` : `BEGIN ${mode}`);
    try {
        const result = operation();
        db.exec(nested ? `RELEASE ${point}` : 'COMMIT');
        return result;
    }
    catch (error) {
        db.exec(nested ? `ROLLBACK TO ${point}; RELEASE ${point}` : 'ROLLBACK');
        throw error;
    }
}
export function migrate(db) {
    const sourcePath = resolve(import.meta.dirname, '../migrations');
    const migrationPath = existsSync(sourcePath) ? sourcePath : resolve(import.meta.dirname, '../../migrations');
    db.exec('CREATE TABLE IF NOT EXISTS schema_migrations (name TEXT PRIMARY KEY, applied_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)');
    for (const name of readdirSync(migrationPath).filter((file) => /^\d+.*\.sql$/.test(file)).sort()) {
        if (one(db, 'SELECT name FROM schema_migrations WHERE name = ?', name))
            continue;
        const sql = readFileSync(resolve(migrationPath, name), 'utf8');
        const rebuildsForeignKeyTable = /^-- foreign-key-rebuild\r?\n/.test(sql);
        if (rebuildsForeignKeyTable && db.isTransaction) {
            throw new Error(`Migration ${name} must start outside a transaction.`);
        }
        try {
            if (rebuildsForeignKeyTable)
                db.exec('PRAGMA foreign_keys = OFF');
            transaction(db, () => {
                if (one(db, 'SELECT name FROM schema_migrations WHERE name = ?', name))
                    return;
                db.exec(sql);
                if (rebuildsForeignKeyTable && one(db, 'PRAGMA foreign_key_check')) {
                    throw new Error(`Migration ${name} would break foreign-key references.`);
                }
                run(db, 'INSERT INTO schema_migrations (name) VALUES (?)', name);
            });
        }
        finally {
            if (rebuildsForeignKeyTable)
                db.exec('PRAGMA foreign_keys = ON');
        }
    }
}
export function audit(db, entry) {
    run(db, 'INSERT INTO audit_log (actor_id, action, entity, entity_id, details) VALUES (?, ?, ?, ?, ?)', entry.actorId ?? null, entry.action, entry.entity, String(entry.entityId), JSON.stringify(entry.details ?? {}));
}
export function isoDate(value) {
    return /^\d{4}-\d{2}-\d{2} \d{2}:/.test(value) ? value.replace(' ', 'T') + 'Z' : value;
}
