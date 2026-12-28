/** The OpenRouteService profiles travel times are asked for: by car, by bike and on foot. */
export const TRAVEL_PROFILES = ["driving-car", "cycling-regular", "foot-walking"] as const;

export type TravelProfile = (typeof TRAVEL_PROFILES)[number];

/**
 * The distance and travel time between two places for one profile, or a status instead:
 * "unavailable" when it cannot be had right now, "no_route" when no route exists, "too_far" when
 * the POI is too far by car to be asked for by bike or on foot.
 */
export type TravelTime = { distanceMeters: number; durationSeconds: number } | { status: "unavailable" | "no_route" | "too_far" };

/** The travel times from a stay to one of its POIs, per profile. Never at the speed of a caravan or camper. */
export type PoiTravelTimes = { poiId: string; times: Record<TravelProfile, TravelTime> };
