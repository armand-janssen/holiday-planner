import {
  crossingDatesProblem,
  hasDates,
  inJourneyOrder,
  type ApiError,
  type Crossing,
  type MappedPlace,
  type Trip,
  type TripAction,
} from "@holiday-planner/shared";
import { idInPath, notFound, type Answer } from "./answers.ts";
import { inTransaction, type Db } from "./auth.ts";
import { toPlace, type PlaceColumns } from "./osm-columns.ts";
import { datesInput, lockTripSteps } from "./trips.ts";
import { mappedPlaceInput } from "./validation.ts";

/** What a user fills in for a crossing. */
export type CrossingInput = Omit<Crossing, "id">;

/** The harbour in the field `side` of a request body, or the error to answer with: it names its field with the side. */
function harbourInput(body: Record<string, unknown>, side: "from" | "to"): MappedPlace | ApiError {
  const place = mappedPlaceInput(body[side]);
  return "code" in place ? { ...place, field: place.field ? `${side}.${place.field}` : side } : place;
}

/** An optional time of a day in a request body, `HH:MM`: null when left out, null or empty; or the error to answer with. */
function timeInput(body: Record<string, unknown>, field: "departureTime" | "arrivalTime"): string | null | ApiError {
  const value = body[field] ?? "";
  if (value === "") return null;
  return typeof value === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(value) ? value : { code: "validation_failed", field, reason: "invalid" };
}

/** The crossing in a request body, or the error to answer with. */
export function crossingInput(body: Record<string, unknown>): CrossingInput | ApiError {
  const from = harbourInput(body, "from");
  if ("code" in from) return from;
  const to = harbourInput(body, "to");
  if ("code" in to) return to;
  const dates = datesInput(body, "departureDate", "arrivalDate");
  if ("reason" in dates) return { code: "validation_failed", ...dates };
  const [departureDate, arrivalDate] = dates;
  if (arrivalDate < departureDate) return { code: "validation_failed", field: "arrivalDate", reason: "before_departure" };
  const departureTime = timeInput(body, "departureTime");
  if (departureTime && typeof departureTime === "object") return departureTime;
  const arrivalTime = timeInput(body, "arrivalTime");
  if (arrivalTime && typeof arrivalTime === "object") return arrivalTime;
  return { from, to, departureDate, arrivalDate, departureTime, arrivalTime };
}

type Row = Omit<Crossing, "from" | "to"> & Record<"from" | "to", PlaceColumns>;

/** A harbour's columns as one value with the names of a stay's place. */
const harbour = (side: "from" | "to") =>
  `json_build_object('name', ${side}_name, 'lat', ${side}_lat, 'lon', ${side}_lon, 'osm_type', ${side}_osm_type, 'osm_id', ${side}_osm_id,
     'address', ${side}_address, 'maps_query', ${side}_maps_query) as "${side}"`;

// The dates as text, as for stays, and the times as they were typed.
const columns = `id, ${harbour("from")}, ${harbour("to")}, departure_date::text as "departureDate", arrival_date::text as "arrivalDate",
  to_char(departure_time, 'HH24:MI') as "departureTime", to_char(arrival_time, 'HH24:MI') as "arrivalTime"`;

const toCrossing = (row: Row): Crossing => ({ ...row, from: toPlace(row.from), to: toPlace(row.to) });

/** The crossings of a trip that `accessTrip` allowed, in the order of the journey. */
export async function listCrossings(db: Db, tripId: string): Promise<Crossing[]> {
  // By id: in the order they were added, which decides between crossings at the same moment.
  const found = await db.query<Row>(`select ${columns} from crossings where trip_id = $1 order by id`, [tripId]);
  return inJourneyOrder(found.rows.map(toCrossing));
}

/**
 * Adds a crossing to a trip that `accessTrip` allowed, or with `crossingId` changes that crossing of
 * the trip. Answers the crossing; the date rule that refuses it, with nothing changed; or
 * `not_found` when the trip is gone or has no such crossing.
 */
