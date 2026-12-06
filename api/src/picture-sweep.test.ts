import { randomUUID } from "node:crypto";
import { mkdtempSync, readdirSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, test, vi } from "vitest";
import type { Db } from "./auth.ts";
import { sweepPictures } from "./picture-sweep.ts";
import { createPictureStore } from "./pictures.ts";

const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1]);
// A database whose rows name `files`.
const naming = (files: string[]) => ({ query: async () => ({ rows: files.map((file) => ({ file })) }) }) as unknown as Db;

afterEach(() => vi.restoreAllMocks());

/** A folder with two pictures and a partial file, all over an hour old. */
async function oldFolder() {
  const dir = mkdtempSync(join(tmpdir(), "picture-sweep-"));
  const store = createPictureStore(dir);
  const pictures = [await store.save(jpeg, "image/jpeg"), await store.save(jpeg, "image/jpeg")];
  const partial = `.${randomUUID()}.jpg.partial`;
  writeFileSync(join(dir, partial), "half");
  const old = new Date(Date.now() - 2 * 60 * 60 * 1000);
  for (const name of [...pictures, partial]) utimesSync(join(dir, name), old, old);
  return { dir, store, pictures, partial };
}

test("when the database names none of the old pictures in the folder, as an empty or wrong one, they stay and it says why; partial files go", async () => {
  for (const [what, files] of [
    ["no row", []],
    ["rows that name only files that are not in the folder", ["00000000-0000-0000-0000-000000000000.jpg"]],
    ["a row that names only a young file", ["young"]],
  ] as const) {
    const { dir, store, pictures, partial } = await oldFolder();
    const young = await store.save(jpeg, "image/jpeg");
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    logged.mockClear();
    expect(await sweepPictures(naming(files.map((file) => (file === "young" ? young : file))), store), what).toEqual([partial]);
    expect(readdirSync(dir).sort(), what).toEqual([...pictures, young].sort());
    expect(logged, what).toHaveBeenCalledWith(expect.stringContaining("names none of the 2 old pictures"));
  }
});

test("when a row names one old picture in the folder, the old pictures no row names are removed", async () => {
  const { dir, store, pictures, partial } = await oldFolder();
  const [named, stray] = pictures;
  expect((await sweepPictures(naming([named]), store)).sort()).toEqual([stray, partial].sort());
  expect(readdirSync(dir)).toEqual([named]);
});
