import type { LANGUAGES } from "./index.ts";
import type { StayDates } from "./stays.ts";
import { nights } from "./timeline.ts";

// The price of an option of a stay (FR-09): for the whole stay, in whole euro cents.

type Language = (typeof LANGUAGES)[number];

/** The highest price: 99,999.99 euros. */
export const MAX_PRICE_CENTS = 9_999_999;

/**
 * The price typed in a form, in cents: null when it is empty, `invalid` when it is not written as a
 * price. One comma or point is the decimal sign, with one or two digits after it; there is no sign for thousands.
 */
export function readPrice(typed: string): number | null | "invalid" {
  const text = typed.trim();
  if (text === "") return null;
  const [, euros, decimals = ""] = /^(\d+)(?:[.,](\d{1,2}))?$/.exec(text) ?? [];
  if (euros === undefined) return "invalid";
  const cents = Number(euros) * 100 + Number(decimals.padEnd(2, "0"));
  return cents <= MAX_PRICE_CENTS ? cents : "invalid";
}

/** A price as a form shows it, which `readPrice` reads back as the same: "1234,50" or "1234.50", and "1234" for whole euros. */
export function typedPrice(cents: number, language: Language): string {
  if (cents % 100 === 0) return String(cents / 100);
  const text = (cents / 100).toFixed(2);
  return language === "nl" ? text.replace(".", ",") : text;
}

/** A price as a page shows it: "€ 1.234,50" or "€1,234.50". */
export const formatPrice = (cents: number, language: Language) => new Intl.NumberFormat(language, { style: "currency", currency: "EUR" }).format(cents / 100);

/** What a stay with this price costs per night, in whole cents: half a cent goes up. */
export const pricePerNight = (cents: number, stay: StayDates) => Math.round(cents / nights(stay.arrivalDate, stay.departureDate));
