import { hasDates, isDayOrder, stayHasDay, type ApiError, type NoStayDates, type Poi, type StayDates } from "@holiday-planner/shared";
import { idPattern } from "./answers.ts";
import { inTransaction, type Db, type Transaction } from "./auth.ts";
import { poiColumns, toPoi, type PoiRow } from "./poi-rows.ts";
import { isCalendarDate } from "./trips.ts";

// Day planning (FR-50, FR-51): a POI of a stay on one of the stay's days, in an order per day.
// Each change locks the trip, as a stay save does, so the stay's dates cannot change under it.

const outsideStay = { code: "validation_failed", field: "day", reason: "outside_stay" };

/** Locks the trip `tripId` until the transaction ends. Answers whether the trip is there. */
export const lockTrip = async (transaction: Transaction, tripId: string) =>
  ((await transaction.query("select id from trips where id = $1 for update", [tripId])).rowCount ?? 0) > 0;

/** The day in a request body: a calendar date or null (no day), or the error to answer with. */
export function dayInput(body: Record<string, unknown>) {
  const { day } = body;
  if (day === undefined) return { code: "validation_failed", field: "day", reason: "required" };
  if (day !== null && !(typeof day === "string" && isCalendarDate(day))) return { code: "validation_failed", field: "day", reason: "invalid" };
  return { day };
}

/** The ordered POI ids in a request body, or the error to answer with. */
export function poiIdsInput(body: Record<string, unknown>): { poiIds: string[] } | ApiError {
  const { poiIds } = body;
  if (poiIds === undefined) return { code: "validation_failed", field: "poiIds", reason: "required" };
  if (!Array.isArray(poiIds) || !poiIds.every((id) => typeof id === "string" && idPattern.test(id))) {
    return { code: "validation_failed", field: "poiIds", reason: "invalid" };
  }
  return { poiIds };
}

/**
 * Puts the POI `poiId` of a trip that `accessTrip` allowed on `day` of its stay, at the end of
 * that day, or with null on no day. A POI already on that day keeps its place. Answers the POI;
 * `not_found` when the trip has no such POI; `outside_stay` when the day is not one of its stay's.
 */
export function setPoiDay(db: Db, tripId: string, poiId: string, day: string | null): Promise<Poi | "not_found" | "outside_stay"> {
  return inTransaction(db, async (transaction) => {
    if (!(await lockTrip(transaction, tripId))) return "not_found";
    const found = await transaction.query<PoiRow & { arrival: string | null; departure: string | null }>(
      `select ${poiColumns},
         (select arrival_date::text from stays where stays.id = pois.stay_id) as arrival,
         (select departure_date::text from stays where stays.id = pois.stay_id) as departure
       from pois where trip_id = $1 and id = $2 for update`,
      // The POI too: a save of the POI that gives it another stay waits, or is read here.
      [tripId, poiId],
    );
    const poi = found.rows.at(0);
    if (!poi) return "not_found";
    if (day !== null && !(poi.arrival && poi.departure && stayHasDay({ arrivalDate: poi.arrival, departureDate: poi.departure }, day))) return "outside_stay";
    if (day === poi.day) return toPoi(poi);
    const saved = await transaction.query<PoiRow>(
      `update pois set day = $2::date,
         day_order = case when $2::date is null then null
           else (select coalesce(max(day_order), 0) + 1 from pois where stay_id = $3 and day = $2::date) end
       where id = $1 returning ${poiColumns}`,
      [poiId, day, poi.stay_id],
    );
    return toPoi(saved.rows[0]);
  });
}

/**
 * Gives the POIs of `day` of the stay `stayId`, of a trip that `accessTrip` allowed, the places
 * of `poiIds` in that list: it must hold exactly that day's POIs. Answers the day's POIs in
 * their new order; `not_found` when the trip has no such stay; `outside_stay` when the day is not
 * one of the stay's; `invalid_order` for any other list.
 */
export function orderDay(
  db: Db,
  tripId: string,
  stayId: string,
  day: string,
  poiIds: string[],
): Promise<Poi[] | "not_found" | "outside_stay" | "invalid_order"> {
  return inTransaction(db, async (transaction) => {
    if (!(await lockTrip(transaction, tripId))) return "not_found";
    const stays = await transaction.query<StayDates | NoStayDates>(
      `select arrival_date::text as "arrivalDate", departure_date::text as "departureDate" from stays where trip_id = $1 and id = $2`,
      [tripId, stayId],
    );
    const stay = stays.rows.at(0);
    if (!stay) return "not_found";
    if (!hasDates(stay) || !stayHasDay(stay, day)) return "outside_stay";
    // Locked, so a save that moves one of them elsewhere waits until the new order is in.
    const planned = await transaction.query<{ id: string }>("select id from pois where stay_id = $1 and day = $2 for update", [stayId, day]);
    if (!isDayOrder(planned.rows.map(({ id }) => id), poiIds)) return "invalid_order";
    // Each POI's place is its place in the list, counted from 1.
    await transaction.query(
      "update pois set day_order = list.place from unnest($1::bigint[]) with ordinality as list (id, place) where pois.id = list.id",
      [poiIds],
    );
    const ordered = await transaction.query<PoiRow>(`select ${poiColumns} from pois where stay_id = $1 and day = $2 order by day_order`, [stayId, day]);
    return ordered.rows.map(toPoi);
  });
}

/** What `setPoiDay` and `orderDay` answer, as the API sends it. */
export const dayRefusal = { outside_stay: { status: 400, body: outsideStay }, invalid_order: { status: 400, body: { code: "validation_failed", field: "poiIds", reason: "invalid" } } };
