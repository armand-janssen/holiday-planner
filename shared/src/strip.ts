import type { CrossingDates } from "./crossings.ts";
import type { TripDates } from "./dates.ts";
import { crossingStep, stayStep } from "./steps.ts";
import type { StayDates } from "./stays.ts";
import { nights } from "./timeline.ts";

// The timeline strip (FR-83): the trip's nights as one line from its start to its end date.

/**
 * The strip of a trip: its `nights`, the nights its stays and crossings have (`planned`), and each
 * stay and each crossing with nights on board in date order as a segment that starts and is as wide
 * as a part of the line (0 its start, 1 its end). The nights neither has are no segment: the line
 * stays empty there.
 */
export function tripStrip<S extends StayDates, C extends CrossingDates>(trip: TripDates, stays: S[], crossings: C[] = []) {
  const total = nights(trip.startDate, trip.endDate);
  const steps = [...stays.map((stay) => ({ stay, ...stayStep(stay) })), ...crossings.map((crossing) => ({ crossing, ...crossingStep(crossing) }))]
    .filter(({ start, end }) => start < end)
    .sort((one, other) => (one.start < other.start ? -1 : 1));
  return {
    nights: total,
    planned: steps.reduce((sum, { start, end }) => sum + nights(start, end), 0),
    segments: steps.map(({ start, end, ...step }) => ({ ...step, start: nights(trip.startDate, start) / total, width: nights(start, end) / total })),
  };
}

/** Where `today` is on the strip of `trip` (0 its start, 1 its end), or null when the trip does not run today. */
export function todayOnStrip(trip: TripDates, today: string): number | null {
  if (today < trip.startDate || today > trip.endDate) return null;
  // A trip of one day has no nights to divide.
  return trip.startDate === trip.endDate ? 0 : nights(trip.startDate, today) / nights(trip.startDate, trip.endDate);
}

/** The calendar date (`2026-07-04`) that the clock of the device says it is at `now`. */
export const deviceDate = (now: Date) =>
  `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
