import type { CrossingDates } from "./crossings.ts";
import type { TripDates } from "./dates.ts";
import type { MappedPlace } from "./place-details.ts";
import { conflicts, crossingStep, insideTrip, stayStep } from "./steps.ts";

/** The codes of the kinds of stay. */
export const STAY_TYPES = ["camping", "hotel", "bnb", "other"] as const;

export type StayType = (typeof STAY_TYPES)[number];

/** The nights of a stay: calendar dates (`2026-07-04`), without time or time zone. */
export type StayDates = { arrivalDate: string; departureDate: string };

/** The dates of a stay without dates: a place that is kept before it is known when, and no step of the journey. It has neither date. */
export type NoStayDates = { arrivalDate: null; departureDate: null };

/** The stays among `S` that have dates. */
export type WithDates<S extends StayDates | NoStayDates> = Extract<S, StayDates>;

/**
 * Whether a stay has dates. Only then it is a step of the journey: the date rules, the legs, the timeline, the strip and
 * the start dates of a form take stays with dates, so whoever has all stays of a trip filters them with this first.
 */
export const hasDates = <S extends StayDates | NoStayDates>(stay: S): stay is WithDates<S> => stay.arrivalDate !== null;

/** The codes of how it stands with an option: we asked, it has room, it is full, we booked it. */
export const AVAILABILITIES = ["asked", "available", "full", "booked"] as const;

export type Availability = (typeof AVAILABILITIES)[number];

/** The most options a stay may have, the chosen one included. */
export const MAX_OPTIONS = 10;

/** An option of a stay (FR-09): a place to sleep on its dates, with what was written down about it. What is not filled in is null. */
export type StayOption = {
  id: string;
  /** Whether it is the option the trip is planned with: exactly one of a stay is. */
  chosen: boolean;
  type: StayType;
  place: MappedPlace;
  /** What it costs for the whole stay, in whole euro cents. */
  priceCents: number | null;
  notes: string | null;
  url: string | null;
  availability: Availability | null;
};

/** A stay as the API gives it: where you sleep, and from when to when, both null when it has no dates. `type` and `place` are those of its chosen option. */
export type Stay = (StayDates | NoStayDates) & { id: string; type: StayType; place: MappedPlace; options: StayOption[] };

/** The option of a stay the trip is planned with. */
export const chosenOption = (stay: Pick<Stay, "options">) => stay.options.find(({ chosen }) => chosen)!;

/** Whether to warn that a stay needs another place: its chosen option is full. */
export const chosenIsFull = (stay: Pick<Stay, "options">) => chosenOption(stay).availability === "full";

/** Whether to warn that the plan and the booking differ: an option that is not chosen is booked, and the chosen one is not. */
export const otherIsBooked = (stay: Pick<Stay, "options">) =>
  chosenOption(stay).availability !== "booked" && stay.options.some(({ availability }) => availability === "booked");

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
  trip: TripDates,
  others: StayDates[],
  crossings: CrossingDates[] = [],
): "stay_outside_trip" | "stay_overlaps" | "stay_overlaps_crossing" | null {
  const step = stayStep(stay);
  if (!insideTrip(step, trip)) return "stay_outside_trip";
  if (conflicts(step, others.map(stayStep))) return "stay_overlaps";
  return conflicts(step, crossings.map(crossingStep)) ? "stay_overlaps_crossing" : null;
}

/** Whether a trip with these dates holds all of `stays`: none falls outside. */
export const tripHoldsStays = (trip: TripDates, stays: StayDates[]) =>
  stays.every((stay) => insideTrip(stayStep(stay), trip));
