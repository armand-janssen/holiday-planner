import type { TripDates } from "./dates.ts";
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

/** A crossing as the order of the journey needs it. */
export type OrderedCrossing = CrossingDates & { from: unknown; departureTime: string | null };

/** Whether a step of the journey is a crossing: the harbour it departs from tells it from a stay. */
export const isCrossing = <C extends { from: unknown }>(step: object | C): step is C => "from" in step;

/**
 * Stays, and crossings given in the order they were added, as one journey: by start date, then end
 * date, so a crossing within one day comes after the stay that ends that day and before the one that
 * starts; crossings within the same days by departure time, those without one last, then as added.
 */
export function journey<S extends StayDates, C extends OrderedCrossing>(stays: S[], crossings: C[]): (S | C)[] {
  const key = (step: S | C) => {
    const { start, end } = isCrossing(step) ? crossingStep(step) : stayStep(step);
    // "~" sorts after every time.
    return `${start} ${end} ${(isCrossing(step) && step.departureTime) || "~"}`;
  };
  return [...stays, ...crossings].sort((one, other) => (key(one) < key(other) ? -1 : key(one) > key(other) ? 1 : 0));
}

/** Crossings alone, given in the order they were added, in the order of the journey. */
export const inJourneyOrder = <C extends OrderedCrossing>(crossings: C[]) => journey<never, C>([], crossings);
