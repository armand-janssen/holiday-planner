import {
  MAX_PHOTO_CHOICES,
  MAX_PHOTO_WORDS,
  MAX_URL_LENGTH,
  OTHER_CATEGORY,
  isPixabayPage,
  type Coordinates,
  type ExamplePhoto,
  type PhotoChoice,
} from "@holiday-planner/shared";
import type { Db } from "./auth.ts";
import { plainText } from "./commons.ts";
import { fetchHeld, HttpError, under, Unusable } from "./held-download.ts";
import { pictureType, type PictureType } from "./pictures.ts";

// Example photos from Pixabay (FR-19, NFR-18): the search, the thumbnails and the download of the
// chosen photo, and where a chosen photo is kept. Nothing here knows stays or POIs but the table
// names below: the search and the choice work for anything a trip has.
//
// The key is a query parameter of Pixabay's search (its API has no other way), so an address is
// never logged or passed on with its query, and no error about the search is logged but in fixed
// texts (an address without its query may be part of them).

/**
 * The settings. PIXABAY_API_KEY switches the feature on; without it nothing is searched.
 * PIXABAY_URL is the search's address. PIXABAY_MEDIA_URLS the addresses (comma-separated) that
 * thumbnails and photos may come from, also after a redirect (as COMMONS_MEDIA_URLS): Pixabay's
 * documentation shows thumbnails on cdn.pixabay.com and the photos on pixabay.com/get/.
 * PIXABAY_TIMEOUT_SECONDS is the time a search (with its thumbnails) or a download gets: 8 when
 * not set. Throws, naming the setting, when that is not a number above zero.
 */
export function examplePhotoSettings(env: Record<string, string | undefined> = process.env) {
  const seconds = Number(env.PIXABAY_TIMEOUT_SECONDS || 8);
  if (!Number.isFinite(seconds) || seconds <= 0) throw new Error("PIXABAY_TIMEOUT_SECONDS must be a number above zero");
  return {
    apiKey: (env.PIXABAY_API_KEY ?? "").trim(),
    searchUrl: env.PIXABAY_URL || "https://pixabay.com/api/",
    mediaUrls: (env.PIXABAY_MEDIA_URLS || "https://pixabay.com/,https://cdn.pixabay.com/").split(",").map((url) => url.trim()),
    timeoutMs: seconds * 1000,
  };
}

// Pixabay asks that answers are cached for 24 hours; its photo addresses are valid that long too.
const CACHE_MS = 24 * 60 * 60 * 1000;
// The cache holds at most this many answers and this many bytes of thumbnails. An answer is at
// most 9 thumbnails of 100 kB, about 1.2 MB as data URLs: the bytes hold at least 16 of those
// (a usual thumbnail is some kilobytes, so in practice the 1000 answers bound it, at a few MB).
const MAX_CACHED = 1000;
const MAX_CACHED_BYTES = 20_000_000;
// The photos shown in a trip that may be chosen there: the last 10 searches' worth, the oldest forgotten
// first; and at most this many trips, so that one trip cannot push the others out.
const MAX_OFFERED_PER_TRIP = 10 * MAX_PHOTO_CHOICES;
const MAX_OFFERED_TRIPS = 1000;
// Pixabay's limit is 100 requests a minute for a key; one user gets at most 10 of them.
const REQUESTS_PER_MINUTE = 100;
const USER_REQUESTS_PER_MINUTE = 10;
const MAX_USERS = 1000;
// When Pixabay says the limit is reached without saying for how long, and the most it is believed.
const BLOCK_MS = 60_000;
const MAX_BLOCK_MS = 60 * 60 * 1000;
const ANSWER_MAX_BYTES = 1_000_000;
// A thumbnail is at most 150 pixels: some kilobytes. A chosen photo is at most 640 pixels (an
// example photo of a place) or 1280 (a trip's header photo, as wide as a wide screen's header).
const PREVIEW_MAX_BYTES = 100_000;
const PHOTO_MAX_BYTES = { web: 1_000_000, large: 2_000_000 };
const MAX_PHOTOGRAPHER_LENGTH = 100;

/** The size of a chosen photo: Pixabay's `webformatURL` (640 pixels) or `largeImageURL` (1280). */
export type PhotoSize = keyof typeof PHOTO_MAX_BYTES;

/** A result as kept: what is shown, and where the thumbnail and the photo in each size are. */
type Hit = ExamplePhoto & { id: number; preview: string; photo: Record<PhotoSize, string> };

