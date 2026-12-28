import type { MappedPlace } from "./place-details.ts";

/** The codes of the icons a POI category can have; the web app draws each in lists and on the map (web/src/icons.ts). */
export const POI_ICONS = [
  "museum",
  "castle",
  "church",
  "town",
  "theatre",
  "nature",
  "walk",
  "viewpoint",
  "beach",
  "swimming",
  "activity",
  "playground",
  "restaurant",
  "cafe",
  "winery",
  "bakery",
  "supermarket",
  "shop",
  "parking",
  "fuel",
  "station",
  "harbour",
  "campsite",
  "hospital",
  "other",
] as const;

export type PoiIcon = (typeof POI_ICONS)[number];

/** A kind of point of interest as the API gives it: a POI names it by its `code`. A `disabled` one is not offered, but the POIs that have it keep it. */
export type PoiCategory = { code: string; names: { nl: string; en: string }; icon: PoiIcon; disabled: boolean };

/** A category as an admin manages it: also the English words its example photos are searched for with (empty: its English name), and how many POIs have it. */
export type ManagedPoiCategory = PoiCategory & { photoWords: string; pois: number };

/** The code of the category that is always there and always last. An admin changes its names and icon only. */
export const OTHER_CATEGORY = "other";

/** The longest name, and the longest search words, a category may have. */
export const MAX_CATEGORY_TEXT_LENGTH = 40;

/** The codes of the ways a POI's location was chosen in the place picker. */
export const POI_SOURCES = ["search", "map-click", "coordinates"] as const;

export type PoiSource = (typeof POI_SOURCES)[number];

/** The longest url and notes a POI or an option of a stay may have. */
export const MAX_URL_LENGTH = 500;
export const MAX_NOTES_LENGTH = 2000;

/** The most POIs one request assigns to a stay. */
export const MAX_POIS_AT_ONCE = 1000;

/**
 * A point of interest as the API gives it. `stayId` is the stay of the same trip it is assigned to, or null.
 * `day` is the day of that stay it is planned on, or null; `dayOrder` its place within that day (lowest first).
 */
export type Poi = {
  id: string;
  place: MappedPlace;
  /** The code of its category. */
  category: string;
  url: string | null;
  notes: string | null;
  source: PoiSource;
  stayId: string | null;
  day: string | null;
  dayOrder: number | null;
};

/**
 * Whether `url` is an absolute `http` or `https` address: the only kind a POI or an option of a
 * stay may have and the only kind the UI shows as a link, so a stored url can never run script.
 */
export function isWebUrl(url: string): boolean {
  // The parser alone would also take `http:example.com`, which a browser reads as a relative address.
  if (!/^https?:\/\//i.test(url)) return false;
  try {
    return ["http:", "https:"].includes(new URL(url).protocol);
  } catch {
    return false;
  }
}
