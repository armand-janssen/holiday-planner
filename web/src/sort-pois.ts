import type { Poi, PoiTravelTimes, TravelProfile } from "@holiday-planner/shared";
import type { Locale } from "./messages.ts";

/** What a list of POIs with travel times is sorted by. */
export const SORTS = ["distance", "duration"] as const;

export type SortBy = (typeof SORTS)[number];

/**
 * The POIs in order of their distance or travel time for `profile`, nearest or quickest first.
 * A POI without a result for that profile (unavailable, no route, too far, not answered) comes last. Those
 * that are equal, and those without a result, are in order of their names in the UI's language.
 */
export function sortPois(pois: Poi[], times: PoiTravelTimes[] | null, profile: TravelProfile, by: SortBy, locale: Locale): Poi[] {
  const amount = (poi: Poi) => {
    const time = times?.find(({ poiId }) => poiId === poi.id)?.times[profile];
    return time && !("status" in time) ? time[by === "distance" ? "distanceMeters" : "durationSeconds"] : Infinity;
  };
  // Infinity minus Infinity is no number: then the names decide.
  return [...pois].sort((one, other) => amount(one) - amount(other) || one.place.name.localeCompare(other.place.name, locale));
}