/**
 * An answer as cached: the photos as shown (with their thumbnails), the results they came from, when,
 * the thumbnails' size, and whether every thumbnail was had (only then is it cached).
 */
type Cached = { photos: PhotoChoice[]; hits: Hit[]; at: number; bytes: number; complete: boolean };

/** Why a search or a download gave nothing: off (no key), too many requests, too slow, or anything else. */
export type PhotoFailure = "off" | "busy" | "timeout" | "failed";

/** A chosen photo, downloaded: its bytes, the type judged from them, its credit and Pixabay's id. */
export type DownloadedPhoto = { bytes: Buffer; type: PictureType; credit: ExamplePhoto; pixabayId: number };

export type PhotoSearchGateway = {
  /** Whether the feature is on: a key is set. */
  available: boolean;
  /**
   * At most 9 photos for `words` in `language`, each with its thumbnail, searched for by the user
   * `user`; they may be chosen in the trip `scope` from then on.
   */
  search(scope: string, words: string, language: string, user: string): Promise<PhotoChoice[] | PhotoFailure>;
  /** The photo `id` in `size` (640 pixels when not given), when it was shown in the trip `scope` within the last 24 hours: else "unknown". */
  download(scope: string, id: number, size?: PhotoSize): Promise<DownloadedPhoto | PhotoFailure | "unknown">;
};

/** Pixabay said, or the app's own count says, that no more may be asked for now. */
class Busy extends Error {}

/** A page on Pixabay as a link: only https on pixabay.com itself, without a user name, else null. */
const pixabayPage = (value: unknown) => {
  if (!isPixabayPage(value) || value.length > MAX_URL_LENGTH || /[\u0000- \u007f]/.test(value)) return null;
  const url = URL.parse(value);
  return url && url.host === "pixabay.com" && !url.username && !url.password ? url.href : null;
};

/** The results in Pixabay's answer that can be shown: an id, a photographer, a thumbnail and a photo. */
function readHits(body: Buffer): Hit[] {
  let answer: { hits?: unknown } | null;
  try {
    answer = JSON.parse(body.toString()) as typeof answer;
  } catch {
    throw new Unusable("an answer that is no JSON");
  }
  if (!Array.isArray(answer?.hits)) throw new Unusable("an answer without hits");
  return answer.hits
    .flatMap((raw: unknown) => {
      const { id, user, pageURL, previewURL, webformatURL, largeImageURL } = (raw ?? {}) as Record<string, unknown>;
      const photographer = plainText(user, MAX_PHOTOGRAPHER_LENGTH);
      if (typeof id !== "number" || !Number.isSafeInteger(id) || id <= 0 || !photographer) return [];
      if (typeof previewURL !== "string" || typeof webformatURL !== "string" || typeof largeImageURL !== "string") return [];
      return [{ id, photographer, page: pixabayPage(pageURL), preview: previewURL, photo: { web: webformatURL, large: largeImageURL } }];
    })
    .slice(0, MAX_PHOTO_CHOICES);
}

/** Search words as a cache key: case and runs of space do not make another search. */
export const normalWords = (words: string, language: string) => `${language}:${words.toLowerCase().replace(/\s+/g, " ").trim()}`;

/**
 * The gateway to Pixabay at `searchUrl` with `apiKey`; without a key it is off and asks nothing.
 * An answer is cached for 24 hours by its words, with its thumbnails, so the same search asks
 * nothing of Pixabay or its media hosts. At most 100 searches a minute go out, at most 10 of them
 * for one user, and none while Pixabay says its limit is reached (`X-RateLimit-Remaining` 0, or
 * HTTP 429) until its `X-RateLimit-Reset`. Thumbnails and photos come only from under
 * `mediaUrls`, by the shared download (redirects by hand, size cap), and must be a JPEG, PNG or
 * WebP by their bytes. `now` is the clock: the API's, so the test stack can move it on. All of it
 * lives in this process.
 */
