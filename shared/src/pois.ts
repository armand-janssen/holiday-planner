import type { MappedPlace } from "./place-details.ts";

/** The codes of the kinds of point of interest. */
export const POI_CATEGORIES = ["museum", "parking", "restaurant", "viewpoint", "shop", "other"] as const;

export type PoiCategory = (typeof POI_CATEGORIES)[number];

/** The codes of the ways a POI's location was chosen in the place picker. */
export const POI_SOURCES = ["search", "map-click", "coordinates"] as const;

export type PoiSource = (typeof POI_SOURCES)[number];

/** The longest url and notes a POI may have. */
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
  category: PoiCategory;
  url: string | null;
  notes: string | null;
  source: PoiSource;
  stayId: string | null;
  day: string | null;
  dayOrder: number | null;
};

/**
 * Whether `url` is an absolute `http` or `https` address: the only kind a POI may have and the
 * only kind the UI shows as a link, so a stored url can never run script.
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
