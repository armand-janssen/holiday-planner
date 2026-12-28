import {
  MAX_NOTES_LENGTH,
  MAX_POIS_AT_ONCE,
  MAX_URL_LENGTH,
  POI_SOURCES,
  isWebUrl,
  type ApiError,
  type Poi,
  type Trip,
  type TripAction,
} from "@holiday-planner/shared";
import { idInPath, idPattern, idRule, notFound, type Answer } from "./answers.ts";
import { inTransaction, type Db } from "./auth.ts";
import { dayInput, dayRefusal, lockTrip, poiIdsInput, setPoiDay } from "./days.ts";
import { poiColumns, toPoi, type PoiRow } from "./poi-rows.ts";
import { controlCharacters, mappedPlaceInput } from "./validation.ts";

/** What a user fills in for a POI. Its day is planned on its own (`days.ts`). */
export type PoiInput = Omit<Poi, "id" | "day" | "dayOrder">;

/** The POI in a request body, or the error to answer with. */
export function poiInput(body: Record<string, unknown>): PoiInput | ApiError {
  const invalid = (field: string, reason: string) => ({ code: "validation_failed", field, reason });
  if (body.category === undefined) return invalid("category", "required");
  const { category } = body;
  // Whether the POI can have such a category the database decides (`savePoi`); it takes no NUL byte.
  if (typeof category !== "string" || controlCharacters.test(category)) return invalid("category", "invalid");
  const place = mappedPlaceInput(body.place);
  if ("code" in place) return place;
  // Url and notes are optional: left out, null and empty all mean "none".
  const texts: (string | null)[] = [];
  for (const field of ["url", "notes"] as const) {
    const value = body[field] ?? "";
    if (typeof value !== "string") return invalid(field, "invalid");
    const text = value.trim();
    if (text.length > (field === "url" ? MAX_URL_LENGTH : MAX_NOTES_LENGTH)) return invalid(field, "too_long");
    // Notes have line breaks; PostgreSQL refuses a NUL byte. A url has no control characters at all.
    if (field === "url" ? text !== "" && (controlCharacters.test(text) || !isWebUrl(text)) : text.includes("\u0000")) {
      return invalid(field, "invalid");
    }
    texts.push(text || null);
  }
  const [url, notes] = texts;
  const stayId = body.stayId ?? null;
  // Only the one way of writing a number, as in the address.
  if (stayId !== null && !(typeof stayId === "string" && idPattern.test(stayId))) return invalid("stayId", "invalid");
  if (body.source === undefined) return invalid("source", "required");
  const source = POI_SOURCES.find((code) => code === body.source);
  if (!source) return invalid("source", "invalid");
  return { place, category, url, notes, source, stayId };
}

/** The POIs in a request body and the stay to assign them to (null: none), or the error to answer with. */
export function assignInput(body: Record<string, unknown>): { poiIds: string[]; stayId: string | null } | ApiError {
  const invalid = (field: string, reason: string) => ({ code: "validation_failed", field, reason });
  const input = poiIdsInput(body);
  if ("code" in input) return input;
  const { poiIds } = input;
  if (poiIds.length === 0) return invalid("poiIds", "required");
  if (poiIds.length > MAX_POIS_AT_ONCE) return invalid("poiIds", "too_many");
  if (new Set(poiIds).size < poiIds.length) return invalid("poiIds", "invalid");
  const { stayId } = body;
  // Left out is not "no stay": that would take the POIs from their stays by accident.
  if (stayId === undefined) return invalid("stayId", "required");
  if (stayId !== null && !(typeof stayId === "string" && idPattern.test(stayId))) return invalid("stayId", "invalid");
  return { poiIds, stayId };
}

/** The POIs of a trip that `accessTrip` allowed, in the order they were added. */
export async function listPois(db: Db, tripId: string): Promise<Poi[]> {
  const found = await db.query<PoiRow>(`select ${poiColumns} from pois where trip_id = $1 order by id`, [tripId]);
  return found.rows.map(toPoi);
}

/**
 * Adds a POI to a trip that `accessTrip` allowed, or with `poiId` changes that POI of the trip.
 * Answers the POI; `not_found` when the trip is gone or has no such POI; or, with nothing changed,
 * `invalid_stay` when the stay it is assigned to is not a stay of this trip and `invalid_category` when
 * its category does not exist, or is disabled and not the one the POI has already.
 */
export async function savePoi(db: Db, tripId: string, input: PoiInput, poiId?: string): Promise<Poi | "not_found" | "invalid_stay" | "invalid_category"> {
  const { osm, address, mapsQuery } = input.place;
  const values = [input.stayId, input.place.name, input.place.lat, input.place.lon, input.category, input.url, input.notes, input.source, osm?.type ?? null, osm?.id ?? null, address, mapsQuery, tripId];
  try {
    return await inTransaction(db, async (transaction) => {
      let had: string | undefined;
      if (poiId !== undefined) {
        // Locked, so the category it has stays that one until it is saved.
        const before = await transaction.query<{ category: string }>("select category from pois where trip_id = $1 and id = $2 for no key update", [tripId, poiId]);
        had = before.rows.at(0)?.category;
        if (had === undefined) return "not_found";
      }
      if (input.category !== had) {
        // Locked too: an admin who disables or deletes it now waits for this POI, or this waits for the admin.
        const offered = await transaction.query("select from poi_categories where code = $1 and not disabled for share", [input.category]);
        if (offered.rowCount === 0) return "invalid_category";
      }
      const saved = await transaction.query<PoiRow>(
        poiId === undefined
          ? `insert into pois (stay_id, name, lat, lon, category, url, notes, source, osm_type, osm_id, address, maps_query, trip_id)
             values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13) returning ${poiColumns}`
          : `update pois set stay_id = $1, name = $2, lat = $3, lon = $4, category = $5, url = $6, notes = $7, source = $8, osm_type = $9, osm_id = $10, address = $11, maps_query = $12
             where trip_id = $13 and id = $14 returning ${poiColumns}`,
        poiId === undefined ? values : [...values, poiId],
      );
      return toPoi(saved.rows[0]!);
    });
  } catch (error) {
    // The database decides, so no stay removed or trip deleted at the same moment slips through:
    // the stay must be one of this trip, and the trip must be there.
    const constraint = (error as { constraint?: unknown } | null)?.constraint;
    if (constraint === "pois_stay_of_same_trip") return "invalid_stay";
    if (constraint === "pois_trip_id_fkey") return "not_found";
    throw error;
  }
}

