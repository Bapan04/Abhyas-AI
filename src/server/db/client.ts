import fs from "node:fs";
import path from "node:path";
import { Pool, type PoolClient } from "pg";
import { getEnv } from "../env";
import { parseDatabaseUrl } from "./databaseUrl";
import { MIGRATIONS } from "./migrations";

/**
 * The database is Postgres in every environment:
 *
 *  - `DATABASE_URL` set: a hosted Postgres (Supabase, Neon, Railway, a VPS),
 *    reached through the `pg` driver. This is what a serverless deployment
 *    needs, because its local disk is neither shared nor kept.
 *  - `DATABASE_URL` not set: Postgres embedded in this process (PGlite),
 *    stored in the `DATABASE_PATH` folder. Nothing to install to run the
 *    project locally, and the same SQL runs in both cases.
 *
 * Both sit behind the small `Database` interface below. Only this file knows
 * which one is in use.
 */

export type Row = Record<string, unknown>;

export interface QueryResult {
  rows: Row[];
  /** Rows changed by an INSERT, UPDATE or DELETE. */
  rowCount: number;
}

export interface Queryable {
  query(sql: string, params?: unknown[]): Promise<QueryResult>;
  /** Several statements in one call, without parameters. Migrations only. */
  exec(sql: string): Promise<void>;
}

