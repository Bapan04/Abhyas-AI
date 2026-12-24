import Database from "better-sqlite3";
import fs from "node:fs";
import path from "node:path";
import { getEnv } from "../env";
import { MIGRATIONS } from "./migrations";

/**
 * One SQLite connection per process. In development Next.js reloads modules
 * on every edit, so the connection is kept on globalThis to avoid leaking
 * file handles.
 */

type Db = Database.Database;

const globalForDb = globalThis as unknown as { __interviewDb?: Db };

function migrate(db: Db): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      id         INTEGER PRIMARY KEY,
      name       TEXT NOT NULL,
      applied_at TEXT NOT NULL
    );
  `);
  const applied = new Set(
    (db.prepare("SELECT id FROM schema_migrations").all() as { id: number }[]).map((row) => row.id),
  );
  const record = db.prepare("INSERT INTO schema_migrations (id, name, applied_at) VALUES (?, ?, ?)");

  for (const migration of MIGRATIONS) {
    if (applied.has(migration.id)) continue;
    db.transaction(() => {
      db.exec(migration.sql);
      record.run(migration.id, migration.name, new Date().toISOString());
    })();
  }
}

function open(): Db {
  const { DATABASE_PATH } = getEnv();
  const inMemory = DATABASE_PATH === ":memory:";
  if (!inMemory) {
    fs.mkdirSync(path.dirname(path.resolve(DATABASE_PATH)), { recursive: true });
  }

  const db = new Database(inMemory ? ":memory:" : path.resolve(DATABASE_PATH));
  db.pragma("foreign_keys = ON");
  if (!inMemory) {
    // WAL: readers do not block the writer; survives a crash mid-write.
    db.pragma("journal_mode = WAL");
    db.pragma("synchronous = NORMAL");
  }
  db.pragma("busy_timeout = 5000");

  migrate(db);
  return db;
}

export function getDb(): Db {
  if (!globalForDb.__interviewDb) {
    globalForDb.__interviewDb = open();
  }
  return globalForDb.__interviewDb;
}

/** Tests only: start each file from an empty database. */
export function resetDbForTests(): void {
  globalForDb.__interviewDb?.close();
  globalForDb.__interviewDb = undefined;
}
