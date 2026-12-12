// One-time copy of your Supabase data into the local SQLite database.
// Only reads from Supabase. Usage: npm run import:supabase [-- --replace]
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";

// Parents first, so foreign keys hold while inserting.
const TABLES = [
  "foods",
  "daily_logs",
  "log_entries",
  "meal_presets",
  "meal_preset_items",
  "user_goals",
];
const PAGE_SIZE = 1000;

async function fetchTable(table, { url, key, fetchImpl }) {
  const rows = [];

  for (;;) {
    const endpoint = `${url.replace(/\/+$/, "")}/rest/v1/${table}?select=*&order=id&limit=${PAGE_SIZE}&offset=${rows.length}`;
    const response = await fetchImpl(endpoint, {
      headers: { apikey: key, Authorization: `Bearer ${key}` },
    });

    if (!response.ok) {
      throw new Error(
        `Could not read "${table}" from Supabase (${response.status}): ${await response.text()}`,
      );
    }

    const page = await response.json();
    if (!page.length) return rows;
    rows.push(...page);
  }
}

function toSqlValue(column, value) {
  if (value === null || value === undefined) return null;
  if (typeof value === "object") return JSON.stringify(value);
  // Timestamps are compared as text locally, so store them all in one format.
  if (column === "created_at" || column === "updated_at") {
    return new Date(value).toISOString();
  }
  return value;
}

export async function importFromSupabase({
  url,
  key,
  dbFile,
  replace = false,
  fetchImpl = fetch,
}) {
  // Download everything before touching the local database.
  const data = {};
  for (const table of TABLES) {
    data[table] = await fetchTable(table, { url, key, fetchImpl });
  }

  fs.mkdirSync(path.dirname(dbFile), { recursive: true });
  const db = new DatabaseSync(dbFile);

  try {
    db.exec("PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;");
    db.exec(fs.readFileSync(path.join(process.cwd(), "lib", "schema.sql"), "utf8"));

    const hasData = TABLES.filter((table) => table !== "user_goals").some(
      (table) => db.prepare(`SELECT 1 FROM ${table} LIMIT 1`).get(),
    );
    if (hasData) {
      if (!replace) {
        throw new Error(
          "The local database already has data. Run `npm run import:supabase -- --replace` to overwrite it (a backup is made first).",
        );
      }
      const backup = `${dbFile}.backup-${Date.now()}.db`;
      db.prepare("VACUUM INTO ?").run(backup);
      console.log(`Backed up the current database to ${backup}`);
    }

    db.exec("BEGIN IMMEDIATE");
    try {
      for (const table of [...TABLES].reverse()) {
        // Keep the default goals row if Supabase has none.
        if (table === "user_goals" && !data[table].length) continue;
        db.exec(`DELETE FROM ${table}`);
      }

      for (const table of TABLES) {
        const columns = db
          .prepare(`PRAGMA table_info(${table})`)
          .all()
          .map((column) => column.name);

        for (const row of data[table]) {
          const present = columns.filter((column) => row[column] !== undefined);
          db.prepare(
            `INSERT INTO ${table} (${present.join(", ")}) VALUES (${present.map(() => "?").join(", ")})`,
          ).run(...present.map((column) => toSqlValue(column, row[column])));
        }
      }

      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  } finally {
    db.close();
  }

  return Object.fromEntries(TABLES.map((table) => [table, data[table].length]));
}

async function main() {
  const envFile = path.join(process.cwd(), ".env.local");
  if (fs.existsSync(envFile)) process.loadEnvFile(envFile);

  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) {
    throw new Error(
      "Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in .env.local first.",
    );
  }

  const dbFile =
    process.env.TRACKROS_DB ?? path.join(process.cwd(), "data", "trackros.db");
  const counts = await importFromSupabase({
    url,
    key,
    dbFile,
    replace: process.argv.includes("--replace"),
  });

  console.table(counts);
  console.log(`Imported into ${dbFile}`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  main().catch((error) => {
    console.error(error.message);
    process.exit(1);
  });
}
