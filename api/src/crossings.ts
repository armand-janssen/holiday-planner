import {
  crossingDatesProblem,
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
 * Adds a crossing to a trip that `accessTrip` allowed. Answers the crossing; the date rule that
 * refuses it, with nothing changed; or `not_found` when the trip is gone.
 */
export function addCrossing(db: Db, tripId: string, input: CrossingInput): Promise<Crossing | "crossing_outside_trip" | "crossing_overlaps" | "not_found"> {
  return inTransaction(db, async (transaction) => {
    const steps = await lockTripSteps(transaction, tripId);
    if (!steps) return "not_found";
    const problem = crossingDatesProblem(input, steps.trip, steps.stays, steps.crossings);
    if (problem) return problem;
    const place = ({ name, lat, lon, osm, address, mapsQuery }: MappedPlace) => [name, lat, lon, osm?.type ?? null, osm?.id ?? null, address, mapsQuery];
    const added = await transaction.query<Row>(
      `insert into crossings (trip_id, from_name, from_lat, from_lon, from_osm_type, from_osm_id, from_address, from_maps_query,
         to_name, to_lat, to_lon, to_osm_type, to_osm_id, to_address, to_maps_query, departure_date, arrival_date, departure_time, arrival_time)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19) returning ${columns}`,
      [tripId, ...place(input.from), ...place(input.to), input.departureDate, input.arrivalDate, input.departureTime, input.arrivalTime],
    );
    return toCrossing(added.rows[0]);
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
  if (path === "" && method === "POST") {
    if (!(await tripFor("edit"))) return;
    const body = await readObject();
    if (!body) return;
    const input = crossingInput(body);
    if ("code" in input) return { status: 400, body: input };
    const crossing = await addCrossing(db, tripId, input);
    if (crossing === "not_found") return notFound;
    if (typeof crossing === "string") return { status: 409, body: { code: crossing } };
    return { status: 201, body: crossing };
  }
  const crossingId = idInPath(path);
  if (crossingId && method === "DELETE") {
    if (!(await tripFor("edit"))) return;
    return (await deleteCrossing(db, tripId, crossingId)) ? { status: 204 } : notFound;
  }
  return notFound;
}
