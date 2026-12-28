import {
  AVAILABILITIES,
  MAX_OPTIONS,
  MAX_PRICE_CENTS,
  STAY_TYPES,
  hasDates,
  poisOutsideStay,
  stayDatesProblem,
  stayHasNight,
  type ApiError,
  type ListedStay,
  type NoStayDates,
  type Stay,
  type StayDates,
  type StayOption,
  type Trip,
  type TripAction,
} from "@holiday-planner/shared";
import { idInPath, idPattern, idRule, notFound, type Answer } from "./answers.ts";
import { inTransaction, type Db, type Transaction } from "./auth.ts";
import { dayRefusal, lockTrip, orderDay, poiIdsInput } from "./days.ts";
import { datesInput, isCalendarDate, lockTripSteps } from "./trips.ts";
import { placeColumns, toPlace, type PlaceColumns } from "./osm-columns.ts";
import { mappedPlaceInput, notesInput, urlInput } from "./validation.ts";

/** What a user fills in for an option of a stay. */
export type OptionInput = Omit<StayOption, "id" | "chosen">;

/** What a user may fill in about an option of a stay, besides its type and place. */
type OptionFacts = Omit<OptionInput, "type" | "place">;

/** What a user fills in for a stay: its dates, or none, and its chosen option. */
export type StayInput = (StayDates | NoStayDates) & OptionInput;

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

/** The type and place of an option in a request body, or the error to answer with. */
function typeAndPlaceInput(body: Record<string, unknown>): Pick<OptionInput, "type" | "place"> | ApiError {
  const invalid = (reason: string) => ({ code: "validation_failed", field: "type", reason });
  if (body.type === undefined) return invalid("required");
  const type = STAY_TYPES.find((code) => code === body.type);
  if (!type) return invalid("invalid");
  const place = mappedPlaceInput(body.place);
  return "code" in place ? place : { type, place };
}

/** The option of a stay in a request body, or the error to answer with: refused as a stay is, without its dates. */
export function optionInput(body: Record<string, unknown>): OptionInput | ApiError {
  const typeAndPlace = typeAndPlaceInput(body);
  if ("code" in typeAndPlace) return typeAndPlace;
  const facts = optionFactsInput(body);
  return "code" in facts ? facts : { ...typeAndPlace, ...facts };
}

/**
 * The option of a stay that a request body is about: undefined, its chosen one, when the body names none.
 * What is no id becomes "0", which no option has, so it is not found like any other id that is not one of the stay's.
 */
export const optionIdInput = ({ optionId }: Record<string, unknown>) =>
  optionId === undefined ? undefined : typeof optionId === "string" && idPattern.test(optionId) ? optionId : "0";

/** The dates of a stay in a request body, or the error to answer with: null for both is a stay without dates, a date that is left out is not. */
function stayDatesInput(body: Record<string, unknown>): StayDates | NoStayDates | ApiError {
  if (body.arrivalDate === null && body.departureDate === null) return { arrivalDate: null, departureDate: null };
  // One of the two null: that one is missing.
  const dates = datesInput({ arrivalDate: body.arrivalDate ?? "", departureDate: body.departureDate ?? "" }, "arrivalDate", "departureDate");
  if ("reason" in dates) return { code: "validation_failed", ...dates };
  const [arrivalDate, departureDate] = dates;
  if (!stayHasNight({ arrivalDate, departureDate })) return { code: "validation_failed", field: "departureDate", reason: "not_after_arrival" };
  return { arrivalDate, departureDate };
}

/** The stay in a request body, or the error to answer with. */
export function stayInput(body: Record<string, unknown>): StayInput | ApiError {
  const typeAndPlace = typeAndPlaceInput(body);
  if ("code" in typeAndPlace) return typeAndPlace;
  const dates = stayDatesInput(body);
  if ("code" in dates) return dates;
  const facts = optionFactsInput(body);
  if ("code" in facts) return facts;
  return { ...typeAndPlace, ...dates, ...facts };
}

type OptionRow = PlaceColumns & {
  option_id: string;
  chosen: boolean;
  type: StayOption["type"];
  price_cents: number | null;
  notes: string | null;
  url: string | null;
  availability: StayOption["availability"];
};
type Row = OptionRow & { id: string; dates: StayDates | NoStayDates };

