import {
  AVAILABILITIES,
  MAX_PRICE_CENTS,
  STAY_TYPES,
  poisOutsideStay,
  stayDatesProblem,
  stayHasNight,
  type ApiError,
  type ListedStay,
  type Stay,
  type StayOption,
  type Trip,
  type TripAction,
} from "@holiday-planner/shared";
import { idInPath, idRule, notFound, type Answer } from "./answers.ts";
import { inTransaction, type Db } from "./auth.ts";
import { dayRefusal, orderDay, poiIdsInput } from "./days.ts";
import { datesInput, isCalendarDate, lockTripSteps } from "./trips.ts";
import { chosenStays, placeColumns, toPlace, type PlaceColumns } from "./osm-columns.ts";
import { mappedPlaceInput, notesInput, urlInput } from "./validation.ts";

/** What a user may fill in about an option of a stay, besides its type and place. */
type OptionFacts = Pick<StayOption, "priceCents" | "notes" | "url" | "availability">;

/** What a user fills in for a stay: its dates, and its chosen option. */
export type StayInput = Omit<Stay, "id" | "options"> & OptionFacts;

/** The facts of an option in a request body, or the error to answer with. Left out, null and empty all mean none. */
function optionFactsInput(body: Record<string, unknown>): OptionFacts | ApiError {
  const invalid = (field: string) => ({ code: "validation_failed", field, reason: "invalid" });
  const filledIn = (value: unknown) => (value === undefined || value === "" ? null : value);
  const priceCents = filledIn(body.priceCents);
  if (priceCents !== null && !(typeof priceCents === "number" && Number.isInteger(priceCents) && priceCents >= 0 && priceCents <= MAX_PRICE_CENTS)) return invalid("priceCents");
  const notes = notesInput(body);
  if (notes && typeof notes === "object") return notes;
  const url = urlInput(body);
  if (url && typeof url === "object") return url;
  const sent = filledIn(body.availability);
  const availability = AVAILABILITIES.find((code) => code === sent) ?? null;
  if (sent !== null && !availability) return invalid("availability");
  return { priceCents, notes, url, availability };
}

/** The stay in a request body, or the error to answer with. */
export function stayInput(body: Record<string, unknown>): StayInput | ApiError {
  const invalid = (field: string, reason: string) => ({ code: "validation_failed", field, reason });
  if (body.type === undefined) return invalid("type", "required");
  const type = STAY_TYPES.find((code) => code === body.type);
  if (!type) return invalid("type", "invalid");
  const place = mappedPlaceInput(body.place);
  if ("code" in place) return place;
  const dates = datesInput(body, "arrivalDate", "departureDate");
  if ("reason" in dates) return { code: "validation_failed", ...dates };
  const [arrivalDate, departureDate] = dates;
  if (!stayHasNight({ arrivalDate, departureDate })) return invalid("departureDate", "not_after_arrival");
  const facts = optionFactsInput(body);
  if ("code" in facts) return facts;
  return { type, place, arrivalDate, departureDate, ...facts };
}

type Row = PlaceColumns & {
  id: string;
  arrival_date: string;
  departure_date: string;
  option_id: string;
  type: StayOption["type"];
  price_cents: number | null;
  notes: string | null;
  url: string | null;
  availability: StayOption["availability"];
};

// The dates as text, as for trips: a calendar date must not become a moment in the API's time zone.
const columns = `stays.id, arrival_date::text, departure_date::text, stay_options.id as option_id, type, price_cents, notes, url, availability, ${placeColumns}`;

const toStay = (row: Row): Stay => ({
  id: row.id,
  type: row.type,
  place: toPlace(row),
  arrivalDate: row.arrival_date,
  departureDate: row.departure_date,
  // One for now: the API adds no other options yet.
  options: [
    { id: row.option_id, chosen: true, type: row.type, place: toPlace(row), priceCents: row.price_cents, notes: row.notes, url: row.url, availability: row.availability },
  ],
});

