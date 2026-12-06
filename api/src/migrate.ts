import { readdir, readFile } from "node:fs/promises";
import type { Pool } from "pg";

const defaultDirectory = new URL("../migrations/", import.meta.url);

export function pendingMigrations(files: string[], applied: string[]): string[] {
  return files
    .filter((file) => file.endsWith(".sql") && !applied.includes(file))
    .sort();
}

/** Applies every migration in `directory` (default /api/migrations) that this database has not seen yet. */
// shortcut: no lock against two API instances migrating at once, add an advisory lock when the API is scaled out.
export async function migrate(pool: Pool, directory = defaultDirectory): Promise<void> {
  await pool.query(
    "create table if not exists schema_migrations (name text primary key, applied_at timestamptz not null default now())",
  );
  const applied = await pool.query<{ name: string }>("select name from schema_migrations");
  const pending = pendingMigrations(
    await readdir(directory),
    applied.rows.map((row) => row.name),
  );
  for (const name of pending) {
    const sql = await readFile(new URL(name, directory), "utf8");
    const client = await pool.connect();
    try {
      await client.query("begin");
      await client.query(sql);
      await client.query("insert into schema_migrations (name) values ($1)", [name]);
      await client.query("commit");
    } catch (error) {
      // A failing rollback must not hide why the migration failed.
      await client.query("rollback").catch(() => {});
      throw error;
    } finally {
      client.release();
    }
    console.log(`migration applied: ${name}`);
  }
}
