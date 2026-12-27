import type { StayDates } from "./stays.ts";

// The day rules of day planning. Days are calendar dates (`2026-07-04`) and sort as text.

/** The days of a stay: from the arrival day up to and including the departure day. */
export function stayDays(stay: StayDates): string[] {
  const days: string[] = [];
  // In UTC, so no time zone or summer time shifts a day.
  for (const day = new Date(stay.arrivalDate); day.toISOString().slice(0, 10) <= stay.departureDate; day.setUTCDate(day.getUTCDate() + 1)) {
    days.push(day.toISOString().slice(0, 10));
  }
  return days;
}

/** The POIs planned on `day`, in their order on it (lowest `dayOrder` first). */
export const poisOfDay = <T extends { day: string | null; dayOrder: number | null }>(pois: T[], day: string) =>
  pois.filter((poi) => poi.day === day).sort((a, b) => a.dayOrder! - b.dayOrder!);

/** The POIs of a stay by day and in each day's order, then those without a day as they were given. */
export const poisByDay = <T extends { day: string | null; dayOrder: number | null }>(pois: T[]) => {
  const days = [...new Set(pois.flatMap(({ day }) => day ?? []))].sort();
  return [...days.flatMap((day) => poisOfDay(pois, day)), ...pois.filter(({ day }) => day === null)];
};

/** Whether `day` is one of the days of the stay. */
export const stayHasDay = (stay: StayDates, day: string) => day >= stay.arrivalDate && day <= stay.departureDate;

/** The POIs planned on a day that a stay with these dates does not have: they go to "no day". */
export const poisOutsideStay = <T extends { day: string | null }>(pois: T[], stay: StayDates) =>
  pois.filter((poi) => poi.day !== null && !stayHasDay(stay, poi.day));

/** Whether `sent` is a new order of a day: exactly the ids of `dayPoiIds`, each once. Positions follow the list. */
export const isDayOrder = (dayPoiIds: string[], sent: string[]) =>
  sent.length === dayPoiIds.length && new Set(sent).size === sent.length && sent.every((id) => dayPoiIds.includes(id));
