import { isWebUrl, LANGUAGES, MAX_URL_LENGTH, NO_DETAILS, type OsmRef, type PlaceDetails, type PlacePicture } from "@holiday-planner/shared";
import type { Db } from "./auth.ts";
import { fetchCommonsPicture, type commonsSettings } from "./commons.ts";
import { osmColumns, toOsm, type OsmColumns } from "./osm-columns.ts";
import type { PictureStore, PictureType } from "./pictures.ts";

// The place details gateway: every call to OpenStreetMap's Nominatim, to Wikidata and to
// Wikimedia Commons is made here, and nothing of their own answers leaves this file but the few
// texts a place card shows and the picture's file.

/** A picture as kept: its credit, and the file in the picture store with its type. */
export type StoredPicture = PlacePicture & { file: string; type: PictureType };

/** A lookup's result: what was fetched, whether that is all of it, and the picture file it saved, if any. */
type Lookup = { fetched: Fetched; complete: boolean; saved?: string };

/** What the services know of one OpenStreetMap object: the description per UI language, the website, the opening hours and the picture. */
export type Fetched = { descriptions: Partial<Record<string, string>>; website: string | null; openingHours: string | null; picture: StoredPicture | null };

/** Where the gateway keeps what it fetched, by OpenStreetMap object, so a page never asks again. `fetchedAt` is in ms on the gateway's clock. */
export type DetailsCache = {
  get(osm: OsmRef): Promise<(Fetched & { fetchedAt: number }) | null>;
  /** Keeps `fetched` for `osm`, and answers the picture file it had before when that is another one: no longer needed. */
  put(osm: OsmRef, fetched: Fetched, fetchedAt: number): Promise<string | null>;
  /** Forgets every object with a picture that no option of a stay, chosen or not, and no POI has any more, and answers their picture files. */
  removeUnused(): Promise<string[]>;
  /** Forgets what is known of `osm` when its picture is still the file `file`: the next view fetches it anew. */
  forget(osm: OsmRef, file: string): Promise<void>;
};

/**
 * The details of a place, from the cache, or fetched when it has none or `refresh` asks for them
 * anew; the picture of a place, from the picture store; and the clean-up after stays or POIs were
 * removed or changed. Never throws for a picture: a picture that cannot be had is none.
 */
export type DetailsGateway = {
  /** `user` is who asks, so one user cannot hold all the waiting turns. */
  details(osm: OsmRef, language: string, refresh: boolean, user: string): Promise<PlaceDetails>;
  /**
   * The picture of a place: its file's name and type, and its bytes when asked (null when the file
   * cannot be read: then the place's details are forgotten, so the next view fetches them anew).
   */
  picture(osm: OsmRef): Promise<{ file: string; type: PictureType; bytes(): Promise<Buffer | null> } | null>;
  removeUnusedPictures(): Promise<void>;
};

/**
 * The OpenStreetMap object of the place of a POI or of a stay's option `optionId`, its chosen one when not given (`table`
 * "pois" or "stays"), in a trip that `accessTrip` allowed: null when it has none, undefined when the trip has no such stay or POI, or the stay no such option.
 */
export async function placeOsm(db: Db, table: "stays" | "pois", tripId: string, id: string, optionId?: string): Promise<OsmRef | null | undefined> {
  const found =
    table === "pois"
      ? await db.query<OsmColumns>(`select ${osmColumns} from pois where trip_id = $1 and id = $2`, [tripId, id])
      : await db.query<OsmColumns>(
          `select ${osmColumns} from stays join stay_options on stay_id = stays.id
           where trip_id = $1 and stays.id = $2 and stay_options.id = coalesce($3, chosen_option_id)`,
          [tripId, id, optionId ?? null],
        );
  const row = found.rows.at(0);
  return row && toOsm(row);
}

