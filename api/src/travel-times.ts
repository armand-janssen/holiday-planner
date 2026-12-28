import { TRAVEL_PROFILES, type Poi, type PoiTravelTimes, type Stay, type TravelProfile } from "@holiday-planner/shared";
import type { Router } from "./routing.ts";

/** The most km by car to a POI that still gets a result on foot and by bike. */
export type TravelLimits = { walkingKm: number; cyclingKm: number };

/**
 * The limits from MAX_WALKING_CAR_KM and MAX_CYCLING_CAR_KM: 10 and 40 when not set. Throws,
 * naming the setting, when one is not a number above zero.
 */
export function travelLimits(env: Record<string, string | undefined> = process.env): TravelLimits {
  const setting = (name: string, fallback: number) => {
    const value = Number(env[name] || fallback);
    if (!Number.isFinite(value) || value <= 0) throw new Error(`${name} must be a number above zero`);
    return value;
  };
  return { walkingKm: setting("MAX_WALKING_CAR_KM", 10), cyclingKm: setting("MAX_CYCLING_CAR_KM", 40) };
}

/**
 * The travel times from a stay to `pois`, its POIs: for each the distance and the time by car,
 * by bike and on foot, or a status where there is none. They are OpenRouteService's own: the
 * speeds of a caravan and a camper are for trip legs only. One matrix per profile, one after the other;
 * once one is unavailable no further one is asked for, and the profiles that are left give what
 * is cached and are unavailable otherwise.
 *
 * The car comes first: a POI more than `limits` away by car is "too_far" by bike or on foot, and
 * is neither asked for nor taken from the cache. Without a car distance the rule does not apply.
 */
export async function stayTravelTimes(
  stay: Pick<Stay, "place">,
  pois: Poi[],
  router: Pick<Router, "matrix">,
  limits: TravelLimits = travelLimits({}),
  user?: string,
): Promise<PoiTravelTimes[]> {
  const answer = pois.map((poi) => ({ poiId: poi.id, times: {} as PoiTravelTimes["times"] }));
  const maxMeters: Partial<Record<TravelProfile, number>> = { "cycling-regular": limits.cyclingKm * 1000, "foot-walking": limits.walkingKm * 1000 };
  let unavailable = false;
  for (const profile of TRAVEL_PROFILES) {
    const tooFar = (index: number) => {
      const car = answer[index]!.times["driving-car"];
      return car !== undefined && "distanceMeters" in car && car.distanceMeters > (maxMeters[profile] ?? Infinity);
    };
    const asked = answer.flatMap((_, index) => (tooFar(index) ? [] : [index]));
    const results = await router.matrix(stay.place, asked.map((index) => pois[index]!.place), profile, unavailable, user);
    answer.forEach(({ times }, index) => tooFar(index) && (times[profile] = { status: "too_far" }));
    results.forEach((result, place) => (answer[asked[place]!]!.times[profile] = typeof result === "string" ? { status: result } : result));
    unavailable ||= results.includes("unavailable");
  }
  return answer;
}
