import { randomUUID } from "node:crypto";
import * as fs from "node:fs/promises";
import { join } from "node:path";

// Picture files on the server, in one folder: stored, read and removed by a name the store made up.
// Which picture belongs to what is kept in the database; this only knows files.

/**
 * The picture types the app stores and serves. No SVG (it can carry scripts) and no GIF.
 * scripts/backup.sh restores files by these extensions: change both together.
 */
export const PICTURE_TYPES = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" } as const;
export type PictureType = keyof typeof PICTURE_TYPES;

const startsWith = (bytes: Uint8Array, prefix: number[], at = 0) => prefix.every((byte, index) => bytes[at + index] === byte);
const ascii = (text: string) => [...text].map((character) => character.charCodeAt(0));

/** The type of a picture judged from its first bytes, never from a name or a header: null when it is none of the three. */
export function pictureType(bytes: Uint8Array): PictureType | null {
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) return "image/jpeg";
  if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return "image/png";
  if (startsWith(bytes, ascii("RIFF")) && startsWith(bytes, ascii("WEBP"), 8)) return "image/webp";
  return null;
}

// The only names the store gives, so no name can reach outside the folder.
const NAME = String.raw`[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|png|webp)`;
const STORED_NAME = new RegExp(`^${NAME}$`);
// A picture being written: ".<stored name>.partial".
const PARTIAL_NAME = new RegExp(String.raw`^\.${NAME}\.partial$`);

/**
 * The most bytes all pictures together may take: PICTURES_MAX_MB megabytes, 200 when not set.
 * It bounds the folder, not the disk: each daily backup copies the folder. Throws, naming the setting,
 * when it is not a whole number of at least 1.
 */
export function picturesMaxBytes(env: Record<string, string | undefined> = process.env): number {
  const megabytes = Number(env.PICTURES_MAX_MB || 200);
  if (!Number.isInteger(megabytes) || megabytes < 1) throw new Error("PICTURES_MAX_MB must be a whole number of at least 1");
  return megabytes * 1024 * 1024;
}

export type PictureStore = {
  /** Stores `bytes` and answers the new file's name. Throws when it cannot (a full disk): then no file is left. */
  save(bytes: Uint8Array, type: PictureType): Promise<string>;
  /** The stored picture's bytes, or null when there is no such file. */
  read(name: string): Promise<Buffer | null>;
  /** Removes the stored picture; one that is not there is no error. */
  remove(name: string): Promise<void>;
  /** Counts the bytes of the pictures in the folder, once at start: after that the store keeps count itself. */
  measure(): Promise<number>;
  /**
   * Removes the stored pictures and leftover partial files last changed before `before` (ms since
   * 1970) whose name is not in the set `keep` answers for those old names, and answers the names
   * removed. `keep` is asked after the folder is read, so a name written meanwhile counts. Any
   * other file is left.
   */
  sweep(before: number, keep: (old: string[]) => Promise<Set<string>>): Promise<string[]>;
};

/**
 * The pictures in the folder `dir`, together at most `maxBytes`: a picture that would take them
 * over is not stored. `io` is the file system, replaced in tests only.
 */
export function createPictureStore(
  dir: string,
  io: Pick<typeof fs, "writeFile" | "rename" | "unlink" | "readFile" | "readdir" | "stat"> = fs,
  maxBytes = Infinity,
): PictureStore {
  const missing = (error: unknown) => (error as { code?: unknown }).code === "ENOENT";
  // The bytes of the stored pictures, kept in memory so a save does not list the folder.
  let used = 0;
  const store: PictureStore = {
    async measure() {
      let total = 0;
      for (const name of await io.readdir(dir)) {
        if (STORED_NAME.test(name)) total += await io.stat(join(dir, name)).then(({ size }) => size, () => 0);
      }
      used = total;
      return used;
    },
    async save(bytes, type) {
      if (used + bytes.length > maxBytes) throw new Error(`the pictures would take more than their budget of ${maxBytes} bytes`);
      const name = `${randomUUID()}.${PICTURE_TYPES[type]}`;
      // Written under a name no reader asks for, then renamed: a picture is there whole or not at all.
      const partial = join(dir, `.${name}.partial`);
      try {
        await io.writeFile(partial, bytes, { mode: 0o600, flag: "wx" });
        await io.rename(partial, join(dir, name));
        used += bytes.length;
        return name;
      } catch (error) {
        await io.unlink(partial).catch(() => {});
        throw error;
      }
    },
    async read(name) {
      if (!STORED_NAME.test(name)) return null;
      try {
        return await io.readFile(join(dir, name));
      } catch (error) {
        if (missing(error)) return null;
        throw error;
      }
    },
    async sweep(before, keep) {
      const old: string[] = [];
      for (const name of await io.readdir(dir)) {
        if (!STORED_NAME.test(name) && !PARTIAL_NAME.test(name)) continue;
        const file = await io.stat(join(dir, name)).catch(() => null);
        if (file?.isFile() && file.mtimeMs < before) old.push(name);
      }
      const kept = await keep(old);
      const removed: string[] = [];
      for (const name of old.filter((name) => !kept.has(name))) {
        try {
          // A stored picture through remove, so the budget counts it free; a partial file was never counted.
          await (STORED_NAME.test(name) ? store.remove(name) : io.unlink(join(dir, name)));
          removed.push(name);
        } catch (error) {
          if (!missing(error)) console.error(`pictures: ${name} not removed:`, error instanceof Error ? error.message : error);
        }
      }
      return removed;
    },
    async remove(name) {
      if (!STORED_NAME.test(name)) return;
      const size = await io.stat(join(dir, name)).then(({ size }) => size, () => 0);
      await io.unlink(join(dir, name)).then(
        () => (used = Math.max(0, used - size)),
        (error: unknown) => {
          if (!missing(error)) throw error;
        },
      );
    },
  };
  return store;
}