/**
 * Assigns POIs of a trip that `accessTrip` allowed to a stay of that trip, or with null to none:
 * all of them, or none when it answers `not_found` (the trip is gone), `invalid_stay` or
 * `invalid_pois` (the stay, or one of the POIs, is not one of this trip). A POI that gets another
 * stay loses its day, one that has the stay already keeps it: the database's rule for every save.
 */
export function assignPois(
  db: Db,
  tripId: string,
  { poiIds, stayId }: { poiIds: string[]; stayId: string | null },
): Promise<"assigned" | "not_found" | "invalid_stay" | "invalid_pois"> {
  return inTransaction(db, async (transaction) => {
    if (!(await lockTrip(transaction, tripId))) return "not_found";
    // All stays, before the POIs: removing a stay locks it and then its POIs, without locking the trip, so the other order could deadlock.
    const stays = await transaction.query<{ id: string }>("select id from stays where trip_id = $1 for key share", [tripId]);
    if (stayId !== null && !stays.rows.some(({ id }) => id === stayId)) return "invalid_stay";
    // Locked, so none is removed between this check and the change.
    const pois = await transaction.query("select id from pois where trip_id = $1 and id = any($2::bigint[]) for update", [tripId, poiIds]);
    if (pois.rowCount !== poiIds.length) return "invalid_pois";
    await transaction.query("update pois set stay_id = $1 where id = any($2::bigint[])", [stayId, poiIds]);
    return "assigned";
  });
}

/** Removes a POI from a trip that `accessTrip` allowed. Answers whether the trip had that POI. */
export async function deletePoi(db: Db, tripId: string, poiId: string): Promise<boolean> {
  const deleted = await db.query("delete from pois where trip_id = $1 and id = $2", [tripId, poiId]);
  return deleted.rowCount === 1;
}

/**
 * A request for the POIs of the trip `tripId`: `path` is what follows `/pois` in its address.
 * Answers what to send, or nothing when `tripFor` or `readObject` already sent a refusal.
 * `tripFor` is asked first, so the trip access decides before anything else is looked at.
 */
export async function poiRoute(
  db: Db,
  tripId: string,
  method: string | undefined,
  path: string,
  tripFor: (action: TripAction) => Promise<Trip | null>,
  readObject: () => Promise<Record<string, unknown> | null>,
): Promise<Answer | undefined> {
  const poiId = idInPath(path);
  if (path === "" && method === "GET") {
    return (await tripFor("view")) ? { status: 200, body: await listPois(db, tripId) } : undefined;
  }
  if ((path === "" && method === "POST") || (poiId && method === "PUT")) {
    if (!(await tripFor("edit"))) return;
    const body = await readObject();
    if (!body) return;
    const input = poiInput(body);
    if ("code" in input) return { status: 400, body: input };
    const poi = await savePoi(db, tripId, input, poiId);
    if (poi === "not_found") return notFound;
    // A stay of another trip and a stay that does not exist are refused alike.
    if (poi === "invalid_stay") return { status: 400, body: { code: "validation_failed", field: "stayId", reason: "invalid" } };
    if (poi === "invalid_category") return { status: 400, body: { code: "validation_failed", field: "category", reason: "invalid" } };
    return { status: poiId ? 200 : 201, body: poi };
  }
  // One stay, or none, for several POIs at once.
  if (path === "/stay" && method === "PUT") {
    if (!(await tripFor("edit"))) return;
    const body = await readObject();
    if (!body) return;
    const input = assignInput(body);
    if ("code" in input) return { status: 400, body: input };
    const outcome = await assignPois(db, tripId, input);
    if (outcome === "not_found") return notFound;
    if (outcome === "assigned") return { status: 204 };
    return { status: 400, body: { code: "validation_failed", field: outcome === "invalid_stay" ? "stayId" : "poiIds", reason: "invalid" } };
  }
  // The day of a POI of a stay: one of the stay's days, or null for no day.
  const dayPoiId = new RegExp(`^/(${idRule})/day$`).exec(path)?.[1];
  if (dayPoiId && method === "PUT") {
    if (!(await tripFor("edit"))) return;
    const body = await readObject();
    if (!body) return;
    const input = dayInput(body);
    if ("code" in input) return { status: 400, body: input };
    const poi = await setPoiDay(db, tripId, dayPoiId, input.day);
    if (poi === "not_found") return notFound;
    return poi === "outside_stay" ? dayRefusal[poi] : { status: 200, body: poi };
  }
  if (poiId && method === "DELETE") {
    if (!(await tripFor("edit"))) return;
    return (await deletePoi(db, tripId, poiId)) ? { status: 204 } : notFound;
  }
  return notFound;
}
