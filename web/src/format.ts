import { hasDates, type NoStayDates, type StayDates } from "@holiday-planner/shared";
import type { Locale } from "./messages.ts";

/** The one place where dates and numbers are turned into text for the active language. */

/** A calendar date, e.g. "4 jul 2026". Read in UTC, so server and browser show the same day. */
export function formatDate(date: Date, locale: Locale): string {
  return new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeZone: "UTC" }).format(date);
}

/** The dates of a trip or a stay, given as calendar days, e.g. "5 jul 2026 – 8 jul 2026". */
export function formatDateRange(from: string, to: string, locale: Locale): string {
  return `${formatDate(new Date(from), locale)} – ${formatDate(new Date(to), locale)}`;
}

/** The dates of a stay as `formatDateRange`, or for one without dates the text `withoutDates`. */
export const formatStayDates = (stay: StayDates | NoStayDates, locale: Locale, withoutDates: string) =>
  hasDates(stay) ? formatDateRange(stay.arrivalDate, stay.departureDate, locale) : withoutDates;

/** A number; with `decimals`, rounded to exactly that many (a distance in km has one). */
export function formatNumber(value: number, locale: Locale, decimals?: number): string {
  return new Intl.NumberFormat(locale, { minimumFractionDigits: decimals, maximumFractionDigits: decimals }).format(value);
}

const unit = (value: number, unit: string, locale: Locale, decimals = 0) =>
  new Intl.NumberFormat(locale, { style: "unit", unit, minimumFractionDigits: decimals, maximumFractionDigits: decimals }).format(value);

/** A distance over the road, given in metres: km with one decimal, e.g. "171,0 km". */
export function formatDistance(meters: number, locale: Locale): string {
  return unit(meters / 1000, "kilometer", locale, 1);
}

/** A travel time, given in seconds: hours and minutes, e.g. "1 uur 54 min"; under an hour only minutes. */
export function formatDuration(seconds: number, locale: Locale): string {
  const minutes = Math.round(seconds / 60);
  const rest = unit(minutes % 60, "minute", locale);
  return minutes < 60 ? rest : `${unit(Math.floor(minutes / 60), "hour", locale)} ${rest}`;
}

/** How much more or less a value is, as `format` shows it, with its sign: "+12,3 km", "−5 min"; no sign when it shows as nothing. */
export function formatDifference(format: (value: number, locale: Locale) => string, difference: number, locale: Locale): string {
  const text = format(Math.abs(difference), locale);
  return text === format(0, locale) ? text : `${difference > 0 ? "+" : "−"}${text}`;
}