const optionColumns = `stay_options.id as option_id, stay_options.id = chosen_option_id as chosen, type, price_cents, notes, url, availability, ${placeColumns}`;
// The dates as text, as for trips: a calendar date must not become a moment in the API's time zone.
const columns = `stays.id, json_build_object('arrivalDate', arrival_date::text, 'departureDate', departure_date::text) as dates, ${optionColumns}`;
/** Every option of every stay: to select from, ordered by the option's id, which is the order they were added in. */
const allOptions = "stays join stay_options on stay_options.stay_id = stays.id";

const toOption = (row: OptionRow): StayOption => ({
  id: row.option_id,
  chosen: row.chosen,
  type: row.type,
  place: toPlace(row),
  priceCents: row.price_cents,
  notes: row.notes,
  url: row.url,
  availability: row.availability,
});

/** A stay from its `rows`, one for each of its options. */
function toStay(rows: Row[]): Stay {
  const chosen = rows.find((row) => row.chosen)!;
  return { id: chosen.id, type: chosen.type, place: toPlace(chosen), ...chosen.dates, options: rows.map(toOption) };
}

// What a user fills in for an option: its columns, and their values as the parameters $1 to $12.
const inputColumns = "type, name, lat, lon, osm_type, osm_id, address, maps_query, price_cents, notes, url, availability";
const inputParameters = "$1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12";
const inputValues = ({ type, place, priceCents, notes, url, availability }: OptionInput) =>
  [type, place.name, place.lat, place.lon, place.osm?.type ?? null, place.osm?.id ?? null, place.address, place.mapsQuery, priceCents, notes, url, availability];

/**
 * The stays of a trip that `accessTrip` allowed, in order of arrival, then those without dates in the order they were added. Each
 * says which picture is stored for it, from the database alone: nothing is fetched for it.
 */
export async function listStays(db: Db, tripId: string): Promise<ListedStay[]> {
  const found = await db.query<Row & { picture: ListedStay["picture"] }>(
    `select ${columns},
       case
         when exists (select from place_details d where d.osm_type = stay_options.osm_type and d.osm_id = stay_options.osm_id and d.picture is not null) then 'place'
         when exists (select from example_photos e where e.option_id = stay_options.id) then 'example'
       end as picture
     from ${allOptions} where trip_id = $1 order by arrival_date nulls last, stays.id, stay_options.id`,
    [tripId],
  );
  return [...new Set(found.rows.map(({ id }) => id))].map((stayId) => {
    const rows = found.rows.filter(({ id }) => id === stayId);
    return { ...toStay(rows), picture: rows.find(({ chosen }) => chosen)!.picture };
  });
}

/** A stay with its options, by its id. */
async function readStay(transaction: Transaction, stayId: string): Promise<Stay> {
  return toStay((await transaction.query<Row>(`select ${columns} from ${allOptions} where stays.id = $1 order by stay_options.id`, [stayId])).rows);
}

/** An option of a stay, by its id. */
async function readOption(transaction: Transaction, optionId: string): Promise<StayOption> {
  return toOption((await transaction.query<OptionRow>(`select ${optionColumns} from ${allOptions} where stay_options.id = $1`, [optionId])).rows[0]!);
}

/**
 * Adds a stay to a trip that `accessTrip` allowed, or with `stayId` changes that stay of the
 * trip; all but its dates goes to its option `optionId`, or to its chosen one. Answers the stay; the date
 * rule that refuses it, with nothing changed; or `not_found` when the trip is gone or has no such stay, or the stay no such option.
 */