/** The details cache in the database: one entry per object, whichever trips have it. "Nothing known" is an entry too. */
export function createDetailsCache(db: Db): DetailsCache {
  return {
    async get({ type, id }) {
      const found = await db.query<Fetched & { fetchedAt: number }>(
        `select descriptions, website, opening_hours as "openingHours", picture, extract(epoch from fetched_at)::float8 * 1000 as "fetchedAt"
         from place_details where osm_type = $1 and osm_id = $2`,
        [type, id],
      );
      return found.rows.at(0) ?? null;
    },
    async put({ type, id }, { descriptions, website, openingHours, picture }, fetchedAt) {
      // The old row's picture comes back in the same statement, so no other change can come in between.
      const replaced = await db.query<{ file: string | null }>(
        `insert into place_details (osm_type, osm_id, descriptions, website, opening_hours, picture, fetched_at)
         values ($1, $2, $3, $4, $5, $6, to_timestamp($7::float8 / 1000))
         on conflict (osm_type, osm_id) do update
           set descriptions = excluded.descriptions, website = excluded.website, opening_hours = excluded.opening_hours,
               picture = excluded.picture, fetched_at = excluded.fetched_at
         returning old.picture->>'file' as file`,
        [type, id, JSON.stringify(descriptions), website, openingHours, picture && JSON.stringify(picture), fetchedAt],
      );
      const file = replaced.rows[0]?.file ?? null;
      return file !== picture?.file ? file : null;
    },
    async removeUnused() {
      // One statement: an object an option or POI refers to at the time it runs keeps its picture. The
      // details go too, so a place that refers to the object later fetches them and the picture anew.
      const removed = await db.query<{ file: string }>(
        `delete from place_details d
         where picture is not null
           and not exists (select from stay_options o where o.osm_type = d.osm_type and o.osm_id = d.osm_id)
           and not exists (select from pois p where p.osm_type = d.osm_type and p.osm_id = d.osm_id)
         returning picture->>'file' as file`,
      );
      return removed.rows.map(({ file }) => file);
    },
    async forget({ type, id }, file) {
      await db.query("delete from place_details where osm_type = $1 and osm_id = $2 and picture->>'file' = $3", [type, id, file]);
    },
  };
}

// Longest texts kept: OpenStreetMap allows 255 characters in a tag; a Wikidata description is short.
const MAX_DESCRIPTION_LENGTH = 500;
const MAX_OPENING_HOURS_LENGTH = 255;

/** A text from a service without control characters, trimmed and cut to `max`; null when there is none. */
const text = (value: unknown, max: number) => {
  if (typeof value !== "string") return null;
  const cleaned = value.replace(/[\u0000-\u001f\u007f]+/g, " ").trim().slice(0, max).trim();
  return cleaned === "" ? null : cleaned;
};

/** A website only when it is an absolute http or https address that a POI's url may be: no longer, no control characters. */
const website = (value: unknown) => {
  const url = typeof value === "string" ? value.trim() : "";
  return url.length <= MAX_URL_LENGTH && !/[\u0000-\u001f\u007f]/.test(url) && isWebUrl(url) ? url : null;
};

// The most a service's answer may be: a place's details are a few kilobytes.
const MAX_ANSWER_BYTES = 1_000_000;
// A refresh of details fetched this recently answers them as they are, so nobody can keep the services busy.
const REFRESH_AFTER_MS = 10 * 60 * 1000;
// A failed or incomplete lookup is answered as it was for this long, so a failing service is not asked on every view.
const FAILURE_KEPT_MS = 10 * 60 * 1000;
// The most failures remembered at once: the oldest is forgotten first.
const MAX_FAILURES = 1000;
// A lookup that would start with less time left than this is refused: it could only fail, and would be remembered as failed.
const MIN_LOOKUP_MS = 1000;
// The most waiting turns one user may hold, so one user cannot leave everybody else without a turn.
const MAX_WAITING_PER_USER = 2;
const WIKIDATA_ITEM = /^Q[1-9]\d{0,11}$/;
// "Nothing known" is asked again after this long: OpenStreetMap and Wikidata are edited all the time.
const NOTHING_KNOWN_FOR_MS = 7 * 24 * 60 * 60 * 1000;
const knowsNothing = ({ descriptions, website, openingHours, picture }: Fetched) =>
  Object.keys(descriptions).length === 0 && !website && !openingHours && !picture;
