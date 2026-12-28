import { DEFAULT_TRAVEL_SPEEDS, legDuration, legEnds, type Crossing, type Leg, type Place, type Stay, type TravelSpeeds, type Trip, type TripLegs } from "@holiday-planner/shared";
import type { Router } from "./routing.ts";

// The trip legs: the one place where the speeds of a caravan and a camper count. The routing
// gateway and its cache only ever hold the car's route.

/**
 * The speeds in km/h from the settings CARAVAN_SPEED_KMH and CAMPER_SPEED_KMH, 80 and 100 when not set.
 * Throws, naming the setting, when one is not a number above zero.
 */
export function travelSpeeds(env: Record<string, string | undefined> = process.env): TravelSpeeds {
  const setting = (name: string, fallback: number) => {
    const value = Number(env[name] || fallback);
    if (!Number.isFinite(value) || value <= 0) throw new Error(`${name} must be a number above zero`);
    return value;
  };
  return {
    caravan: setting("CARAVAN_SPEED_KMH", DEFAULT_TRAVEL_SPEEDS.caravan),
    camper: setting("CAMPER_SPEED_KMH", DEFAULT_TRAVEL_SPEEDS.camper),
  };
}

// Routes that are not cached yet are asked for together, but OpenRouteService allows only so many a minute.
const ROUTES_AT_ONCE = 3;

/**
 * The legs of a trip with `steps`, its stays and crossings in the order of the journey: with a home,
 * home to the first step, step to step and the last step back home; without one, only step to step.
 * A leg goes to a crossing's departure harbour and on from its arrival harbour; the route between
 * those two is never asked for. Each is the car's route,
 * with the travel time for the trip's travel mode, or a status when it has no route. Once a
 * route is unavailable no new one is fetched: the legs that are left get what is cached, and are
 * unavailable otherwise. The total is that of the legs with a route.
 */
export async function tripLegs(
  trip: Pick<Trip, "home" | "travelMode">,
  steps: (Stay | Crossing)[],
  router: Pick<Router, "route">,
  speeds: TravelSpeeds = DEFAULT_TRAVEL_SPEEDS,
  user?: string,
): Promise<TripLegs> {
  // A leg ends at a place as such: without the OpenStreetMap object a stay or a harbour has.
  const place = ({ name, lat, lon }: Place): Place => ({ name, lat, lon });
  const ends = legEnds(trip.home, steps).map(({ from, to }) => ({ from: place(from), to: place(to) }));
  const routes: Awaited<ReturnType<Router["route"]>>[] = [];
  let next = 0;
  let unavailable = false;
  // Each of these takes the next leg until none is left. Routes already on their way when one fails still arrive.
  const ask = async () => {
    while (next < ends.length) {
      const index = next++;
      routes[index] = await router.route(ends[index]!.from, ends[index]!.to, "driving-car", unavailable, user);
      if (routes[index] === "unavailable") unavailable = true;
    }
  };
  await Promise.all(Array.from({ length: ROUTES_AT_ONCE }, ask));
  let totalDistanceMeters = 0;
  const legs = routes.map((route, index): Leg => {
    if (typeof route === "string") return { ...ends[index]!, status: route };
    totalDistanceMeters += route.distanceMeters;
    return {
      ...ends[index]!,
      distanceMeters: route.distanceMeters,
      durationSeconds: legDuration(route.distanceMeters, route.durationSeconds, trip.travelMode, speeds),
      geometry: route.geometry,
    };
  });
  return { legs, totalDistanceMeters, totalIncomplete: legs.some((leg) => "status" in leg) };
}
