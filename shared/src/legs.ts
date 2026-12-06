import type { Coordinates, Place } from "./coordinates.ts";
import type { TravelMode } from "./index.ts";

/** A route: of a leg, for the trip's travel mode; of directions between two places, as OpenRouteService gives it for a profile. */
export type LegRoute = { distanceMeters: number; durationSeconds: number; geometry: Coordinates[] };

/**
 * A leg of a trip: from home or a stay to the next stay or back home. It has its route, or a
 * status instead: "unavailable" when the route cannot be had right now, "no_route" when none exists.
 */
export type Leg = { from: Place; to: Place } & (LegRoute | { status: "unavailable" | "no_route" });

/**
 * The legs of a trip in the order they are travelled, and the distance of those that have a
 * route together: `totalIncomplete` says that a leg is missing from it.
 */
export type TripLegs = { legs: Leg[]; totalDistanceMeters: number; totalIncomplete: boolean };

/** How many times the car's travel time a leg takes with a caravan and with a camper. */
export type TravelFactors = Record<Exclude<TravelMode, "car">, number>;

export const DEFAULT_TRAVEL_FACTORS: TravelFactors = { caravan: 1.3, camper: 1.15 };

/**
 * The travel time of a trip leg in whole seconds: the car's time, multiplied by the factor of
 * the travel mode. Only for trip legs: nothing else is slower with a caravan or a camper.
 */
export const legDuration = (carSeconds: number, travelMode: TravelMode, factors: TravelFactors = DEFAULT_TRAVEL_FACTORS) =>
  Math.round(carSeconds * (travelMode === "car" ? 1 : factors[travelMode]));

/**
 * Where each leg of a trip starts and ends, given its home and the places of its stays in order
 * of arrival: with a home, home to the first stay, stay to stay and the last stay back home;
 * without one, only stay to stay. A home without stays is one point: nothing to connect.
 */
export function legEnds(home: Place | null, stays: Place[]): Pick<Leg, "from" | "to">[] {
  const points = home && stays.length > 0 ? [home, ...stays, home] : stays;
  return points.slice(1).map((to, index) => ({ from: points[index]!, to }));
}