// A Commons file name as Wikidata writes one: no "|", which would ask for more than one file.
const COMMONS_FILE = /^[^|#<>[\]{}\u0000-\u001f\u007f]{1,240}$/;

/** The description in `language` when there is one, else in English; the picture's credit, not where its file is. */
const pick = ({ descriptions, website, openingHours, picture }: Fetched, language: string): PlaceDetails => ({
  description: descriptions[language] ?? descriptions.en ?? null,
  website,
  openingHours,
  picture: picture && { author: picture.author, licence: picture.licence, licenceUrl: picture.licenceUrl, page: picture.page },
});

/** The first usable value of a Wikidata statement: a preferred one first; a deprecated one is known to be wrong. */
const claimValue = (claims: unknown, usable: (value: unknown) => unknown) => {
  const values = Array.isArray(claims) ? (claims as { rank?: unknown; mainsnak?: { datavalue?: { value?: unknown } } }[]) : [];
  const kept = values.filter((claim) => claim?.rank !== "deprecated" && usable(claim?.mainsnak?.datavalue?.value));
  return (kept.find((claim) => claim.rank === "preferred") ?? kept[0])?.mainsnak?.datavalue?.value;
};

/**
 * The gateway's settings. NOMINATIM_URL and WIKIDATA_URL are the services' addresses, the public
 * ones when not set. PLACE_DETAILS_CONTACT is how the services can reach whoever runs the app
 * (an e-mail address or a web page), sent in the User-Agent as Wikimedia asks; empty when not set.
 */
export function detailsSettings(env: Record<string, string | undefined> = process.env) {
  return {
    nominatimUrl: env.NOMINATIM_URL || "https://nominatim.openstreetmap.org",
    wikidataUrl: env.WIKIDATA_URL || "https://www.wikidata.org",
    contact: (env.PLACE_DETAILS_CONTACT ?? "").replace(/[\u0000-\u001f\u007f()]/g, "").trim(),
  };
}

/**
 * The gateway to Nominatim's lookup at `nominatimUrl` and Wikidata at `wikidataUrl`. With a
 * `cache`, a place that is in it is not asked for again: only a refresh of details older than 10
 * minutes asks anew, and "nothing known" older than 7 days counts as not cached. What the
 * services answered, also "nothing known", is put in it with the time on the clock `now`; a
 * failure never is, nor what OpenStreetMap answered when Wikidata then failed. Such a failed or
 * incomplete lookup is remembered in memory for 10 minutes and answered as it was, without asking
 * or taking a turn; a cached entry is answered rather than it. A failure or a timeout is no
 * details: never an error.
 *
 * Nominatim's usage policy allows at most 1 request a second for the whole app: lookups start
 * at least a second apart, each waiting its turn (`wait`). Lookups of the same object at the same
 * time share one. A lookup gets `timeoutMs` in all, its wait for a turn included: one whose turn
 * would leave it less than a second gives no details at once, and neither does one from a user who
 * already holds 2 waiting turns. Such a refused lookup is not remembered as failed. The turns live
 * in the memory of this one API process.
 */
export function createDetailsGateway(
  {
    nominatimUrl,
    wikidataUrl,
    contact = "",
    timeoutMs = 5000,
    pictureTimeoutMs = 10_000,
    now = Date.now,
    wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    commons,
    pictures,
  }: {
    nominatimUrl: string;
    wikidataUrl: string;
    contact?: string;
    timeoutMs?: number;
    pictureTimeoutMs?: number;
    now?: () => number;
    wait?: (ms: number) => Promise<unknown>;
    commons?: ReturnType<typeof commonsSettings>;
    pictures?: PictureStore;
  },
  cache?: DetailsCache,
): DetailsGateway {
  // Both services ask to be told which app calls them; Wikimedia also asks for a way to reach its operator.
  const userAgent = `holiday-planner/1.0${contact ? ` (${contact})` : ""}`;
  let nextTurn = -Infinity;
  // The turns each user is waiting for, by user.
  const waiting = new Map<string, number>();

  /** The JSON at `path` under `base` with `parameters`. Throws, saying why, on anything but a success. */
  async function getJson(base: string, path: string, parameters: Record<string, string>, signal: AbortSignal): Promise<unknown> {
    // Only the configured address decides host and path.
    const url = new URL(base);
    url.pathname = `${url.pathname.replace(/\/$/, "")}${path}`;
    url.search = new URLSearchParams(parameters).toString();
    const response = await fetch(url, { headers: { "user-agent": userAgent, accept: "application/json" }, signal });
    if (!response.ok || !response.body) {
      await response.body?.cancel();
      throw new Error(`HTTP ${response.status}`);
    }
    // Read up to the most an answer may be, so a huge one never fills the API's memory.
    const chunks: Uint8Array[] = [];
    let size = 0;
    for await (const chunk of response.body) {
      size += chunk.length;
      if (size > MAX_ANSWER_BYTES) throw new Error(`an answer of more than ${MAX_ANSWER_BYTES} bytes`);
      chunks.push(chunk);
    }
    return JSON.parse(Buffer.concat(chunks).toString());
  }

  /**
   * What the services know of `osm`, and whether that is all of it: not when Wikidata failed
   * after OpenStreetMap answered, which is then what OpenStreetMap knows. Throws, saying why, when
   * OpenStreetMap cannot say.
   */
  async function lookUp({ type, id }: OsmRef, signal: AbortSignal): Promise<Lookup> {
    const found = await getJson(nominatimUrl, "/lookup", { osm_ids: `${type}${id}`, extratags: "1", format: "json" }, signal);
    if (!Array.isArray(found)) throw new Error("a lookup answer that is no list");
    // An object Nominatim does not know is an empty list: nothing known.
    const tags = ((found[0] as { extratags?: unknown } | undefined)?.extratags ?? {}) as Record<string, unknown>;
    const fetched: Fetched = {
      descriptions: {},
      website: website(tags.website) ?? website(tags["contact:website"]),
      openingHours: text(tags.opening_hours, MAX_OPENING_HOURS_LENGTH),
      picture: null,
    };
    const item = typeof tags.wikidata === "string" && WIKIDATA_ITEM.test(tags.wikidata) ? tags.wikidata : null;
    if (!item) return { fetched, complete: true };
    try {
      const known = await addWikidata(item, fetched, signal);
      const saved = known ? await addPicture({ type, id }, known, fetched, signal) : undefined;
      return { fetched, complete: true, saved };
    } catch (error) {
      console.error("place details: Wikidata or Commons failed:", error instanceof Error ? error.message : error);
      return { fetched, complete: false };
    }
  }

  // One picture step at a time for the whole API: Wikimedia asks for one API request at a time.
  let pictureTurn: Promise<unknown> = Promise.resolve();

  /**
   * Adds the picture of the Wikidata `item` (its statement P18, a Commons file) to `fetched`,
   * stored in the picture store, when there is a store and a cache to keep where it is. Commons
   * gets `pictureTimeoutMs` on top of the lookup's own time, its wait for its turn included.
   * Throws, saying why, when Wikidata or Commons fails or the picture cannot be stored.
   */
  async function addPicture(osm: OsmRef, item: string, fetched: Fetched, signal: AbortSignal): Promise<string | undefined> {
    if (!pictures || !commons || !cache) return;
    const answer = (await getJson(wikidataUrl, "/w/api.php", { action: "wbgetclaims", entity: item, property: "P18", format: "json" }, signal)) as {
      claims?: { P18?: unknown };
    } | null;
    if (typeof answer?.claims !== "object" || answer.claims === null) throw new Error("a Wikidata answer without claims");
    const file = claimValue(answer.claims.P18, (value) => typeof value === "string" && COMMONS_FILE.test(value)) as string | undefined;
    if (!file) return;
    const limit = AbortSignal.timeout(pictureTimeoutMs);
    const step = pictureTurn.then(async () => {
      limit.throwIfAborted();
      return fetchCommonsPicture(file, { ...commons, userAgent }, limit);
    });
    pictureTurn = step.catch(() => {});
    const picture = await step;
    if (!picture) return;
    // A picture that cannot be stored (a full disk, a folder over its budget or not writable) is
    // no new picture: the details are complete all the same, the place keeps the picture it had
    // (so nothing is removed), and a refresh tries it again.
    try {
      fetched.picture = { ...picture.credit, file: await pictures.save(picture.bytes, picture.type), type: picture.type };
      return fetched.picture.file;
    } catch (error) {
      console.error("place picture: not stored:", error instanceof Error ? error.message : error);
      fetched.picture = (await cache.get(osm))?.picture ?? null;
    }
  }

  /**
   * Adds the descriptions of the Wikidata `item` in the UI languages to `fetched`, and its official
   * website when OpenStreetMap had none. Only what the card needs is asked: the descriptions, and
   * the one statement. Answers the item's id, or null when Wikidata no longer has it. Throws, saying
   * why, when Wikidata cannot say.
   */
  async function addWikidata(item: string, fetched: Fetched, signal: AbortSignal): Promise<string | null> {
    const ask = (parameters: Record<string, string>) => getJson(wikidataUrl, "/w/api.php", { ...parameters, format: "json" }, signal);
    type Entity = { id?: unknown; missing?: unknown; descriptions?: Record<string, { value?: unknown }> };
    const answer = (await ask({ action: "wbgetentities", ids: item, props: "descriptions", languages: LANGUAGES.join("|") })) as {
      entities?: Record<string, Entity>;
    } | null;
    const entities = Object.values(answer?.entities ?? {});
    // An item merged into another is answered under that other's id: then it is the one entity there.
    const entity = answer?.entities?.[item] ?? (entities.length === 1 ? entities[0] : undefined);
    if (typeof entity !== "object" || entity === null) throw new Error("a Wikidata answer without the item");
    // An item that was deleted: nothing more to know.
    if (entity.missing !== undefined) return null;
    // The id is asked for next: only an id as Wikidata writes them.
    if (typeof entity.id !== "string" || !WIKIDATA_ITEM.test(entity.id)) throw new Error("a Wikidata answer with an item id that is none");
    for (const language of LANGUAGES) {
      const description = text(entity.descriptions?.[language]?.value, MAX_DESCRIPTION_LENGTH);
      if (description) fetched.descriptions[language] = description;
    }
    if (fetched.website) return entity.id;
    // P856 is "official website".
    const claimed = ((await ask({ action: "wbgetclaims", entity: entity.id, property: "P856" })) as { claims?: { P856?: unknown } } | null)?.claims;
    // An error comes as a success without claims: that is no answer, not "no website".
    if (typeof claimed !== "object" || claimed === null) throw new Error("a Wikidata answer without claims");
    fetched.website = website(claimValue(claimed.P856, website));
    return entity.id;
  }

  /**
   * What the services know of `osm` and whether it is complete, null when they fail or are too
   * slow, or "refused" when the turn is too far away, or `user` already holds too many waiting
   * turns, and nothing was asked.
   */
  async function fetchDetails(osm: OsmRef, user: string): Promise<Lookup | null | "refused"> {
    const time = now();
    // A next turn further away than any wait there can be was set on a clock that has been put back since.
    if (nextTurn - time > timeoutMs + 1000) nextTurn = time;
    const turn = Math.max(time, nextTurn);
    // A lookup that need not wait has all of its time.
    if (turn > time && turn - time > timeoutMs - MIN_LOOKUP_MS) {
      console.error("place details: too many lookups waiting for Nominatim's 1 request a second");
      return "refused";
    }
    const held = waiting.get(user) ?? 0;
    if (turn > time && held >= MAX_WAITING_PER_USER) {
      console.error(`place details: user ${user} holds too many of the turns waiting for Nominatim`);
      return "refused";
    }
    nextTurn = turn + 1000;
    if (turn > time) {
      waiting.set(user, held + 1);
      try {
        await wait(turn - time);
      } finally {
        const left = waiting.get(user)! - 1;
        if (left) waiting.set(user, left);
        else waiting.delete(user);
      }
    }
    try {
      // What is left of the time limit after the wait covers both services and reading their answers.
      return await lookUp(osm, AbortSignal.timeout(timeoutMs - (turn - time)));
    } catch (error) {
      // Logged with its cause, never passed on: the services' own words are not for the client.
      console.error("place details failed:", error instanceof Error ? error.message : error);
      return null;
    }
  }

  // The lookups going on, by object: a second request for the same object waits for the same one.
  const running = new Map<string, ReturnType<typeof fetchDetails>>();
  const shared = (osm: OsmRef, user: string) => {
    const key = `${osm.type}${osm.id}`;
    let lookup = running.get(key);
    if (!lookup) {
      lookup = fetchDetails(osm, user).finally(() => running.delete(key));
      running.set(key, lookup);
    }
    return lookup;
  };

  // The lookups that failed or came back incomplete, by object, with when: answered as they were for a while.
  // Kept in this process only: after a restart a failing service is asked once more.
  const failures = new Map<string, { result: Lookup | null; at: number }>();
  /** Whether something that happened at `at` is younger than `limit`: something after now was on a clock that has been put back since, so as good as old. */
  const recent = (at: number, limit: number) => {
    const age = now() - at;
    return age >= 0 && age < limit;
  };

  /** A picture file that is no longer needed is removed; failing that is logged, never passed on. */
  const removePicture = (file: string) =>
    pictures?.remove(file).catch((error: unknown) => console.error("place picture: not removed:", error instanceof Error ? error.message : error));

  /** Puts what was fetched in the cache, and removes the picture it replaced; when that fails, the new picture too, unless a row names it. */
  async function store(osm: OsmRef, fetched: Fetched, saved: string | undefined) {
    let replaced: string | null | undefined;
    try {
      replaced = await cache?.put(osm, fetched, now());
    } catch (error) {
      // Only a file this lookup saved: a picture carried over is still the cached entry's. And only
      // when no row names it: a view sharing this lookup may have kept it. Unsure is kept: the daily sweep removes it.
      const named = saved && (await cache?.get(osm).then((entry) => entry?.picture?.file === saved, () => true));
      if (saved && !named) await removePicture(saved);
      throw error;
    }
    if (replaced) await removePicture(replaced);
  }

  return {
    async picture(osm) {
      const picture = (await cache?.get(osm))?.picture;
      if (!picture || !pictures) return null;
      return {
        file: picture.file,
        type: picture.type,
        async bytes() {
          try {
            const bytes = await pictures.read(picture.file);
            if (bytes) return bytes;
            // A file that is gone, as after a restore whose pictures are older than its dump.
            await cache?.forget(osm, picture.file);
          } catch (error) {
            console.error("place picture: not read:", error instanceof Error ? error.message : error);
          }
          return null;
        },
      };
    },
    async removeUnusedPictures() {
      try {
        for (const file of (await cache?.removeUnused()) ?? []) await removePicture(file);
      } catch (error) {
        console.error("place pictures: clean-up failed:", error instanceof Error ? error.message : error);
      }
    },
    async details(osm, language, refresh, user) {
      const cached = await cache?.get(osm);
      const fresh = (limit: number) => !!cached && recent(cached.fetchedAt, limit);
      const keep = refresh ? fresh(REFRESH_AFTER_MS) : !!cached && (!knowsNothing(cached) || fresh(NOTHING_KNOWN_FOR_MS));
      if (cached && keep) return pick(cached, language);
      const key = `${osm.type}${osm.id}`;
      const failed = failures.get(key);
      const remembered = failed && recent(failed.at, FAILURE_KEPT_MS);
      const answer = remembered ? failed.result : await shared(osm, user);
      // Nothing was asked: nothing to remember, so the next view tries again.
      if (answer === "refused") return cached ? pick(cached, language) : NO_DETAILS;
      const result = answer;
      if (result?.complete) {
        failures.delete(key);
        await store(osm, result.fetched, result.saved);
        return pick(result.fetched, language);
      }
      if (!remembered) {
        // Deleted first, so it is the newest: the oldest is forgotten first.
        failures.delete(key);
        failures.set(key, { result, at: now() });
        if (failures.size > MAX_FAILURES) failures.delete(failures.keys().next().value!);
      }
      // A cached entry is better than a lookup that failed or is incomplete.
      if (cached) return pick(cached, language);
      return result ? pick(result.fetched, language) : NO_DETAILS;
    },
  };
}
