import type { CrossingDates } from "./crossings.ts";
import type { MappedPlace } from "./place-details.ts";
import { conflicts, crossingStep, insideTrip, stayStep } from "./steps.ts";

/** The codes of the kinds of stay. */
export const STAY_TYPES = ["camping", "hotel", "bnb", "other"] as const;

export type StayType = (typeof STAY_TYPES)[number];

/** The nights of a stay: calendar dates (`2026-07-04`), without time or time zone. */
export type StayDates = { arrivalDate: string; departureDate: string };

/** A stay as the API gives it: where you sleep, and from when to when. */
export type Stay = StayDates & { id: string; type: StayType; place: MappedPlace };

/**
 * A stay as GET /trips/:id/stays lists it: with the picture stored for it, if any. "place" is its
 * place's own picture (FR-18), "example" an example photo (FR-19), shown when there is no own one.
 */
export type ListedStay = Stay & { picture: "place" | "example" | null };

// The date rules. Dates written as `2026-07-04` sort as text, so they are compared as text.

/** Whether a stay is at least one night: it departs after the day it arrives. */
export const stayHasNight = (stay: StayDates) => stay.departureDate > stay.arrivalDate;

/**
 * Why a stay of at least one night cannot have these dates in `trip`, next to the trip's other
 * stays and its crossings: it falls outside the trip dates, it shares a night with another stay, or
 * it is in a night on board or around a crossing. Arriving on the day another stay departs or a boat
 * arrives is allowed. Null when the dates are fine.
 */
export function stayDatesProblem(
  stay: StayDates,
  trip: { startDate: string; endDate: string },
  others: StayDates[],
  crossings: CrossingDates[] = [],
): "stay_outside_trip" | "stay_overlaps" | "stay_overlaps_crossing" | null {
  const step = stayStep(stay);
  if (!insideTrip(step, trip)) return "stay_outside_trip";
  if (conflicts(step, others.map(stayStep))) return "stay_overlaps";
  return conflicts(step, crossings.map(crossingStep)) ? "stay_overlaps_crossing" : null;
}

/** Whether a trip with these dates holds all of `stays`: none falls outside. */
export const tripHoldsStays = (trip: { startDate: string; endDate: string }, stays: StayDates[]) =>
  stays.every((stay) => insideTrip(stayStep(stay), trip));
