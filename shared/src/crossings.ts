import type { MappedPlace } from "./place-details.ts";
import { conflicts, crossingStep, insideTrip, stayStep } from "./steps.ts";
import type { StayDates } from "./stays.ts";

/** The days of a crossing: calendar dates (`2026-07-04`), the arrival on the departure day or later. */
export type CrossingDates = { departureDate: string; arrivalDate: string };

/**
 * A crossing as the API gives it: a boat (or a car train) from the harbour `from` to the harbour `to`.
 * The times are local at each harbour (`20:30`), null when not known; nothing is calculated from them.
 */
export type Crossing = CrossingDates & {
  id: string;
  from: MappedPlace;
  to: MappedPlace;
  departureTime: string | null;
  arrivalTime: string | null;
};

type TripDates = { startDate: string; endDate: string };

/**
 * Why a crossing cannot have these dates in `trip`, next to its stays and its other crossings: it
 * falls outside the trip dates, or in the nights of another step (`conflicts`). Null when they are fine.
 */
export function crossingDatesProblem(
  crossing: CrossingDates,
  trip: TripDates,
  stays: StayDates[],
  others: CrossingDates[],
): "crossing_outside_trip" | "crossing_overlaps" | null {
  const step = crossingStep(crossing);
  if (!insideTrip(step, trip)) return "crossing_outside_trip";
  return conflicts(step, [...stays.map(stayStep), ...others.map(crossingStep)]) ? "crossing_overlaps" : null;
}

/** Whether a trip with these dates holds all of `crossings`: none falls outside. */
export const tripHoldsCrossings = (trip: TripDates, crossings: CrossingDates[]) => crossings.every((crossing) => insideTrip(crossingStep(crossing), trip));

/**
 * Crossings, given in the order they were added, in the order of the journey: by departure date, then
 * arrival date; within the same days by departure time, those without one last, then as added.
 */
export function inJourneyOrder<C extends CrossingDates & { departureTime: string | null }>(crossings: C[]): C[] {
  // "~" sorts after every time.
  const key = (crossing: C) => `${crossing.departureDate} ${crossing.arrivalDate} ${crossing.departureTime ?? "~"}`;
  return [...crossings].sort((one, other) => (key(one) < key(other) ? -1 : key(one) > key(other) ? 1 : 0));
}
