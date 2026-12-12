import "server-only";

import fs from "node:fs";
import path from "node:path";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";

const globalForDb = globalThis as unknown as { trackrosDb?: DatabaseSync };

function openDatabase(): DatabaseSync {
  const file =
    process.env.TRACKROS_DB ?? path.join(process.cwd(), "data", "trackros.db");

  if (file !== ":memory:") {
    fs.mkdirSync(path.dirname(file), { recursive: true });
  }

  const db = new DatabaseSync(file);
  db.exec(
    "PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;",
  );
  // SQLite's lower() only folds ASCII; food names can contain e.g. "Ñ".
  db.function("unicode_lower", { deterministic: true }, (value) =>
    typeof value === "string" ? value.toLowerCase() : value,
  );
  db.exec(fs.readFileSync(path.join(process.cwd(), "lib", "schema.sql"), "utf8"));
  return db;
}

/** One connection per process, kept across dev-server hot reloads. */
export function getDb(): DatabaseSync {
  globalForDb.trackrosDb ??= openDatabase();
  return globalForDb.trackrosDb;
}

export function all<T>(sql: string, ...params: SQLInputValue[]): T[] {
  return getDb()
    .prepare(sql)
    .all(...params)
    .map((row) => ({ ...row }) as T);
}

export function get<T>(sql: string, ...params: SQLInputValue[]): T | null {
  return all<T>(sql, ...params)[0] ?? null;
}

export function run(sql: string, ...params: SQLInputValue[]): void {
  getDb().prepare(sql).run(...params);
}

/** Runs fn atomically. fn must be synchronous. Nested calls join the outer one. */
export function transaction<T>(fn: () => T): T {
  const db = getDb();
  if (db.isTransaction) return fn();

  db.exec("BEGIN IMMEDIATE");
  try {
    const result = fn();
    db.exec("COMMIT");
    return result;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}
