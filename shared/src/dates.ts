import type { CrossingDates } from "./crossings.ts";
import type { StayDates } from "./stays.ts";

// The rules of the date fields. Dates are calendar dates (`2026-07-04`) and sort as text.

/** The first and the last day of a trip. */
export type TripDates = { startDate: string; endDate: string };

const isDate = (date: string) => /^\d{4}-\d{2}-\d{2}$/.test(date);

/**
 * The date `days` days after `date` (before it when negative). Empty when `date` is not a date or
 * the result has no four-digit year: a browser's date field takes years up to 275760.
 */
export function addDays(date: string, days: number): string {
  // In UTC, so no time zone or summer time shifts a day.
  const day = new Date(`${date}T00:00:00Z`);
  if (!isDate(date) || Number.isNaN(day.getTime())) return "";
  day.setUTCDate(day.getUTCDate() + days);
  const result = day.toISOString().slice(0, 10);
  return isDate(result) ? result : "";
}

/**
 * The end date once the start date is `start`: an empty end, or one earlier than `gap` days after
 * the start, becomes the start plus `gap` days; a later end stays. Without a start nothing moves.
 */
export function followEnd(start: string, end: string, gap: number): string {
  if (!start) return end;
  const earliest = addDays(start, gap);
  return end && end >= earliest ? end : earliest;
}

/**
 * A stay's departure once its arrival is `arrival`: the day after, unless it already lies later.
 * A departure is not moved beyond the end of `trip`: arriving on its last day leaves it as it is.
 */
export function followDeparture(arrival: string, departure: string, trip?: TripDates): string {
  const followed = followEnd(arrival, departure, 1);
  return trip?.endDate && followed > trip.endDate ? departure : followed;
}

/**
 * The dates a stay's fields offer, within the trip: a stay needs a night, so the arrival up to
 * the day before the trip ends, and the departure from the day after the arrival (without one,
 * the day after the trip starts). Where that leaves a field no day, or no first day, it offers
 * the trip's days from its start: a trip of one day offers that day. A trip without dates gives
 * no limits.
 */
export function stayDateLimits(trip: TripDates | undefined, arrival: string) {
  const start = trip?.startDate || undefined;
  const end = trip?.endDate || undefined;
  const after = arrival || start;
  const dayBeforeEnd = end && addDays(end, -1);
  const departureMin = after && addDays(after, 1);
  return {
    arrivalDate: { min: start, max: start && dayBeforeEnd && dayBeforeEnd < start ? start : dayBeforeEnd || end },
    departureDate: { min: !departureMin || (end && departureMin > end) ? start : departureMin, max: end },
  };
}

/**
 * The arrival a new stay starts with: when the trip's last stay departs, else when the trip
 * starts, and from there along each crossing that departs on that day to the day it arrives.
 * None when that leaves no night before the trip ends.
 */
export function newStayArrival(trip: TripDates | undefined, stays: StayDates[], crossings: CrossingDates[]) {
  const free = stays.reduce((last, stay) => (stay.departureDate > last ? stay.departureDate : last), "") || (trip?.startDate ?? "");
  // By departure, so one pass finds every boat that follows another.
  const arrival = [...crossings]
    .sort((one, other) => one.departureDate.localeCompare(other.departureDate))
    .reduce((day, crossing) => (crossing.departureDate === day ? crossing.arrivalDate : day), free);
  return trip?.endDate && arrival >= trip.endDate ? "" : arrival;
}

/**
 * The departure a new crossing starts with: the day the journey's last stay or crossing ends, else
 * when the trip starts.
 */
export const newCrossingDeparture = (trip: TripDates | undefined, stays: StayDates[], crossings: CrossingDates[]) =>
  [...stays.map((stay) => stay.departureDate), ...crossings.map((crossing) => crossing.arrivalDate)].sort().at(-1) ?? trip?.startDate ?? "";

/**
 * A crossing's arrival once its departure is `departure`: an empty or earlier one becomes the day
 * after, or the same day when that lies beyond the end of `trip`; the same day or a later one stays.
 */
export function followArrival(departure: string, arrival: string, trip?: TripDates): string {
  if (!departure || arrival >= departure) return arrival;
  const next = addDays(departure, 1);
  return !next || (trip?.endDate && next > trip.endDate) ? departure : next;
}

/** The dates a crossing's fields offer: the trip's days, the arrival from the departure on. A trip without dates gives no limits. */
export function crossingDateLimits(trip: TripDates | undefined, departure: string) {
  const min = trip?.startDate || undefined;
  const max = trip?.endDate || undefined;
  const inTrip = departure && (!min || departure >= min) && (!max || departure <= max);
  return { departureDate: { min, max }, arrivalDate: { min: inTrip ? departure : min, max } };
}