export function saveStay(
  db: Db,
  tripId: string,
  input: StayInput,
  stayId?: string,
  optionId?: string,
): Promise<Stay | "stay_outside_trip" | "stay_overlaps" | "stay_overlaps_crossing" | "not_found"> {
  return inTransaction(db, async (transaction) => {
    const steps = await lockTripSteps(transaction, tripId);
    if (!steps) return "not_found";
    // A stay the trip does not have is not found, whatever its new dates would be.
    if (stayId !== undefined && !steps.stays.some((stay) => stay.id === stayId)) return "not_found";
    // Nor is an option the stay does not have. The trip is held, so the option is there until the end, unless its stay goes.
    if (optionId !== undefined && (await transaction.query("select from stay_options where stay_id = $1 and id = $2", [stayId, optionId])).rowCount === 0) return "not_found";
    // Without dates there is no date rule. The other stays: a stay that is changed does not overlap itself.
    const problem = hasDates(input) && stayDatesProblem(input, steps.trip, steps.stays.filter(hasDates).filter((stay) => stay.id !== stayId), steps.crossings);
    if (problem) return problem;
    // The stay before its option, as removing a stay locks them.
    const saved = await transaction.query<{ stay_id: string }>(
      stayId === undefined
        ? `with stay as (insert into stays (arrival_date, departure_date, trip_id) values ($13, $14, $15) returning id, chosen_option_id)
           insert into stay_options (id, stay_id, ${inputColumns}) select chosen_option_id, id, ${inputParameters} from stay returning stay_id`
        : `with stay as (update stays set arrival_date = $13, departure_date = $14 where trip_id = $15 and id = $16 returning id, chosen_option_id)
           update stay_options set (${inputColumns}) = (${inputParameters}) from stay
             where stay_id = stay.id and stay_options.id = coalesce($17, chosen_option_id) returning stay_id`,
      [...inputValues(input), input.arrivalDate, input.departureDate, tripId, ...(stayId === undefined ? [] : [stayId, optionId ?? null])],
    );
    const id = saved.rows.at(0)?.stay_id;
    if (!id) return "not_found";
    // POIs planned on a day the stay no longer has go to no day: all of them when it has no dates.
    const planned = await transaction.query<{ id: string; day: string }>("select id, day::text from pois where stay_id = $1 and day is not null", [id]);
    const outside = (hasDates(input) ? poisOutsideStay(planned.rows, input) : planned.rows).map(({ id }) => id);
    if (outside.length > 0) await transaction.query("update pois set day = null, day_order = null where id = any($1::bigint[])", [outside]);
    return readStay(transaction, id);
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
 * Locks the trip and then its stay for the rest of the transaction: the order in which saving a stay takes
 * them, and removing one, which locks the stay without the trip. Answers the id of the stay's chosen
 * option, or null when the trip is gone or has no such stay.
 */
async function lockStay(transaction: Transaction, tripId: string, stayId: string): Promise<string | null> {
  if (!(await lockTrip(transaction, tripId))) return null;
  const stay = await transaction.query<{ id: string }>("select chosen_option_id::text as id from stays where trip_id = $1 and id = $2 for key share", [tripId, stayId]);
  return stay.rows.at(0)?.id ?? null;
}

/**
 * Adds an option, not chosen, to a stay of a trip that `accessTrip` allowed, or with `optionId` changes that option
 * of the stay, chosen or not. Answers the option; or, with nothing changed, `not_found` when the trip has
 * no such stay or the stay no such option, and `too_many_options` when the stay has the most it may have.
 */
export function saveOption(db: Db, tripId: string, stayId: string, input: OptionInput, optionId?: string): Promise<StayOption | "not_found" | "too_many_options"> {
  return inTransaction(db, async (transaction) => {
    if (!(await lockStay(transaction, tripId, stayId))) return "not_found";
    if (optionId === undefined) {
      const held = await transaction.query("select from stay_options where stay_id = $1", [stayId]);
      if (held.rowCount! >= MAX_OPTIONS) return "too_many_options";
    }
    const saved = await transaction.query<{ id: string }>(
      optionId === undefined
        ? `insert into stay_options (${inputColumns}, stay_id) values (${inputParameters}, $13) returning id`
        : `update stay_options set (${inputColumns}) = (${inputParameters}) where stay_id = $13 and id = $14 returning id`,
      [...inputValues(input), stayId, ...(optionId === undefined ? [] : [optionId])],
    );
    const id = saved.rows.at(0)?.id;
    return id ? readOption(transaction, id) : "not_found";
  });
}

/**
 * Changes only the website of an option, chosen or not, of a stay of a trip that `accessTrip` allowed: what someone
 * else changed in the meantime stays. Answers the option, or `not_found` when the trip has no such stay or the stay no such option.
 */
export function saveOptionUrl(db: Db, tripId: string, stayId: string, optionId: string, url: string | null): Promise<StayOption | "not_found"> {
  return inTransaction(db, async (transaction) => {
    if (!(await lockStay(transaction, tripId, stayId))) return "not_found";
    const saved = await transaction.query("update stay_options set url = $3 where stay_id = $1 and id = $2", [stayId, optionId, url]);
    return saved.rowCount === 1 ? readOption(transaction, optionId) : "not_found";
  });
}

/**
 * Makes an option of a stay of a trip that `accessTrip` allowed the chosen one; its POIs, their days and its dates are
 * not touched. Answers the stay, or `not_found`, with nothing changed, when the trip has no such stay or the stay no such option.
 */
export function chooseOption(db: Db, tripId: string, stayId: string, optionId: string): Promise<Stay | "not_found"> {
  return inTransaction(db, async (transaction) => {
    if (!(await lockTrip(transaction, tripId))) return "not_found";
    const chosen = await transaction.query(
      "update stays set chosen_option_id = $3 where trip_id = $1 and id = $2 and exists (select from stay_options where stay_id = $2 and stay_options.id = $3)",
      [tripId, stayId, optionId],
    );
    return chosen.rowCount === 1 ? readStay(transaction, stayId) : "not_found";
  });
}

/** Removes an option of a stay of a trip that `accessTrip` allowed; not the chosen one, which goes with its stay only. */
export function deleteOption(db: Db, tripId: string, stayId: string, optionId: string): Promise<"removed" | "not_found" | "option_chosen"> {
  return inTransaction(db, async (transaction) => {
    const chosen = await lockStay(transaction, tripId, stayId);
    if (!chosen) return "not_found";
    if (chosen === optionId) return "option_chosen";
    const deleted = await transaction.query("delete from stay_options where stay_id = $1 and id = $2", [stayId, optionId]);
    return deleted.rowCount === 1 ? "removed" : "not_found";
  });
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
    const stay = await saveStay(db, tripId, input, stayId, stayId && optionIdInput(body));
    if (stay === "not_found") return notFound;
    if (typeof stay === "string") return { status: 409, body: { code: stay } };
    return { status: stayId ? 200 : 201, body: stay };
  }
  const [, choiceStayId, choiceId] = new RegExp(`^/(${idRule})/options/(${idRule})/choose$`).exec(path) ?? [];
  if (choiceStayId && choiceId && method === "POST") {
    if (!(await tripFor("edit"))) return;
    const stay = await chooseOption(db, tripId, choiceStayId, choiceId);
    return stay === "not_found" ? notFound : { status: 200, body: stay };
  }
  const [, urlStayId, urlOptionId] = new RegExp(`^/(${idRule})/options/(${idRule})/url$`).exec(path) ?? [];
  if (urlStayId && urlOptionId && method === "PUT") {
    if (!(await tripFor("edit"))) return;
    const body = await readObject();
    if (!body) return;
    const website = urlInput(body);
    if (website && typeof website === "object") return { status: 400, body: website };
    const option = await saveOptionUrl(db, tripId, urlStayId, urlOptionId, website);
    return option === "not_found" ? notFound : { status: 200, body: option };
  }
  // The options of a stay: they are read with the stays.
  const [, optionStayId, optionId] = new RegExp(`^/(${idRule})/options(?:/(${idRule}))?$`).exec(path) ?? [];
  if (optionStayId && method === (optionId ? "PUT" : "POST")) {
    if (!(await tripFor("edit"))) return;
    const body = await readObject();
    if (!body) return;
    const input = optionInput(body);
    if ("code" in input) return { status: 400, body: input };
    const option = await saveOption(db, tripId, optionStayId, input, optionId);
    if (option === "not_found") return notFound;
    if (typeof option === "string") return { status: 409, body: { code: option } };
    return { status: optionId ? 200 : 201, body: option };
  }
  if (optionStayId && optionId && method === "DELETE") {
    if (!(await tripFor("edit"))) return;
    const outcome = await deleteOption(db, tripId, optionStayId, optionId);
    if (outcome === "not_found") return notFound;
    return outcome === "removed" ? { status: 204 } : { status: 409, body: { code: outcome } };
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