export function createPhotoSearch({
  apiKey,
  searchUrl,
  mediaUrls,
  timeoutMs = 8000,
  now = Date.now,
}: Partial<ReturnType<typeof examplePhotoSettings>> & { now?: () => number }): PhotoSearchGateway {
  const allowed = (mediaUrls ?? []).map(under).filter((url) => url !== null);
  const cache = new Map<string, Cached>();
  let cachedBytes = 0;
  const offered = new Map<string, Map<number, { hit: Hit; at: number }>>();
  let asked: number[] = [];
  const askedBy = new Map<string, number[]>();
  let blockedUntil = -Infinity;

  /** Whether `at` is younger than `limit`: a time after now was on a clock that has been put back since, so as good as old. */
  const recent = (at: number, limit: number) => {
    const age = now() - at;
    return age >= 0 && age < limit;
  };
  /** Keeps `value` under `key` as the newest, forgetting the oldest beyond `max`; answers what was forgotten. */
  const keep = <K, T>(map: Map<K, T>, key: K, value: T, max: number): T[] => {
    const forgotten: T[] = [];
    const before = map.get(key);
    if (before !== undefined && before !== value) forgotten.push(before);
    map.delete(key);
    map.set(key, value);
    while (map.size > max) {
      const oldest = map.keys().next().value!;
      forgotten.push(map.get(oldest)!);
      map.delete(oldest);
    }
    return forgotten;
  };
  /** Caches an answer, forgetting the oldest ones beyond the cache's bounds. */
  const remember = (key: string, answer: Cached) => {
    cachedBytes += answer.bytes;
    for (const old of keep(cache, key, answer, MAX_CACHED)) cachedBytes -= old.bytes;
    while (cachedBytes > MAX_CACHED_BYTES && cache.size > 1) {
      const oldest = cache.keys().next().value!;
      cachedBytes -= cache.get(oldest)!.bytes;
      cache.delete(oldest);
    }
  };
  /** No more until Pixabay's window resets, when `headers` say it is used up (or `always`, after a 429); else no block. */
  const block = (headers: Headers, always: boolean) => {
    if (!always && headers.get("x-ratelimit-remaining") !== "0") {
      blockedUntil = -Infinity;
      return;
    }
    const reset = Number(headers.get("x-ratelimit-reset"));
    blockedUntil = now() + (Number.isFinite(reset) && reset > 0 ? Math.min(reset * 1000, MAX_BLOCK_MS) : BLOCK_MS);
  };
  /** The times in `times` within the last minute: a time after now was on a clock put back since. */
  const lastMinute = (times: number[], time: number) => times.filter((at) => at <= time && time - at < 60_000);

  /** Pixabay's results for `words`. Throws `Busy` without asking when no more may be asked, for anyone or for `user`. */
  async function ask(words: string, language: string, user: string, signal: AbortSignal): Promise<Hit[]> {
    const time = now();
    // A block further away than any can be was set on a clock that has been put back since.
    if (blockedUntil > time && blockedUntil - time <= MAX_BLOCK_MS) throw new Busy();
    const own = lastMinute(askedBy.get(user) ?? [], time);
    asked = lastMinute(asked, time);
    if (own.length >= USER_REQUESTS_PER_MINUTE || asked.length >= REQUESTS_PER_MINUTE) throw new Busy();
    asked.push(time);
    keep(askedBy, user, [...own, time], MAX_USERS);
    const url = new URL(searchUrl!);
    url.search = new URLSearchParams({
      key: apiKey!,
      q: words,
      lang: language,
      image_type: "photo",
      orientation: "horizontal",
      safesearch: "true",
      per_page: String(MAX_PHOTO_CHOICES),
    }).toString();
    try {
      // Only this very address: a redirect anywhere else is refused.
      return readHits(await fetchHeld(url, [url.href], { accept: "application/json" }, signal, ANSWER_MAX_BYTES, (headers) => block(headers, false)));
    } catch (error) {
      if (error instanceof HttpError && error.status === 429) {
        block(error.headers, true);
        throw new Busy();
      }
      throw error;
    }
  }

  /** The bytes at `address` when it is under the media addresses, at most `maxBytes`, and a picture. Throws when not. */
  async function picture(address: string, maxBytes: number, signal: AbortSignal) {
    const url = URL.parse(address);
    if (!url) throw new Unusable("an address that is none");
    const bytes = await fetchHeld(url, allowed, { accept: "image/jpeg, image/png, image/webp" }, signal, maxBytes);
    const type = pictureType(bytes);
    if (!type) throw new Unusable("a file that is no JPEG, PNG or WebP");
    return { bytes, type };
  }

  /** Pixabay's answer for `words` with the thumbnails, those that could be had. Throws when it cannot be had, or not one thumbnail. */
  async function fetchAnswer(words: string, language: string, user: string, signal: AbortSignal): Promise<Cached> {
    const hits = await ask(words, language, user, signal);
    const at = now();
    // A thumbnail that cannot be had leaves its photo out.
    const previews = await Promise.all(
      hits.map(({ preview }) =>
        picture(preview, PREVIEW_MAX_BYTES, signal).then(
          ({ bytes, type }) => `data:${type};base64,${bytes.toString("base64")}`,
          () => null,
        ),
      ),
    );
    // Out of time is a failure, not "nothing found"; and so is not one thumbnail of the results.
    signal.throwIfAborted();
    if (hits.length > 0 && previews.every((preview) => !preview)) throw new Unusable("no thumbnail could be had");
    const shown = hits.flatMap((hit, index) => (previews[index] ? [{ hit, preview: previews[index] }] : []));
    return {
      photos: shown.map(({ hit, preview }) => ({ id: hit.id, photographer: hit.photographer, preview })),
      hits: shown.map(({ hit }) => hit),
      at,
      bytes: shown.reduce((total, { preview }) => total + preview.length, 0),
      complete: shown.length === hits.length,
    };
  }

  /** What went wrong, as a fixed text without any address's query, logged; and the failure it is. */
  const failure = (what: string, error: unknown, signal: AbortSignal): PhotoFailure => {
    if (error instanceof Busy) return "busy";
    const reason = signal.aborted ? "no answer in time" : error instanceof HttpError || error instanceof Unusable ? error.message : "no answer";
    console.error(`example photos: ${what} failed: ${reason}`);
    return signal.aborted ? "timeout" : "failed";
  };

  return {
    available: !!apiKey,
    async search(scope, words, language, user) {
      if (!apiKey) return "off";
      const signal = AbortSignal.timeout(timeoutMs);
      try {
        const key = normalWords(words, language);
        let answer = cache.get(key);
        if (!answer || !recent(answer.at, CACHE_MS)) {
          answer = await fetchAnswer(words, language, user, signal);
          // With a thumbnail missing it is shown, but asked again next time.
          if (answer.complete) remember(key, answer);
        }
        const trip = offered.get(scope) ?? new Map<number, { hit: Hit; at: number }>();
        for (const hit of answer.hits) {
          // Just shown, so the trip's newest. An id shown before by a newer answer keeps that answer's time and
          // credit; one from after now was set on a clock that has been put back since, and counts as old.
          const before = trip.get(hit.id);
          const newer = before && before.at > answer.at && before.at <= now();
          keep(trip, hit.id, newer ? before : { hit, at: answer.at }, MAX_OFFERED_PER_TRIP);
        }
        keep(offered, scope, trip, MAX_OFFERED_TRIPS);
        return answer.photos;
      } catch (error) {
        return failure("a search", error, signal);
      }
    },
    async download(scope, id, size = "web") {
      if (!apiKey) return "off";
      const offer = offered.get(scope)?.get(id);
      // Within the 24 hours of the answer it came in: Pixabay's photo addresses last that long.
      if (!offer || !recent(offer.at, CACHE_MS)) return "unknown";
      const signal = AbortSignal.timeout(timeoutMs);
      try {
        const { bytes, type } = await picture(offer.hit.photo[size], PHOTO_MAX_BYTES[size], signal);
        return { bytes, type, credit: { photographer: offer.hit.photographer, page: offer.hit.page }, pixabayId: id };
      } catch (error) {
        return failure("a download", error, signal);
      }
    },
  };
}

