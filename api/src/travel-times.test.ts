import type { Coordinates, Poi, PoiTravelTimes } from "@holiday-planner/shared";
import { describe, expect, test } from "vitest";
import type { Router } from "./routing.ts";
import { stayTravelTimes, travelLimits } from "./travel-times.ts";

const berk = { place: { name: "De Berk", lat: 52.36, lon: 4.8852, osm: null, address: null, mapsQuery: null } };
const poiAt = (id: string, name: string, lat: number): Poi => ({ id, place: { name, lat, lon: 4.9, osm: null, address: null, mapsQuery: null }, category: "museum", url: null, notes: null, source: "search", stayId: "1", day: null, dayOrder: null });
const museum = poiAt("11", "Museum", 52.37);
const beach = poiAt("12", "Strand", 52.46);
const island = poiAt("13", "Eiland", 53.4);

/**
 * A gateway that keeps the matrices it had to ask OpenRouteService for. A pair is 1 km for every
 * degree of latitude, at 1 s a km by car, 2 by bike and 3 on foot. `cached` says which pairs it
 * has in its cache; `answers` what a matrix that is asked for gives instead.
 */
function fakeRouter(cached: (profile: string, to: Coordinates) => boolean = () => false, answers: (profile: string, to: Coordinates) => "unavailable" | "no_route" | undefined = () => undefined) {
  const asked: string[] = [];
  const seconds: Record<string, number> = { "driving-car": 1, "cycling-regular": 2, "foot-walking": 3 };
  const router: Pick<Router, "matrix"> = {
    async matrix(from, to, profile, cachedOnly) {
      const missing = to.filter((end) => !cached(profile, end));
      const call = !cachedOnly && missing.length > 0;
      if (call) asked.push(`${profile} ${from.lat} > ${missing.map((end) => end.lat).join(" ")}`);
      return to.map((end) => {
        const km = Math.round(Math.abs(end.lat - from.lat) * 100);
        const travel = { distanceMeters: km * 1000, durationSeconds: km * seconds[profile]! };
        return cached(profile, end) ? travel : call ? (answers(profile, end) ?? travel) : "unavailable";
      });
    },
  };
  return { router, asked };
}

test("the travel times of a stay: for each of its POIs the distance and time by car, by bike and on foot, from one matrix per profile", async () => {
  const { router, asked } = fakeRouter();
  expect(await stayTravelTimes(berk, [museum, beach], router)).toEqual([
    {
      poiId: "11",
      times: {
        "driving-car": { distanceMeters: 1000, durationSeconds: 1 },
        "cycling-regular": { distanceMeters: 1000, durationSeconds: 2 },
        "foot-walking": { distanceMeters: 1000, durationSeconds: 3 },
      },
    },
    {
      poiId: "12",
      times: {
        "driving-car": { distanceMeters: 10000, durationSeconds: 10 },
        "cycling-regular": { distanceMeters: 10000, durationSeconds: 20 },
        "foot-walking": { distanceMeters: 10000, durationSeconds: 30 },
      },
    },
  ]);
  expect(asked).toEqual(["driving-car 52.36 > 52.37 52.46", "cycling-regular 52.36 > 52.37 52.46", "foot-walking 52.36 > 52.37 52.46"]);
});

test("only the pairs that are not cached are asked for, and a profile that is cached in full not at all", async () => {
  // By car everything is cached, by bike the museum is.
  const { router, asked } = fakeRouter((profile, to) => profile === "driving-car" || (profile === "cycling-regular" && to.lat === museum.place.lat));
  const answer = await stayTravelTimes(berk, [museum, beach], router);
  expect(asked).toEqual(["cycling-regular 52.36 > 52.46", "foot-walking 52.36 > 52.37 52.46"]);
  expect(answer.flatMap(({ times }) => Object.values(times)).every((time) => "distanceMeters" in time)).toBe(true);
  const all = fakeRouter(() => true);
  expect(await stayTravelTimes(berk, [museum, beach], all.router)).toEqual(answer);
  expect(all.asked).toEqual([]);
});

test("a stay without POIs has no travel times, and nothing is asked for", async () => {
  const { router, asked } = fakeRouter();
  expect(await stayTravelTimes(berk, [], router)).toEqual([]);
  expect(asked).toEqual([]);
});

test("a pair without a route says no_route, next to the pairs that have one", async () => {
  const { router } = fakeRouter(undefined, (profile, to) => (to.lat === island.place.lat && profile !== "foot-walking" ? "no_route" : undefined));
  expect(await stayTravelTimes(berk, [museum, island], router)).toMatchObject([
    { poiId: "11", times: { "driving-car": { distanceMeters: 1000 }, "cycling-regular": { distanceMeters: 1000 }, "foot-walking": { distanceMeters: 1000 } } },
    { poiId: "13", times: { "driving-car": { status: "no_route" }, "cycling-regular": { status: "no_route" }, "foot-walking": { distanceMeters: 104000 } } },
  ]);
});

test("once a matrix is unavailable no further one is asked for: the other profiles give what is cached and are unavailable otherwise", async () => {
  // On foot the museum is cached. The bike's matrix fails.
  const { router, asked } = fakeRouter(
    (profile, to) => profile === "foot-walking" && to.lat === museum.place.lat,
    (profile) => (profile === "cycling-regular" ? "unavailable" : undefined),
  );
  expect(await stayTravelTimes(berk, [museum, beach], router)).toEqual([
    { poiId: "11", times: { "driving-car": { distanceMeters: 1000, durationSeconds: 1 }, "cycling-regular": { status: "unavailable" }, "foot-walking": { distanceMeters: 1000, durationSeconds: 3 } } },
    { poiId: "12", times: { "driving-car": { distanceMeters: 10000, durationSeconds: 10 }, "cycling-regular": { status: "unavailable" }, "foot-walking": { status: "unavailable" } } },
  ]);
  expect(asked).toEqual(["driving-car 52.36 > 52.37 52.46", "cycling-regular 52.36 > 52.37 52.46"]);
});