export function saveCrossing(
  db: Db,
  tripId: string,
  input: CrossingInput,
  crossingId?: string,
): Promise<Crossing | "crossing_outside_trip" | "crossing_overlaps" | "not_found"> {
  return inTransaction(db, async (transaction) => {
    const steps = await lockTripSteps(transaction, tripId);
    if (!steps) return "not_found";
    // A crossing the trip does not have is not found, whatever its new dates would be.
    if (crossingId !== undefined && !steps.crossings.some((crossing) => crossing.id === crossingId)) return "not_found";
    // The other crossings: a crossing that is changed does not conflict with itself.
    const problem = crossingDatesProblem(input, steps.trip, steps.stays.filter(hasDates), steps.crossings.filter((crossing) => crossing.id !== crossingId));
    if (problem) return problem;
    const place = ({ name, lat, lon, osm, address, mapsQuery }: MappedPlace) => [name, lat, lon, osm?.type ?? null, osm?.id ?? null, address, mapsQuery];
    const values = [...place(input.from), ...place(input.to), input.departureDate, input.arrivalDate, input.departureTime, input.arrivalTime, tripId];
    const saved = await transaction.query<Row>(
      crossingId === undefined
        ? `insert into crossings (from_name, from_lat, from_lon, from_osm_type, from_osm_id, from_address, from_maps_query,
             to_name, to_lat, to_lon, to_osm_type, to_osm_id, to_address, to_maps_query, departure_date, arrival_date, departure_time, arrival_time, trip_id)
           values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19) returning ${columns}`
        : `update crossings set from_name = $1, from_lat = $2, from_lon = $3, from_osm_type = $4, from_osm_id = $5, from_address = $6, from_maps_query = $7,
             to_name = $8, to_lat = $9, to_lon = $10, to_osm_type = $11, to_osm_id = $12, to_address = $13, to_maps_query = $14,
             departure_date = $15, arrival_date = $16, departure_time = $17, arrival_time = $18
           where trip_id = $19 and id = $20 returning ${columns}`,
      crossingId === undefined ? values : [...values, crossingId],
    );
    // Removing a crossing does not wait for the lock: it can be gone since the check above.
    const row = saved.rows.at(0);
    return row ? toCrossing(row) : "not_found";
  });
}

/** Removes a crossing from a trip that `accessTrip` allowed. Answers whether the trip had that crossing. */
export async function deleteCrossing(db: Db, tripId: string, crossingId: string): Promise<boolean> {
  const deleted = await db.query("delete from crossings where trip_id = $1 and id = $2", [tripId, crossingId]);
  return deleted.rowCount === 1;
}

/** A request for the crossings of the trip `tripId`: `path` is what follows `/crossings` in its address. As `stayRoute`. */
export async function crossingRoute(
  db: Db,
  tripId: string,
  method: string | undefined,
  path: string,
  tripFor: (action: TripAction) => Promise<Trip | null>,
  readObject: () => Promise<Record<string, unknown> | null>,
): Promise<Answer | undefined> {
  if (path === "" && method === "GET") {
    return (await tripFor("view")) ? { status: 200, body: await listCrossings(db, tripId) } : undefined;
  }
  const crossingId = idInPath(path);
  if ((path === "" && method === "POST") || (crossingId && method === "PUT")) {
    if (!(await tripFor("edit"))) return;
    const body = await readObject();
    if (!body) return;
    const input = crossingInput(body);
    if ("code" in input) return { status: 400, body: input };
    const crossing = await saveCrossing(db, tripId, input, crossingId);
    if (crossing === "not_found") return notFound;
    if (typeof crossing === "string") return { status: 409, body: { code: crossing } };
    return { status: crossingId ? 200 : 201, body: crossing };
  }
  if (crossingId && method === "DELETE") {
    if (!(await tripFor("edit"))) return;
    return (await deleteCrossing(db, tripId, crossingId)) ? { status: 204 } : notFound;
  }
  return notFound;
}