export interface Database extends Queryable {
  kind: "postgres" | "embedded";
  transaction<T>(work: (tx: Queryable) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

// ---- Hosted Postgres -------------------------------------------------------

function openPostgres(databaseUrl: string): Database {
  const env = getEnv();
  const target = parseDatabaseUrl(databaseUrl, env.DATABASE_PASSWORD);
  const caCert = env.DATABASE_CA_CERT?.replace(/\\n/g, "\n");

  const pool = new Pool({
    host: target.host,
    port: target.port,
    user: target.user,
    password: target.password,
    database: target.database,
    // Always encrypted off this machine. The server certificate is verified
    // when the provider's CA certificate is supplied; without it the
    // connection is encrypted but the server's identity is not checked
    // (the same as `sslmode=require`).
    ssl: target.local ? false : caCert ? { ca: caCert, rejectUnauthorized: true } : { rejectUnauthorized: false },
    // Small on purpose: every serverless instance has its own pool, and the
    // provider's pooler has a connection limit shared by all of them.
    max: env.DATABASE_POOL_MAX,
    idleTimeoutMillis: 10_000,
    connectionTimeoutMillis: 10_000,
    keepAlive: true,
  });
  // Without a listener, an error on an idle connection would crash the process.
  pool.on("error", (error) => console.error("[db] idle connection error:", error.message));

  const wrap = (runner: Pool | PoolClient): Queryable => ({
    // No statement name is ever given: poolers in transaction mode do not
    // support named prepared statements.
    async query(sql, params = []) {
      const result = await runner.query(sql, params);
      return { rows: result.rows as Row[], rowCount: result.rowCount ?? 0 };
    },
    async exec(sql) {
      await runner.query(sql);
    },
  });

  const pooled = wrap(pool);

  return {
    kind: "postgres",
    // A serverless instance can be paused between requests, and the pooler
    // may close the connection meanwhile. The first statement afterwards then
    // fails before it reaches the database, so it is sent once more on a new
    // connection. Statements inside a transaction are never repeated.
    async query(sql, params) {
      try {
        return await pooled.query(sql, params);
      } catch (error) {
        if (!isConnectionError(error)) throw error;
        return pooled.query(sql, params);
      }
    },
    exec: pooled.exec,
    async transaction(work) {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const result = await work(wrap(client));
        await client.query("COMMIT");
        return result;
      } catch (error) {
        await client.query("ROLLBACK").catch(() => undefined);
        throw error;
      } finally {
        client.release();
      }
    },
    close: () => pool.end(),
  };
}

const CONNECTION_ERROR_CODES = new Set(["ECONNRESET", "EPIPE", "ETIMEDOUT", "57P01", "57P02", "57P03", "08006", "08003"]);

/** True when the statement failed because the connection was lost, not because of the statement. */
export function isConnectionError(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  const code = (error as { code?: unknown }).code;
  if (typeof code === "string" && CONNECTION_ERROR_CODES.has(code)) return true;
  return /connection terminated|connection.*closed|client has encountered a connection error/i.test(error.message);
}

// ---- Embedded Postgres -----------------------------------------------------

async function openEmbedded(dataPath: string): Promise<Database> {
  // Loaded only when used, so a hosted deployment never starts it.
  const { PGlite } = await import("@electric-sql/pglite");

  let dataDir: string | undefined;
  if (dataPath !== ":memory:") {
    dataDir = path.resolve(dataPath);
    try {
      fs.mkdirSync(dataDir, { recursive: true });
    } catch {
      throw new Error("DATABASE_PATH must be a folder this process can create and write to.");
    }
  }

  const db = new PGlite(dataDir);
  await db.waitReady;

  const wrap = (runner: Pick<typeof db, "query" | "exec">): Queryable => ({
    async query(sql, params = []) {
      const result = await runner.query<Row>(sql, params);
      return { rows: result.rows, rowCount: result.affectedRows ?? 0 };
    },
    async exec(sql) {
      await runner.exec(sql);
    },
  });

  return {
    kind: "embedded",
    ...wrap(db),
    transaction: <T>(work: (tx: Queryable) => Promise<T>) => db.transaction((tx) => work(wrap(tx))) as Promise<T>,
    close: () => db.close(),
  };
}

// ---- Migrations ------------------------------------------------------------

/** Any constant works: it only has to be the same in every instance. */
const MIGRATION_LOCK_KEY = 727_274_001;

async function pendingMigrations(db: Queryable): Promise<typeof MIGRATIONS> {
  const { rows } = await db.query("SELECT id FROM schema_migrations");
  const applied = new Set(rows.map((row) => Number(row.id)));
  return MIGRATIONS.filter((migration) => !applied.has(migration.id));
}

async function migrate(db: Database): Promise<void> {
  // The usual case, one round trip: the schema is already up to date.
  try {
    if ((await pendingMigrations(db)).length === 0) return;
  } catch {
    // First run: the bookkeeping table does not exist yet.
  }

  await db.transaction(async (tx) => {
    // Several instances can start at the same moment. The lock makes them
    // take turns, and it is released when the transaction ends.
    await tx.query("SELECT pg_advisory_xact_lock($1)", [MIGRATION_LOCK_KEY]);
    await tx.exec(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        id         INTEGER PRIMARY KEY,
        name       TEXT NOT NULL,
        applied_at TEXT NOT NULL
      );
      ALTER TABLE schema_migrations ENABLE ROW LEVEL SECURITY;
    `);
    for (const migration of await pendingMigrations(tx)) {
      await tx.exec(migration.sql);
      await tx.query("INSERT INTO schema_migrations (id, name, applied_at) VALUES ($1, $2, $3)", [
        migration.id,
        migration.name,
        new Date().toISOString(),
      ]);
    }
  });
}

// ---- Access ----------------------------------------------------------------

/**
 * One connection pool per process. Kept on globalThis because in development
 * Next.js reloads modules on every edit, and a second embedded database on
 * the same folder would corrupt it.
 */
const globalForDb = globalThis as unknown as { __abhyasDb?: Promise<Database> };

async function open(): Promise<Database> {
  const { DATABASE_URL, DATABASE_PATH } = getEnv();
  const db = DATABASE_URL ? openPostgres(DATABASE_URL) : await openEmbedded(DATABASE_PATH);
  try {
    await migrate(db);
  } catch (error) {
    await db.close().catch(() => undefined);
    throw error;
  }
  return db;
}

export function getDb(): Promise<Database> {
  if (!globalForDb.__abhyasDb) {
    const opening = open();
    globalForDb.__abhyasDb = opening;
    // A failed start (database briefly unreachable) must not be remembered:
    // the next request tries again.
    opening.catch(() => {
      if (globalForDb.__abhyasDb === opening) globalForDb.__abhyasDb = undefined;
    });
  }
  return globalForDb.__abhyasDb;
}

/** Tests only: empty every table, keeping the schema. */
export async function resetDbForTests(): Promise<void> {
  const db = await getDb();
  await db.exec("TRUNCATE interview_sessions CASCADE");
}

/** Tests only: drop the connection so the next call opens a fresh one. */
export async function closeDbForTests(): Promise<void> {
  const current = globalForDb.__abhyasDb;
  globalForDb.__abhyasDb = undefined;
  if (current) await (await current.catch(() => null))?.close();
}