describe("too far: no walking result beyond the walking limit by car and no cycling result beyond the cycling limit", () => {
  const limits = { walkingKm: 10, cyclingKm: 40 };
  // 1, 10, 25, 40 and 41 km by car from De Berk.
  const near = poiAt("21", "Dichtbij", 52.37);
  const atWalking = poiAt("22", "Tien", 52.46);
  const between = poiAt("23", "Vijfentwintig", 52.61);
  const atCycling = poiAt("24", "Veertig", 52.76);
  const far = poiAt("25", "Ver", 52.77);
  const statuses = (answer: PoiTravelTimes[]) =>
    answer.map(({ times }) => Object.values(times).map((time) => ("status" in time ? time.status : time.distanceMeters / 1000)));

  test("over a limit the mode is too_far and not asked for; at a limit and under it, it is", async () => {
    const { router, asked } = fakeRouter();
    expect(statuses(await stayTravelTimes(berk, [near, atWalking, between, atCycling, far], router, limits))).toEqual([
      [1, 1, 1],
      [10, 10, 10],
      [25, 25, "too_far"],
      [40, 40, "too_far"],
      [41, "too_far", "too_far"],
    ]);
    expect(asked).toEqual([
      "driving-car 52.36 > 52.37 52.46 52.61 52.76 52.77",
      "cycling-regular 52.36 > 52.37 52.46 52.61 52.76",
      "foot-walking 52.36 > 52.37 52.46",
    ]);
  });

  test("when every POI is over a limit, no matrix is asked for that mode", async () => {
    const { router, asked } = fakeRouter();
    expect(statuses(await stayTravelTimes(berk, [between, far], router, limits))).toEqual([
      [25, 25, "too_far"],
      [41, "too_far", "too_far"],
    ]);
    expect(asked).toEqual(["driving-car 52.36 > 52.61 52.77", "cycling-regular 52.36 > 52.61"]);
  });

  test("when every POI is over the cycling limit, only the car's matrix is asked for", async () => {
    const { router, asked } = fakeRouter();
    expect(statuses(await stayTravelTimes(berk, [far], router, limits))).toEqual([[41, "too_far", "too_far"]]);
    expect(asked).toEqual(["driving-car 52.36 > 52.77"]);
  });

  test("other limits than the defaults: at most 2 km on foot and 12 km by bike", async () => {
    const { router, asked } = fakeRouter();
    expect(statuses(await stayTravelTimes(berk, [near, atWalking, between], router, { walkingKm: 2, cyclingKm: 12 }))).toEqual([
      [1, 1, 1],
      [10, 10, "too_far"],
      [25, "too_far", "too_far"],
    ]);
    expect(asked).toEqual(["driving-car 52.36 > 52.37 52.46 52.61", "cycling-regular 52.36 > 52.37 52.46", "foot-walking 52.36 > 52.37"]);
  });

  test("without a car distance (no route, or unavailable) cycling and walking are asked for as before", async () => {
    const noRoute = fakeRouter(undefined, (profile, to) => (profile === "driving-car" && to.lat === far.place.lat ? "no_route" : undefined));
    expect(statuses(await stayTravelTimes(berk, [far], noRoute.router, limits))).toEqual([["no_route", 41, 41]]);
    // The car's matrix fails; on foot the far POI is cached.
    const unavailable = fakeRouter(
      (profile) => profile === "foot-walking",
      (profile) => (profile === "driving-car" ? "unavailable" : undefined),
    );
    expect(statuses(await stayTravelTimes(berk, [far], unavailable.router, limits))).toEqual([["unavailable", "unavailable", 41]]);
  });

  test("the rule wins over the cache, also when the car's distance comes from it", async () => {
    const { router, asked } = fakeRouter(() => true);
    expect(statuses(await stayTravelTimes(berk, [between, far], router, limits))).toEqual([
      [25, 25, "too_far"],
      [41, "too_far", "too_far"],
    ]);
    expect(asked).toEqual([]);
  });
});

test("the limits come from MAX_WALKING_CAR_KM and MAX_CYCLING_CAR_KM: 10 and 40 when not set; anything but a positive number is refused", () => {
  expect(travelLimits({})).toEqual({ walkingKm: 10, cyclingKm: 40 });
  expect(travelLimits({ MAX_WALKING_CAR_KM: "", MAX_CYCLING_CAR_KM: "" })).toEqual({ walkingKm: 10, cyclingKm: 40 });
  expect(travelLimits({ MAX_WALKING_CAR_KM: "2.5", MAX_CYCLING_CAR_KM: "100" })).toEqual({ walkingKm: 2.5, cyclingKm: 100 });
  for (const value of ["0", "-1", "ten", "Infinity"]) {
    expect(() => travelLimits({ MAX_WALKING_CAR_KM: value })).toThrow("MAX_WALKING_CAR_KM must be a number above zero");
    expect(() => travelLimits({ MAX_CYCLING_CAR_KM: value })).toThrow("MAX_CYCLING_CAR_KM must be a number above zero");
  }
});

test("the matrices are asked for the user the travel times are for, so they count for that user's share", async () => {
  const users: (string | undefined)[] = [];
  const router: Pick<Router, "matrix"> = {
    async matrix(_from, to, _profile, _cachedOnly, user) {
      users.push(user);
      return to.map(() => ({ distanceMeters: 1000, durationSeconds: 60 }));
    },
  };
  await stayTravelTimes(berk, [museum], router, travelLimits({}), "7");
  expect(users).toEqual(["7", "7", "7"]);
});
