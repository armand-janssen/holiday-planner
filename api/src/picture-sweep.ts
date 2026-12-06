import type { Db } from "./auth.ts";
import type { PictureStore } from "./pictures.ts";

// A picture file is never removed while it is younger than this: it may be one that is being
// stored, whose row is not written yet.
const SWEEP_AFTER_MS = 60 * 60 * 1000;

/**
 * Run at the API's start and then daily: removes the files in the picture folder that no row names
 * and that are older than an hour at `now` (ms, the real time: file times are on it), such as those
 * left by a crash, a failed removal or a restore. The rows that name a file: a place's picture
 * (place_details) and an example or header photo (example_photos). While the database names none
 * of the old pictures in the folder, they all stay and that is logged: it may be empty or the wrong
 * one. Leftover partial files go in every case. Answers the names removed.
 */
export function sweepPictures(db: Db, pictures: PictureStore, now = Date.now()): Promise<string[]> {
  return pictures.sweep(now - SWEEP_AFTER_MS, async (old) => {
    const found = await db.query<{ file: string }>(
      "select picture->>'file' as file from place_details where picture is not null union select file from example_photos",
    );
    const named = new Set(found.rows.map(({ file }) => file));
    // Partial files (".<name>.partial") are never named.
    const stored = old.filter((name) => !name.endsWith(".partial"));
    if (stored.length === 0 || stored.some((name) => named.has(name))) return named;
    console.error(
      `picture sweep: the database names none of the ${stored.length} old pictures in the folder, so they are kept: is the API on the right database?`,
    );
    return new Set([...named, ...stored]);
  });
}
