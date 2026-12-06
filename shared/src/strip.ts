import type { StayDates } from "./stays.ts";
import { nights } from "./timeline.ts";

// The timeline strip (FR-83): the trip's nights as one line from its start to its end date.

/**
 * The strip of a trip: its `nights`, the nights its stays have (`planned`), and each stay in date
 * order as a segment that starts and is as wide as a part of the line (0 its start, 1 its end).
 * The nights no stay has are no segment: the line stays empty there.
 */
export function tripStrip<S extends StayDates>(trip: { startDate: string; endDate: string }, stays: S[]) {
  const total = nights(trip.startDate, trip.endDate);
  const segments = [...stays]
    .sort((one, other) => (one.arrivalDate < other.arrivalDate ? -1 : 1))
    .map((stay) => ({ stay, start: nights(trip.startDate, stay.arrivalDate) / total, width: nights(stay.arrivalDate, stay.departureDate) / total }));
  return { nights: total, planned: stays.reduce((sum, stay) => sum + nights(stay.arrivalDate, stay.departureDate), 0), segments };
}

/** Where `today` is on the strip of `trip` (0 its start, 1 its end), or null when the trip does not run today. */
export function todayOnStrip(trip: { startDate: string; endDate: string }, today: string): number | null {
  if (today < trip.startDate || today > trip.endDate) return null;
  // A trip of one day has no nights to divide.
  return trip.startDate === trip.endDate ? 0 : nights(trip.startDate, today) / nights(trip.startDate, trip.endDate);
}

/** The calendar date (`2026-07-04`) that the clock of the device says it is at `now`. */
export const deviceDate = (now: Date) =>
  `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