/**
 * The stays of a trip that `accessTrip` allowed, in order of arrival: there is no other order. Each
 * says which picture is stored for it, from the database alone: nothing is fetched for it.
 */
export async function listStays(db: Db, tripId: string): Promise<ListedStay[]> {
  const found = await db.query<Row & { picture: ListedStay["picture"] }>(
    `select ${columns},
       case
         when exists (select from place_details d where d.osm_type = stay_options.osm_type and d.osm_id = stay_options.osm_id and d.picture is not null) then 'place'
         when exists (select from example_photos e where e.option_id = stay_options.id) then 'example'
       end as picture
     from ${chosenStays} where trip_id = $1 order by arrival_date`,
    [tripId],
  );
  return found.rows.map((row) => ({ ...toStay(row), picture: row.picture }));
}

/**
 * Adds a stay to a trip that `accessTrip` allowed, or with `stayId` changes that stay of the
 * trip; all but its dates goes to its chosen option. Answers the stay; the date rule that refuses
 * it, with nothing changed; or `not_found` when the trip is gone or has no such stay.
 */
export function saveStay(
  db: Db,
  tripId: string,
  input: StayInput,
  stayId?: string,
): Promise<Stay | "stay_outside_trip" | "stay_overlaps" | "stay_overlaps_crossing" | "not_found"> {
  return inTransaction(db, async (transaction) => {
    const steps = await lockTripSteps(transaction, tripId);
    if (!steps) return "not_found";
    // A stay the trip does not have is not found, whatever its new dates would be.
    if (stayId !== undefined && !steps.stays.some((stay) => stay.id === stayId)) return "not_found";
    // The other stays: a stay that is changed does not overlap itself.
    const problem = stayDatesProblem(input, steps.trip, steps.stays.filter((stay) => stay.id !== stayId), steps.crossings);
    if (problem) return problem;
    const values = [input.type, input.place.name, input.place.lat, input.place.lon, input.arrivalDate, input.departureDate, input.place.osm?.type ?? null, input.place.osm?.id ?? null, input.place.address, input.place.mapsQuery, input.priceCents, input.notes, input.url, input.availability];
    // The stay before its option, as removing a stay locks them.
    const saved = await transaction.query<{ stay_id: string }>(
      stayId === undefined
        ? `with stay as (insert into stays (arrival_date, departure_date, trip_id) values ($5, $6, $15) returning id, chosen_option_id)
           insert into stay_options (id, stay_id, type, name, lat, lon, osm_type, osm_id, address, maps_query, price_cents, notes, url, availability)
           select chosen_option_id, id, $1, $2, $3, $4, $7, $8, $9, $10, $11, $12, $13, $14 from stay returning stay_id`
        : `with stay as (update stays set arrival_date = $5, departure_date = $6 where trip_id = $15 and id = $16 returning chosen_option_id)
           update stay_options set type = $1, name = $2, lat = $3, lon = $4, osm_type = $7, osm_id = $8, address = $9, maps_query = $10,
             price_cents = $11, notes = $12, url = $13, availability = $14
           from stay where id = chosen_option_id returning stay_id`,
      stayId === undefined ? [...values, tripId] : [...values, tripId, stayId],
    );
    const id = saved.rows.at(0)?.stay_id;
    if (!id) return "not_found";
    // POIs planned on a day the stay no longer has go to no day.
    const planned = await transaction.query<{ id: string; day: string }>("select id, day::text from pois where stay_id = $1 and day is not null", [id]);
    const outside = poisOutsideStay(planned.rows, input).map(({ id }) => id);
    if (outside.length > 0) await transaction.query("update pois set day = null, day_order = null where id = any($1::bigint[])", [outside]);
    const stay = await transaction.query<Row>(`select ${columns} from ${chosenStays} where stays.id = $1`, [id]);
    return toStay(stay.rows[0]!);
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
