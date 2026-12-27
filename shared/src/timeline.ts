import { isCrossing, journey, type OrderedCrossing } from "./crossings.ts";
import { addDays, type TripDates } from "./dates.ts";
import { crossingStep, stayStep } from "./steps.ts";
import { stayDatesProblem, stayHasNight, type StayDates } from "./stays.ts";

// The timeline of a trip (FR-83). Dates are calendar dates (`2026-07-04`) and sort as text.

/** The nights from the date `from` to the date `to`. */
export const nights = (from: string, to: string) =>
  // In UTC, so no summer time makes a day shorter or longer.
  Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);

/**
 * An item of the timeline: home; the leg travelled there, by its place in the trip's legs (`legEnds`);
 * a stay with its nights; a crossing with its nights on board; a gap, the nights no stay or crossing
 * has, from its arrival to its departure date.
 */
export type TimelineItem<S extends StayDates, C extends OrderedCrossing> =
  | { kind: "home" }
  | { kind: "leg"; index: number }
  | { kind: "stay"; stay: S; nights: number }
  | { kind: "crossing"; crossing: C; nights: number }
  | ({ kind: "gap"; nights: number } & StayDates);

/**
 * The timeline of a trip from top to bottom: with a home (`hasHome`), home, each stay and crossing in
 * the order of the journey with the leg to it before it, the leg back and home again; without one,
 * only the legs between the steps. A gap comes before the leg after it. Without stays and crossings
 * there is no timeline.
 */
export function tripTimeline<S extends StayDates, C extends OrderedCrossing = never>(
  trip: TripDates,
  stays: S[],
  hasHome: boolean,
  crossings: C[] = [],
): TimelineItem<S, C>[] {
  const ordered = journey(stays, crossings);
  if (ordered.length === 0) return [];
  const items: TimelineItem<S, C>[] = hasHome ? [{ kind: "home" }] : [];
  // Where the last step ended: the gap before the next one starts there.
  let from = trip.startDate;
  const gapUntil = (date: string) => {
    if (date > from) items.push({ kind: "gap", arrivalDate: from, departureDate: date, nights: nights(from, date) });
  };
  ordered.forEach((step, index) => {
    const { start, end } = isCrossing(step) ? crossingStep(step) : stayStep(step);
    gapUntil(start);
    // The legs as `legEnds` gives them: without a home the first leg goes to the second step.
    if (hasHome || index > 0) items.push({ kind: "leg", index: hasHome ? index : index - 1 });
    items.push(isCrossing(step) ? { kind: "crossing", crossing: step, nights: nights(start, end) } : { kind: "stay", stay: step, nights: nights(start, end) });
    from = end;
  });
  gapUntil(trip.endDate);
  if (hasHome) items.push({ kind: "leg", index: ordered.length }, { kind: "home" });
  return items;
}

/**
 * The dates of a gap that the address of a new stay or crossing carries (`?arrival=...&departure=...`): taken only
 * when both are dates inside `trip` with a night between them, else null and the address is ignored.
 */
export function gapDates(arrival: unknown, departure: unknown, trip: TripDates): StayDates | null {
  // A date the calendar has is the same date 0 days later.
  const isDate = (value: unknown): value is string => typeof value === "string" && addDays(value, 0) === value;
  if (!isDate(arrival) || !isDate(departure)) return null;
  const dates = { arrivalDate: arrival, departureDate: departure };
  return stayHasNight(dates) && !stayDatesProblem(dates, trip, []) ? dates : null;
}
