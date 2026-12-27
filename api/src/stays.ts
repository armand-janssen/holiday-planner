import {
  STAY_TYPES,
  poisOutsideStay,
  stayDatesProblem,
  stayHasNight,
  type ApiError,
  type ListedStay,
  type Stay,
  type StayDates,
  type Trip,
  type TripAction,
} from "@holiday-planner/shared";
import { idInPath, idRule, notFound, type Answer } from "./answers.ts";
import { inTransaction, type Db } from "./auth.ts";
import { dayRefusal, orderDay, poiIdsInput } from "./days.ts";
import { isCalendarDate } from "./trips.ts";
import { placeColumns, toPlace, type PlaceColumns } from "./osm-columns.ts";
import { mappedPlaceInput } from "./validation.ts";

/** What a user fills in for a stay. */
export type StayInput = Omit<Stay, "id">;

/** The stay in a request body, or the error to answer with. */
export function stayInput(body: Record<string, unknown>): StayInput | ApiError {
  const invalid = (field: string, reason: string) => ({ code: "validation_failed", field, reason });
  if (body.type === undefined) return invalid("type", "required");
  const type = STAY_TYPES.find((code) => code === body.type);
  if (!type) return invalid("type", "invalid");
  const place = mappedPlaceInput(body.place);
  if ("code" in place) return place;
  const dates: string[] = [];
  for (const field of ["arrivalDate", "departureDate"]) {
    const value = body[field];
    if (value === undefined || value === "") return invalid(field, "required");
    if (typeof value !== "string" || !isCalendarDate(value)) return invalid(field, "invalid");
    dates.push(value);
  }
  const [arrivalDate, departureDate] = dates;
  if (!stayHasNight({ arrivalDate, departureDate })) return invalid("departureDate", "not_after_arrival");
  return { type, place, arrivalDate, departureDate };
}

type Row = PlaceColumns & { id: string; type: Stay["type"]; arrival_date: string; departure_date: string };

// The dates as text, as for trips: a calendar date must not become a moment in the API's time zone.
const columns = `id, type, arrival_date::text, departure_date::text, ${placeColumns}`;

const toStay = (row: Row): Stay => ({
  id: row.id,
  type: row.type,
  place: toPlace(row),
  arrivalDate: row.arrival_date,
  departureDate: row.departure_date,
});

/**
 * The stays of a trip that `accessTrip` allowed, in order of arrival: there is no other order. Each
 * says which picture is stored for it, from the database alone: nothing is fetched for it.
 */
export async function listStays(db: Db, tripId: string): Promise<ListedStay[]> {
  const found = await db.query<Row & { picture: ListedStay["picture"] }>(
    `select ${columns},
       case
         when exists (select from place_details d where d.osm_type = stays.osm_type and d.osm_id = stays.osm_id and d.picture is not null) then 'place'
         when exists (select from example_photos e where e.stay_id = stays.id) then 'example'
       end as picture
     from stays where trip_id = $1 order by arrival_date`,
    [tripId],
  );
  return found.rows.map((row) => ({ ...toStay(row), picture: row.picture }));
}

/**
 * Adds a stay to a trip that `accessTrip` allowed, or with `stayId` changes that stay of the
 * trip. Answers the stay; the date rule that refuses it, with nothing changed; or `not_found`
 * when the trip is gone or has no such stay.
 */
