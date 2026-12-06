import { randomBytes } from "node:crypto";
import { mkdtempSync, readdirSync, utimesSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Pool } from "pg";
import { afterEach, beforeEach, expect, test } from "vitest";
import { migrate } from "./migrate.ts";
import { sweepPictures } from "./picture-sweep.ts";
import { createPictureStore } from "./pictures.ts";

// The daily sweep of the picture folder on a real database and a real folder: a file that a place
// picture or an example or header photo names is kept, whatever its age.
const connection = { host: "127.0.0.1", port: Number(process.env.TEST_DB_PORT ?? 3723), user: "test", password: "test" };
const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1]);

let server: Pool;
let db: Pool;
let name: string;

beforeEach(async () => {
  name = `t_${randomBytes(8).toString("hex")}`;
  server = new Pool({ ...connection, database: "test" });
  await server.query(`create database ${name}`);
  db = new Pool({ ...connection, database: name });
  await migrate(db);
});

afterEach(async () => {
  await db.end();
  await server.query(`drop database ${name}`);
  await server.end();
});

test("the sweep removes the pictures older than an hour that no row names, and keeps those a place or a photo names", async () => {
  const dir = mkdtempSync(join(tmpdir(), "picture-sweep-db-"));
  const store = createPictureStore(dir);
  const [place, photo, stray, young] = await Promise.all([1, 2, 3, 4].map(() => store.save(jpeg, "image/jpeg")));
  await db.query(
    `insert into place_details (osm_type, osm_id, picture) values ('W', 1, $1), ('W', 2, null)`,
    [JSON.stringify({ file: place, type: "image/jpeg", author: "Robin", licence: "CC0", licenceUrl: null, page: null })],
  );
  // A photo whose place is gone (all owners null) still names its file until the API removes both.
  await db.query(`insert into example_photos (file, type, photographer, pixabay_id) values ($1, 'image/jpeg', 'Sanne', 1)`, [photo]);
  const now = Date.now();
  const old = new Date(now - 60 * 60 * 1000 - 1000);
  for (const file of [place, photo, stray]) utimesSync(join(dir, file), old, old);

  expect(await sweepPictures(db, store, now)).toEqual([stray]);
  expect(readdirSync(dir).sort()).toEqual([place, photo, young].sort());
});
