import {
  TRAVEL_MODES,
  hasDates,
  tripAccess,
  tripHoldsCrossings,
  tripHoldsStays,
  tripRole,
  type CrossingDates,
  type NoStayDates,
  type Place,
  type StayDates,
  type Trip,
  type TripAction,
  type TripDates,
  type ListedTrip,
  type TripWithRole,
} from "@holiday-planner/shared";
import { inTransaction, type Db, type Transaction } from "./auth.ts";
import { nameProblem } from "./validation.ts";

/** What a user fills in for a trip. Home is set on its own (`setHome`). */
export type TripInput = Omit<Trip, "id" | "home">;

/** A real calendar date written as `2026-07-04`: the 30th of February is not one. */
export function isCalendarDate(value: string) {
  if (!/^[1-9]\d{3}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

/** The two dates in the fields `first` and `second` of a request body, or the field that is refused and why. */
export function datesInput(body: Record<string, unknown>, first: string, second: string): [string, string] | { field: string; reason: string } {
  const dates: string[] = [];
  for (const field of [first, second]) {
    const value = body[field];
    if (value === undefined || value === "") return { field, reason: "required" };
    if (typeof value !== "string" || !isCalendarDate(value)) return { field, reason: "invalid" };
    dates.push(value);
  }
  return [dates[0], dates[1]];
}

/** The trip in a request body, or the field that is refused and why. */
export function tripInput(body: Record<string, unknown>): TripInput | { field: string; reason: string } {
  const name = typeof body.name === "string" ? body.name.trim() : "";
  const reason = nameProblem(name);
  if (reason) return { field: "name", reason };
  const dates = datesInput(body, "startDate", "endDate");
  if ("reason" in dates) return dates;
  const [startDate, endDate] = dates;
  // Dates written this way sort as text.
  if (endDate < startDate) return { field: "endDate", reason: "before_start" };
  if (body.travelMode === undefined) return { field: "travelMode", reason: "required" };
  const travelMode = TRAVEL_MODES.find((code) => code === body.travelMode);
  if (!travelMode) return { field: "travelMode", reason: "invalid" };
  return { name, startDate, endDate, travelMode };
}

type Row = {
  id: string;
  owner_id: string;
  name: string;
  start_date: string;
  end_date: string;
  travel_mode: Trip["travelMode"];
  home_name: string | null;
  home_lat: number | null;
  home_lon: number | null;
};

// The dates as text: the driver would turn a date into a moment in the API's time zone, which can be another day.
const columns = "id, owner_id, name, start_date::text, end_date::text, travel_mode, home_name, home_lat, home_lon";

const toTrip = (row: Row): Trip => ({
  id: row.id,
  name: row.name,
  startDate: row.start_date,
  endDate: row.end_date,
  travelMode: row.travel_mode,
  // The database keeps the three together (trips_home_complete).
  home: row.home_name === null ? null : { name: row.home_name, lat: row.home_lat!, lon: row.home_lon! },
});

/** Who asks, as the session's user row says now: a removed admin flag counts at the next request. */
export type TripUser = { id: string; isAdmin: boolean };

const values = (input: TripInput) => [input.name, input.startDate, input.endDate, input.travelMode];

/**
 * Trip access: the one place that decides what a user may do with a trip. Every endpoint of a
 * trip, and of what is in it, gets the trip here before it does anything. Answers the trip when
 * `user` may do `action` with it; `not_found` when the trip does not
 * exist or the user has no role in it, which look the same on purpose.
 */
export async function accessTrip(
  db: Db,
  user: TripUser,
  tripId: string,
  action: TripAction,
): Promise<TripWithRole | "forbidden" | "not_found"> {
  const found = await db.query<Row & { permission: string | null }>(
    `select ${columns}, (select permission from trip_members where trip_id = trips.id and user_id = $2)
       from trips where id = $1`,
    [tripId, user.id],
  );
  const row = found.rows.at(0);
  if (!row) return "not_found";
  const role = tripRole(user, { ownerId: row.owner_id, permission: row.permission });
  const access = tripAccess(role, action);
  return access === "allowed" ? { ...toTrip(row), role } : access;
}

/**
 * The trips `user` owns or is a member of, the earliest first, each with the user's role,
 * whether it has a header photo (FR-82) and the dates of its stays that have them and of its crossings in date order (FR-83). With
 * `all` every trip, each also with its owner's name; for someone who is not an admin `all` counts for nothing.
 */
export async function listTrips(db: Db, user: TripUser, asksAll = false): Promise<ListedTrip[]> {
  const all = asksAll && user.isAdmin;
  const found = await db.query<Row & { permission: string | null; owner_name: string; header_photo: boolean; stays: StayDates[]; crossings: CrossingDates[] }>(
    `select ${columns}, m.permission, (select name from users where id = trips.owner_id) as owner_name,
            exists (select 1 from example_photos where trip_id = trips.id) as header_photo,
            -- In the same query, so the list asks nothing per trip; the dates as text, as in columns.
            coalesce((select json_agg(json_build_object('arrivalDate', arrival_date::text, 'departureDate', departure_date::text) order by arrival_date)
                        from stays where trip_id = trips.id and arrival_date is not null), '[]') as stays,
            coalesce((select json_agg(json_build_object('departureDate', departure_date::text, 'arrivalDate', arrival_date::text) order by departure_date, arrival_date)
                        from crossings where trip_id = trips.id), '[]') as crossings from trips
       left join trip_members m on m.trip_id = trips.id and m.user_id = $1
      where $2 or trips.owner_id = $1 or m.user_id = $1
      order by start_date, id`,
    [user.id, all],
  );
  // Through the same decision as one trip: a member row with a permission this code does not know shows nothing.
  return found.rows.flatMap((row) => {
    const role = tripRole(user, { ownerId: row.owner_id, permission: row.permission });
    if (tripAccess(role, "view") !== "allowed") return [];
    const trip = { ...toTrip(row), role, headerPhoto: row.header_photo, stays: row.stays, crossings: row.crossings };
    return [all ? { ...trip, ownerName: row.owner_name } : trip];
  });
}

/** Creates a trip that the user with the id `userId` owns. */
export async function createTrip(db: Db, userId: string, input: TripInput): Promise<Trip> {
  const created = await db.query<Row>(
    `insert into trips (owner_id, name, start_date, end_date, travel_mode) values ($1, $2, $3, $4, $5)
     returning ${columns}`,
    [userId, ...values(input)],
  );
  return toTrip(created.rows[0]);
}

/**
 * Locks a trip for the rest of the transaction and answers its dates and those of its stays and
 * crossings, null for a stay without dates; null when the trip is gone. Whatever else saves a stay or crossing of this trip, or
 * changes its dates, waits until this transaction is done, so the date rules are checked against
 * the dates that something is saved next to.
 */
export async function lockTripSteps(
  transaction: Transaction,
  tripId: string,
): Promise<{ trip: TripDates; stays: ((StayDates | NoStayDates) & { id: string })[]; crossings: (CrossingDates & { id: string })[] } | null> {
  const trips = await transaction.query<TripDates>(
    `select start_date::text as "startDate", end_date::text as "endDate" from trips where id = $1 for update`,
    [tripId],
  );
  const trip = trips.rows.at(0);
  if (!trip) return null;
  const dates = `id, arrival_date::text as "arrivalDate", departure_date::text as "departureDate"`;
  const stays = await transaction.query<(StayDates | NoStayDates) & { id: string }>(`select ${dates} from stays where trip_id = $1`, [tripId]);
  const crossings = await transaction.query<CrossingDates & { id: string }>(`select ${dates} from crossings where trip_id = $1`, [tripId]);
  return { trip, stays: stays.rows, crossings: crossings.rows };
}

/**
 * Changes a trip that `accessTrip` allowed. Answers null when the trip was deleted in the
 * meantime, and `stays_outside_trip` or `crossings_outside_trip` (changing nothing) when a stay or
 * a crossing would fall outside the new dates.
 */
export function updateTrip(db: Db, id: string, input: TripInput): Promise<Trip | "stays_outside_trip" | "crossings_outside_trip" | null> {
  return inTransaction(db, async (transaction) => {
    const steps = await lockTripSteps(transaction, id);
    if (!steps) return null;
    if (!tripHoldsStays(input, steps.stays.filter(hasDates))) return "stays_outside_trip";
    if (!tripHoldsCrossings(input, steps.crossings)) return "crossings_outside_trip";
    const updated = await transaction.query<Row>(
      `update trips set name = $2, start_date = $3, end_date = $4, travel_mode = $5 where id = $1
       returning ${columns}`,
      [id, ...values(input)],
    );
    return toTrip(updated.rows[0]);
  });
}

/** Sets the home of a trip that `accessTrip` allowed, or removes it with null. Answers null when the trip was deleted in the meantime. */
export async function setHome(db: Db, id: string, home: Place | null): Promise<Trip | null> {
  const updated = await db.query<Row>(
    `update trips set home_name = $2, home_lat = $3, home_lon = $4 where id = $1 returning ${columns}`,
    [id, home?.name ?? null, home?.lat ?? null, home?.lon ?? null],
  );
  const row = updated.rows.at(0);
  return row ? toTrip(row) : null;
}

/** Deletes a trip that `accessTrip` allowed, with everything in it. */
export async function deleteTrip(db: Db, id: string): Promise<void> {
  await db.query("delete from trips where id = $1", [id]);
}