export function saveStay(
  db: Db,
  tripId: string,
  input: StayInput,
  stayId?: string,
): Promise<Stay | "stay_outside_trip" | "stay_overlaps" | "not_found"> {
  return inTransaction(db, async (transaction) => {
    // The lock: whatever else saves a stay of this trip or changes its dates waits until this is
    // done, so the dates read here are the ones the stay is saved next to.
    const trips = await transaction.query<{ startDate: string; endDate: string }>(
      `select start_date::text as "startDate", end_date::text as "endDate" from trips where id = $1 for update`,
      [tripId],
    );
    const trip = trips.rows.at(0);
    if (!trip) return "not_found";
    const stays = await transaction.query<StayDates & { id: string }>(
      `select id, arrival_date::text as "arrivalDate", departure_date::text as "departureDate" from stays where trip_id = $1`,
      [tripId],
    );
    // A stay the trip does not have is not found, whatever its new dates would be.
    if (stayId !== undefined && !stays.rows.some((stay) => stay.id === stayId)) return "not_found";
    // The other stays: a stay that is changed does not overlap itself.
    const problem = stayDatesProblem(input, trip, stays.rows.filter((stay) => stay.id !== stayId));
    if (problem) return problem;
    const values = [input.type, input.place.name, input.place.lat, input.place.lon, input.arrivalDate, input.departureDate, input.place.osm?.type ?? null, input.place.osm?.id ?? null, input.place.address, input.place.mapsQuery];
    const saved = await transaction.query<Row>(
      stayId === undefined
        ? `insert into stays (type, name, lat, lon, arrival_date, departure_date, osm_type, osm_id, address, maps_query, trip_id)
           values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) returning ${columns}`
        : `update stays set type = $1, name = $2, lat = $3, lon = $4, arrival_date = $5, departure_date = $6, osm_type = $7, osm_id = $8, address = $9, maps_query = $10
           where trip_id = $11 and id = $12 returning ${columns}`,
      stayId === undefined ? [...values, tripId] : [...values, tripId, stayId],
    );
    const row = saved.rows.at(0);
    if (!row) return "not_found";
    // POIs planned on a day the stay no longer has go to no day.
    const planned = await transaction.query<{ id: string; day: string }>("select id, day::text from pois where stay_id = $1 and day is not null", [row.id]);
    const outside = poisOutsideStay(planned.rows, input).map(({ id }) => id);
    if (outside.length > 0) await transaction.query("update pois set day = null, day_order = null where id = any($1::bigint[])", [outside]);
    return toStay(row);
  }).catch((error: unknown) => {
    // The lock above keeps this from happening; should a stay ever be saved without it, the
    // database's own overlap rule still answers as the date rule it is.
    if ((error as { constraint?: unknown } | null)?.constraint === "stays_no_overlap") return "stay_overlaps";
    throw error;
  });
}

/** Removes a stay from a trip that `accessTrip` allowed. Answers whether the trip had that stay. */
export async function deleteStay(db: Db, tripId: string, stayId: string): Promise<boolean> {
  const deleted = await db.query("delete from stays where trip_id = $1 and id = $2", [tripId, stayId]);
  return deleted.rowCount === 1;
}

/**
 * A request for the stays of the trip `tripId`: `path` is what follows `/stays` in its address.
 * Answers what to send, or nothing when `tripFor` or `readObject` already sent a refusal.
 * `tripFor` is asked first, so the trip access decides before anything else is looked at.
 */
export async function stayRoute(
  db: Db,
  tripId: string,
  method: string | undefined,
  path: string,
  tripFor: (action: TripAction) => Promise<Trip | null>,
  readObject: () => Promise<Record<string, unknown> | null>,
): Promise<Answer | undefined> {
  const stayId = idInPath(path);
  if (path === "" && method === "GET") {
    return (await tripFor("view")) ? { status: 200, body: await listStays(db, tripId) } : undefined;
  }
  if ((path === "" && method === "POST") || (stayId && method === "PUT")) {
    if (!(await tripFor("edit"))) return;
    const body = await readObject();
    if (!body) return;
    const input = stayInput(body);
    if ("code" in input) return { status: 400, body: input };
    const stay = await saveStay(db, tripId, input, stayId);
    if (stay === "not_found") return notFound;
    if (typeof stay === "string") return { status: 409, body: { code: stay } };
    return { status: stayId ? 200 : 201, body: stay };
  }
  // The order of the POIs of one day of a stay: the full list of their ids.
  const [, dayStayId, day] = new RegExp(`^/(${idRule})/days/(\\d{4}-\\d{2}-\\d{2})$`).exec(path) ?? [];
  if (dayStayId && isCalendarDate(day) && method === "PUT") {
    if (!(await tripFor("edit"))) return;
    const body = await readObject();
    if (!body) return;
    const input = poiIdsInput(body);
    if ("code" in input) return { status: 400, body: input };
    const pois = await orderDay(db, tripId, dayStayId, day, input.poiIds);
    if (pois === "not_found") return notFound;
    return typeof pois === "string" ? dayRefusal[pois] : { status: 200, body: pois };
  }
  if (stayId && method === "DELETE") {
    if (!(await tripFor("edit"))) return;
    return (await deleteStay(db, tripId, stayId)) ? { status: 204 } : notFound;
  }
  return notFound;
}
