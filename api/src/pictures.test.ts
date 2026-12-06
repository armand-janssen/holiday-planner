import { randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, utimesSync, writeFileSync } from "node:fs";
import * as fs from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, test, vi } from "vitest";
import { createPictureStore, pictureType, picturesMaxBytes } from "./pictures.ts";

const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1]);
const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d]);
const webp = Buffer.concat([Buffer.from("RIFF"), Buffer.from([0x24, 0, 0, 0]), Buffer.from("WEBPVP8 ")]);
afterEach(() => vi.restoreAllMocks());

const folder = () => mkdtempSync(join(tmpdir(), "pictures-test-"));

test("the type of a picture is judged from its first bytes: JPEG, PNG and WebP only", () => {
  expect(pictureType(jpeg)).toBe("image/jpeg");
  expect(pictureType(png)).toBe("image/png");
  expect(pictureType(webp)).toBe("image/webp");
  for (const [what, bytes] of [
    ["SVG", Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>')],
    ["GIF", Buffer.from("GIF89a\u0001\u0000\u0001\u0000")],
    ["HTML", Buffer.from("<!doctype html><title>x</title>")],
    ["a RIFF that is no WebP", Buffer.concat([Buffer.from("RIFF"), Buffer.from([0, 0, 0, 0]), Buffer.from("WAVEfmt ")])],
    ["a JPEG cut off after two bytes", jpeg.subarray(0, 2)],
    ["nothing", Buffer.alloc(0)],
  ] as const) {
    expect(pictureType(bytes), what).toBeNull();
  }
});

test("a picture is stored under a name the store makes up, with the extension of its type, readable by its owner only", async () => {
  const dir = folder();
  const store = createPictureStore(dir);
  const name = await store.save(png, "image/png");
  expect(name).toMatch(/^[0-9a-f-]{36}\.png$/);
  expect(await store.save(jpeg, "image/jpeg")).toMatch(/\.jpg$/);
  expect(await store.save(webp, "image/webp")).toMatch(/\.webp$/);
  expect(readFileSync(join(dir, name))).toEqual(png);
  expect(statSync(join(dir, name)).mode & 0o777).toBe(0o600);
  expect(await store.read(name)).toEqual(png);
  // Nothing but the three pictures: no temporary file is left.
  expect(readdirSync(dir)).toHaveLength(3);
});

test("a removed picture is gone; removing or reading one that is not there is no error", async () => {
  const dir = folder();
  const store = createPictureStore(dir);
  const name = await store.save(jpeg, "image/jpeg");
  await store.remove(name);
  expect(readdirSync(dir)).toEqual([]);
  await store.remove(name);
  expect(await store.read(name)).toBeNull();
});

test("only a name the store makes up is read or removed: never another file", async () => {
  const dir = folder();
  writeFileSync(join(dir, "secret.txt"), "x");
  const store = createPictureStore(join(dir, "pictures"));
  for (const name of ["../secret.txt", "secret.txt", "/etc/passwd", ".hidden.jpg", "00000000-0000-0000-0000-000000000000.svg", ""]) {
    await expect(store.read(name), name).resolves.toBeNull();
    await store.remove(name);
  }
  expect(readdirSync(dir)).toEqual(["secret.txt"]);
});

test("a write that fails, as on a full disk, throws and leaves no file behind", async () => {
  const dir = folder();
  const full = createPictureStore(dir, {
    ...fs,
    writeFile: async (path: Parameters<typeof fs.writeFile>[0]) => {
      // Part of it was written before the disk was full.
      writeFileSync(path as string, "half");
      throw Object.assign(new Error("ENOSPC: no space left on device"), { code: "ENOSPC" });
    },
  });
  await expect(full.save(jpeg, "image/jpeg")).rejects.toThrow("ENOSPC");
  expect(readdirSync(dir)).toEqual([]);
});

test("a picture appears whole or not at all: written apart, then renamed", async () => {
  const dir = folder();
  const seen: string[] = [];
  const store = createPictureStore(dir, {
    ...fs,
    rename: async (from: Parameters<typeof fs.rename>[0], to: Parameters<typeof fs.rename>[1]) => {
      seen.push(...readdirSync(dir));
      await fs.rename(from, to);
    },
  });
  const name = await store.save(jpeg, "image/jpeg");
  // While written, the file had another name that no reader asks for.
  expect(seen).toEqual([`.${name}.partial`]);
  expect(readdirSync(dir)).toEqual([name]);
});

test("a folder that does not exist fails the write, not the process", async () => {
  await expect(createPictureStore(join(folder(), "missing")).save(jpeg, "image/jpeg")).rejects.toThrow();
});

test("the pictures may take up PICTURES_MAX_MB megabytes in all: 200 when not set; anything but a whole number of at least 1 is refused", () => {
  expect(picturesMaxBytes({})).toBe(200 * 1024 * 1024);
  expect(picturesMaxBytes({ PICTURES_MAX_MB: "5" })).toBe(5 * 1024 * 1024);
  for (const value of ["0", "-1", "1.5", "lots"]) expect(() => picturesMaxBytes({ PICTURES_MAX_MB: value }), value).toThrow("PICTURES_MAX_MB");
});

test("a picture that would take the folder over its budget is not stored: the save throws and writes nothing", async () => {
  const dir = folder();
  const store = createPictureStore(dir, fs, jpeg.length * 2);
  await store.save(jpeg, "image/jpeg");
  await store.save(jpeg, "image/jpeg");
  await expect(store.save(jpeg, "image/jpeg")).rejects.toThrow("budget");
  expect(readdirSync(dir)).toHaveLength(2);
});

test("a removed picture frees its room in the budget", async () => {
  const store = createPictureStore(folder(), fs, jpeg.length);
  const name = await store.save(jpeg, "image/jpeg");
  await store.remove(name);
  await expect(store.save(jpeg, "image/jpeg")).resolves.toMatch(/\.jpg$/);
});

test("at start the store counts the pictures already in the folder, and only those, without reading them again on every save", async () => {
  const dir = folder();
  await createPictureStore(dir).save(jpeg, "image/jpeg");
  writeFileSync(join(dir, "notes.txt"), "x".repeat(10_000));
  let listed = 0;
  const store = createPictureStore(dir, { ...fs, readdir: (async (path: string) => (listed++, fs.readdir(path))) as typeof fs.readdir }, jpeg.length * 2);
  expect(await store.measure()).toBe(jpeg.length);
  await store.save(jpeg, "image/jpeg");
  await expect(store.save(jpeg, "image/jpeg")).rejects.toThrow("budget");
  expect(listed).toBe(1);
});

test("a sweep removes the old pictures and leftover partial files that are not named, and nothing else", async () => {
  const dir = folder();
  const store = createPictureStore(dir, fs, jpeg.length * 3);
  const named = await store.save(jpeg, "image/jpeg");
  const stray = await store.save(jpeg, "image/jpeg");
  const young = await store.save(jpeg, "image/jpeg");
  const partial = `.${randomUUID()}.png.partial`;
  const youngPartial = `.${randomUUID()}.png.partial`;
  for (const name of [partial, youngPartial, "notes.txt", ".hidden.jpg"]) writeFileSync(join(dir, name), "x");
  mkdirSync(join(dir, ".restore.partial"));
  const hourAgo = Date.now() - 60 * 60 * 1000;
  const old = new Date(hourAgo - 1000);
  for (const name of [named, stray, partial, "notes.txt", ".hidden.jpg", ".restore.partial"]) utimesSync(join(dir, name), old, old);
  const asked: string[][] = [];
  const removed = await store.sweep(hourAgo, async (old) => (asked.push(old), new Set([named])));
  // Asked once, with the old pictures and partial files only.
  expect(asked.map((old) => [...old].sort())).toEqual([[named, stray, partial].sort()]);
  expect(removed.sort()).toEqual([partial, stray].sort());
  expect(readdirSync(dir).sort()).toEqual([named, young, youngPartial, "notes.txt", ".hidden.jpg", ".restore.partial"].sort());
  // The removed picture's room is free again.
  await expect(store.save(jpeg, "image/jpeg")).resolves.toMatch(/\.jpg$/);
});

test("a file the sweep cannot remove is logged and left; the others are removed all the same", async () => {
  const dir = folder();
  const locked = await createPictureStore(dir).save(jpeg, "image/jpeg");
  const stray = await createPictureStore(dir).save(jpeg, "image/jpeg");
  const old = new Date(Date.now() - 2 * 60 * 60 * 1000);
  for (const name of [locked, stray]) utimesSync(join(dir, name), old, old);
  const store = createPictureStore(dir, {
    ...fs,
    unlink: async (path: Parameters<typeof fs.unlink>[0]) => {
      if (String(path).endsWith(locked)) throw Object.assign(new Error("EACCES: permission denied"), { code: "EACCES" });
      await fs.unlink(path);
    },
  });
  const logged = vi.spyOn(console, "error").mockImplementation(() => {});
  expect(await store.sweep(Date.now() - 60 * 60 * 1000, async () => new Set())).toEqual([stray]);
  expect(readdirSync(dir)).toEqual([locked]);
  expect(logged).toHaveBeenCalledWith(`pictures: ${locked} not removed:`, "EACCES: permission denied");
});
