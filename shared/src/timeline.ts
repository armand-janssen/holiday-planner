import { addDays } from "./dates.ts";
import { stayDatesProblem, stayHasNight, type StayDates } from "./stays.ts";

// The timeline of a trip (FR-83). Dates are calendar dates (`2026-07-04`) and sort as text.

/** The nights from the date `from` to the date `to`. */
export const nights = (from: string, to: string) =>
  // In UTC, so no summer time makes a day shorter or longer.
  Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);

/**
 * An item of the timeline: home; the leg travelled there, by its place in the trip's legs (`legEnds`);
 * a stay with its nights; a gap, the nights no stay has, from its arrival to its departure date.
 */
export type TimelineItem<S extends StayDates> =
  | { kind: "home" }
  | { kind: "leg"; index: number }
  | { kind: "stay"; stay: S; nights: number }
  | ({ kind: "gap"; nights: number } & StayDates);

/**
 * The timeline of a trip from top to bottom: with a home (`hasHome`), home, each stay in date order
 * with the leg to it before it, the leg back and home again; without one, only the legs between the
 * stays. A gap comes before the leg after it. Without stays there is no timeline.
 */
export function tripTimeline<S extends StayDates>(trip: { startDate: string; endDate: string }, stays: S[], hasHome: boolean): TimelineItem<S>[] {
  if (stays.length === 0) return [];
  const ordered = [...stays].sort((one, other) => (one.arrivalDate < other.arrivalDate ? -1 : 1));
  const steps: TimelineItem<S>[] = hasHome ? [{ kind: "home" }] : [];
  // Where the last step ended: the gap before the next stay starts there.
  let from = trip.startDate;
  const gapUntil = (date: string) => {
    if (date > from) steps.push({ kind: "gap", arrivalDate: from, departureDate: date, nights: nights(from, date) });
  };
  ordered.forEach((stay, index) => {
    gapUntil(stay.arrivalDate);
    // The legs as `legEnds` gives them: without a home the first leg goes to the second stay.
    if (hasHome || index > 0) steps.push({ kind: "leg", index: hasHome ? index : index - 1 });
    steps.push({ kind: "stay", stay, nights: nights(stay.arrivalDate, stay.departureDate) });
    from = stay.departureDate;
  });
  gapUntil(trip.endDate);
  if (hasHome) steps.push({ kind: "leg", index: ordered.length }, { kind: "home" });
  return steps;
}

/**
 * The dates of a gap that a new stay's address carries (`?arrival=...&departure=...`): taken only
 * when both are dates inside `trip` with a night between them, else null and the address is ignored.
 */
export function gapDates(arrival: unknown, departure: unknown, trip: { startDate: string; endDate: string }): StayDates | null {
  // A date the calendar has is the same date 0 days later.
  const isDate = (value: unknown): value is string => typeof value === "string" && addDays(value, 0) === value;
  if (!isDate(arrival) || !isDate(departure)) return null;
  const dates = { arrivalDate: arrival, departureDate: departure };
  return stayHasNight(dates) && !stayDatesProblem(dates, trip, []) ? dates : null;
}
