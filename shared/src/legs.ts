import type { Coordinates, Place } from "./coordinates.ts";
import { isCrossing } from "./crossings.ts";
import type { TravelMode } from "./index.ts";

/** A route: of a leg, for the trip's travel mode; of directions between two places, as OpenRouteService gives it for a profile. */
export type LegRoute = { distanceMeters: number; durationSeconds: number; geometry: Coordinates[] };

/**
 * A leg of a trip: from home, a stay or the harbour a boat arrives at to the next stay, the next boat's
 * departure harbour or back home. It has its route, or a
 * status instead: "unavailable" when the route cannot be had right now, "no_route" when none exists.
 */
export type Leg = { from: Place; to: Place } & (LegRoute | { status: "unavailable" | "no_route" });

/**
 * The legs of a trip in the order they are travelled, and the distance of those that have a
 * route together: `totalIncomplete` says that a leg is missing from it.
 */
export type TripLegs = { legs: Leg[]; totalDistanceMeters: number; totalIncomplete: boolean };

/** The highest average speed of a leg with a caravan and with a camper, in km/h. */
export type TravelSpeeds = Record<Exclude<TravelMode, "car">, number>;

export const DEFAULT_TRAVEL_SPEEDS: TravelSpeeds = { caravan: 80, camper: 100 };

/**
 * The travel time of a trip leg in whole seconds: the car's time, or with a caravan or a camper the
 * time its distance takes at the speed of that mode, when that is longer. Only for trip legs:
 * nothing else is slower with a caravan or a camper.
 */
export const legDuration = (distanceMeters: number, carSeconds: number, travelMode: TravelMode, speeds: TravelSpeeds = DEFAULT_TRAVEL_SPEEDS) =>
  Math.round(travelMode === "car" ? carSeconds : Math.max(carSeconds, (distanceMeters * 3.6) / speeds[travelMode]));

/** Where a step of the journey is: a place, a stay at its place, or a crossing between its two harbours. */
type LegStep = Place | { place: Place } | { from: Place; to: Place };

const arriveAt = (step: LegStep) => (isCrossing(step) ? step.from : "place" in step ? step.place : step);
const leaveFrom = (step: LegStep) => (isCrossing(step) ? step.to : "place" in step ? step.place : step);

/**
 * Where each leg of a trip starts and ends, given its home and its steps in the order of the journey
 * (`journey`): from where a step ends to where the next one starts, so a crossing itself is no leg.
 * With a home the first leg starts and the last one ends there. A home without steps is one point:
 * nothing to connect.
 */
export function legEnds(home: Place | null, steps: LegStep[]): Pick<Leg, "from" | "to">[] {
  const points = home && steps.length > 0 ? [home, ...steps, home] : steps;
  return points.slice(1).map((step, index) => ({ from: leaveFrom(points[index]!), to: arriveAt(step) }));
}