/** Whose an example photo (an option of a stay, or a POI) or a header photo (a trip) is. A stay itself has none: `photoPlace` finds its option. */
export type PhotoOwner = { of: "options" | "pois" | "trips"; id: string };
const ownerColumn = { options: "option_id", pois: "poi_id", trips: "trip_id" } as const;

// The English words for a stay's type: "other" says nothing. A POI's category has its own (`poi_categories`).
const STAY_WORDS: Record<string, string> = { camping: "campsite", hotel: "hotel", bnb: "bed and breakfast" };

/**
 * The words searched for when none are given: `words`, the English ones of the category or
 * stay type (empty: it says nothing), and the town at the place, as far as they are known; never anything from the place's name, which is free
 * text. "travel" when neither says anything.
 */
export function defaultWords(words: string, town: string | null): string {
  return ([words, town?.trim()].filter(Boolean).join(" ") || "travel").slice(0, MAX_PHOTO_WORDS);
}

// A town is asked of the geocoder in this long at most: a search without it is better than a slow one.
const TOWN_TIMEOUT_MS = 2000;
const MAX_TOWNS = 1000;
// "No town here" is asked again after this long: the geocoder may have failed.
const NO_TOWN_KEPT_MS = 10 * 60 * 1000;

/**
 * The town at a spot, by `town` (the geocoder's lookup), asked once per spot: a town found is kept
 * in memory, "no town" (also when the geocoder fails) for 10 minutes on the clock `now`; at most
 * 1000 spots, the oldest forgotten first.
 */
