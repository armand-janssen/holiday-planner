import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import type { Pool } from "pg";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { migrate, pendingMigrations } from "./migrate.ts";

test("only migrations that were not applied yet are pending, in file name order", () => {
  expect(
    pendingMigrations(["003_c.sql", "001_a.sql", "002_b.sql"], ["001_a.sql"]),
  ).toEqual(["002_b.sql", "003_c.sql"]);
});

test("files that are not .sql are ignored", () => {
  expect(pendingMigrations(["001_a.sql", "README.md"], [])).toEqual(["001_a.sql"]);
});

test("nothing is pending when everything was applied", () => {
  expect(pendingMigrations(["001_a.sql"], ["001_a.sql"])).toEqual([]);
});

describe("migrate", () => {
  let directory: URL;
  let queries: string[];

  beforeEach(async () => {
    directory = pathToFileURL((await mkdtemp(join(tmpdir(), "migrations-"))) + "/");
    await writeFile(new URL("001_a.sql", directory), "create table a ()");
    queries = [];
  });
  afterEach(() => rm(directory, { recursive: true }));

  /** A pool that records every statement and fails on the ones in `failing`. */
  function fakePool(failing: Record<string, Error> = {}) {
    const query = async (sql: string) => {
      queries.push(sql);
      if (failing[sql]) throw failing[sql];
      return { rows: [] };
    };
    return { query, connect: async () => ({ query, release: () => {} }) } as unknown as Pool;
  }

  test("applies a pending migration inside a transaction and records it", async () => {
    await migrate(fakePool(), directory);
    expect(queries.slice(2)).toEqual([
      "begin",
      "create table a ()",
      "insert into schema_migrations (name) values ($1)",
      "commit",
    ]);
  });

  test("rolls back and reports the migration's own error when its sql fails", async () => {
    const broken = new Error("syntax error");
    await expect(
      migrate(fakePool({ "create table a ()": broken }), directory),
    ).rejects.toBe(broken);
    expect(queries.slice(2)).toEqual(["begin", "create table a ()", "rollback"]);
  });

  test("still reports the migration's own error when the rollback fails too", async () => {
    const broken = new Error("syntax error");
    const pool = fakePool({ "create table a ()": broken, rollback: new Error("connection lost") });
    await expect(migrate(pool, directory)).rejects.toBe(broken);
  });
});