export function townFinder(town: (spot: Coordinates, timeoutMs: number) => Promise<string | null>, now = Date.now) {
  const known = new Map<string, { name: string | null; at: number }>();
  return async (spot: Coordinates) => {
    const key = `${spot.lat},${spot.lon}`;
    const remembered = known.get(key);
    const age = remembered ? now() - remembered.at : -1;
    if (remembered && (remembered.name || (age >= 0 && age < NO_TOWN_KEPT_MS))) return remembered.name;
    const name = await town(spot, TOWN_TIMEOUT_MS).catch(() => null);
    known.delete(key);
    known.set(key, { name, at: now() });
    if (known.size > MAX_TOWNS) known.delete(known.keys().next().value!);
    return name;
  };
}

/**
 * The stay or POI `id` in the trip: the search words of its category or type, where it is and
 * whose its example photo is (the POI's, or that of the stay's option `optionId`, its chosen one when not
 * given); undefined when the trip has no such place, or the stay no such option.
 */
export async function photoPlace(db: Db, table: "stays" | "pois", tripId: string, id: string, optionId?: string): Promise<({ owner: PhotoOwner; words: string } & Coordinates) | undefined> {
  if (table === "pois") {
    // A category without words of its own is searched for by its English name; "other" says nothing.
    const found = await db.query<{ words: string } & Coordinates>(
      `select case when photo_words = '' and code <> $3 then name_en else photo_words end
         as words, lat, lon from pois join poi_categories on code = category where trip_id = $1 and id = $2`,
      [tripId, id, OTHER_CATEGORY],
    );
    const poi = found.rows.at(0);
    return poi && { ...poi, owner: { of: "pois", id } };
  }
  const found = await db.query<{ option_id: string; type: string } & Coordinates>(
    `select stay_options.id as option_id, type, lat, lon from stays join stay_options on stay_id = stays.id
     where trip_id = $1 and stays.id = $2 and stay_options.id = coalesce($3, chosen_option_id)`,
    [tripId, id, optionId ?? null],
  );
  const stay = found.rows.at(0);
  return stay && { owner: { of: "options", id: stay.option_id }, words: STAY_WORDS[stay.type] ?? "", lat: stay.lat, lon: stay.lon };
}

/** A place's example photo as kept: its credit, and the file in the picture store with its type. */
export type StoredExamplePhoto = ExamplePhoto & { file: string; type: PictureType };

/** The example photo of `owner`; null when it has none. */
export async function storedPhoto(db: Db, { of, id }: PhotoOwner): Promise<StoredExamplePhoto | null> {
  const found = await db.query<StoredExamplePhoto>(`select file, type, photographer, page from example_photos where ${ownerColumn[of]} = $1`, [id]);
  return found.rows.at(0) ?? null;
}

/** Keeps `photo` as the example photo of `owner`, and answers the file it replaced, if any. */
export async function keepPhoto(db: Db, { of, id }: PhotoOwner, photo: StoredExamplePhoto & { pixabayId: number }): Promise<string | null> {
  const column = ownerColumn[of];
  // The old row's file comes back in the same statement, so no other change can come in between.
  const replaced = await db.query<{ file: string | null }>(
    `insert into example_photos (${column}, file, type, photographer, page, pixabay_id) values ($1, $2, $3, $4, $5, $6)
     on conflict (${column}) do update
       set file = excluded.file, type = excluded.type, photographer = excluded.photographer, page = excluded.page, pixabay_id = excluded.pixabay_id
     returning old.file as file`,
    [id, photo.file, photo.type, photo.photographer, photo.page, photo.pixabayId],
  );
  return replaced.rows[0]?.file ?? null;
}

/** Removes the example photo of `owner`, and answers its file, if it had one. */
export async function dropPhoto(db: Db, { of, id }: PhotoOwner): Promise<string | null> {
  const removed = await db.query<{ file: string }>(`delete from example_photos where ${ownerColumn[of]} = $1 returning file`, [id]);
  return removed.rows[0]?.file ?? null;
}

/** Removes the example and header photos whose place or trip is gone, and answers their files. */
export async function dropUnusedPhotos(db: Db): Promise<string[]> {
  const removed = await db.query<{ file: string }>("delete from example_photos where option_id is null and poi_id is null and trip_id is null returning file");
  return removed.rows.map(({ file }) => file);
}
