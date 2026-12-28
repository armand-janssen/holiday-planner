import type { Coordinates, Crossing, Stay, WithDates } from "@holiday-planner/shared";
import { expect, test } from "vitest";
import { optionDrives, travelSpeeds, tripLegs } from "./legs.ts";
import type { Router } from "./routing.ts";

const home = { name: "Thuis", lat: 52.08, lon: 4.3 };
const stayAt = (id: string, name: string, lat: number, lon: number): WithDates<Stay> => {
  // With an OpenStreetMap object, which a leg's ends leave out.
  const kind = { type: "camping" as const, place: { name, lat, lon, osm: { type: "N" as const, id: 1 }, address: null, mapsQuery: null } };
  return {
    id,
    ...kind,
    arrivalDate: "2026-07-05",
    departureDate: "2026-07-08",
    options: [{ id: `1${id}`, chosen: true, ...kind, priceCents: null, notes: null, url: null, availability: null }],
  };
};
const berk = stayAt("1", "De Berk", 52.36, 4.8852);
const maas = stayAt("2", "Hotel Maas", 50.8514, 5.691);
const tour = stayAt("3", "Tour Eiffel", 48.8584, 2.2945);
/** Where a leg starts or ends at a stay: its place as such. */
const end = ({ place: { name, lat, lon } }: Stay) => ({ name, lat, lon });

/**
 * A gateway that keeps what it was asked to fetch. A route is 1 km and 1 minute for every degree
 * of latitude between the points. `answers` says per starting point what else it gives; `cached`
 * says which starting points it has in its cache.
 */
function fakeRouter(answers: (from: Coordinates) => "unavailable" | "no_route" | undefined = () => undefined, cached: (from: Coordinates) => boolean = () => false) {
  const asked: string[] = [];
  const busy = { now: 0, most: 0 };
  const router: Pick<Router, "route"> = {
    async route(from, to, profile, cachedOnly) {
      const degrees = Math.abs(to.lat - from.lat);
      const route = { distanceMeters: 1000 * degrees, durationSeconds: 60 * degrees, geometry: [from, to] };
      if (cached(from)) return route;
      if (cachedOnly) return "unavailable";
      asked.push(`${profile} ${from.lat},${from.lon} > ${to.lat},${to.lon}`);
      busy.most = Math.max(busy.most, ++busy.now);
      await new Promise((resolve) => setTimeout(resolve, 5));
      busy.now--;
      return answers(from) ?? route;
    },
  };
  return { router, asked, busy };
}

test.each([
  ["no stays and no home", null, []],
  ["no stays and a home", home, []],
  ["one stay and no home", null, [berk]],
])("a trip with %s has nothing to connect: no legs, a total of 0 and no routing", async (_what, tripHome, stays) => {
  const { router, asked } = fakeRouter();
  expect(await tripLegs({ home: tripHome, travelMode: "car" }, stays, router)).toEqual({ legs: [], totalDistanceMeters: 0, totalIncomplete: false });
  expect(asked).toEqual([]);
});

test("without a home the legs go from stay to stay, in the order of the stays", async () => {
  const { router, asked } = fakeRouter();
  const answer = await tripLegs({ home: null, travelMode: "car" }, [berk, maas, tour], router);
  expect(answer).toEqual({
    legs: [
      { from: end(berk), to: end(maas), distanceMeters: 1000 * (52.36 - 50.8514), durationSeconds: 91, geometry: [end(berk), end(maas)] },
      { from: end(maas), to: end(tour), distanceMeters: 1000 * (50.8514 - 48.8584), durationSeconds: 120, geometry: [end(maas), end(tour)] },
    ],
    totalDistanceMeters: 1000 * (52.36 - 50.8514) + 1000 * (50.8514 - 48.8584),
    totalIncomplete: false,
  });
  expect([...asked].sort()).toEqual(["driving-car 50.8514,5.691 > 48.8584,2.2945", "driving-car 52.36,4.8852 > 50.8514,5.691"]);
});

const names = (answer: Awaited<ReturnType<typeof tripLegs>>) => answer.legs.map((leg) => `${leg.from.name} > ${leg.to.name}`);

test("with a home the legs start and end there: home to the first stay, stay to stay, the last stay to home", async () => {
  const { router } = fakeRouter();
  expect(names(await tripLegs({ home, travelMode: "car" }, [berk, maas, tour], router))).toEqual([
    "Thuis > De Berk",
    "De Berk > Hotel Maas",
    "Hotel Maas > Tour Eiffel",
    "Tour Eiffel > Thuis",
  ]);
  expect(names(await tripLegs({ home, travelMode: "car" }, [maas], router))).toEqual(["Thuis > Hotel Maas", "Hotel Maas > Thuis"]);
});

test("with a caravan or a camper a leg takes longer when the car drives faster than its speed; its distance, its line and the route asked for stay the car's", async () => {
  // By car 10 km in 10 minutes: 60 km/h.
  const leg = async (travelMode: "car" | "caravan" | "camper", speeds?: { caravan: number; camper: number }) => {
    const { router, asked } = fakeRouter();
    const answer = await tripLegs({ home: null, travelMode }, [stayAt("1", "Noord", 52, 5), stayAt("2", "Zuid", 42, 5)], router, speeds);
    expect(asked).toEqual(["driving-car 52,5 > 42,5"]);
    expect(answer).toMatchObject({ legs: [{ distanceMeters: 10000, geometry: [{ lat: 52, lon: 5 }, { lat: 42, lon: 5 }] }], totalDistanceMeters: 10000 });
    return (answer.legs[0] as { durationSeconds: number }).durationSeconds;
  };
  expect(await leg("car")).toBe(600);
  // The default speeds are above the car's here.
  expect(await leg("caravan")).toBe(600);
  expect(await leg("camper")).toBe(600);
  expect(await leg("caravan", { caravan: 40, camper: 50 })).toBe(900);
  expect(await leg("camper", { caravan: 40, camper: 50 })).toBe(720);
  expect(await leg("car", { caravan: 40, camper: 50 })).toBe(600);
});

/** What each leg came to: its distance in whole metres, or its status. */
const outcomes = (answer: Awaited<ReturnType<typeof tripLegs>>) =>
  answer.legs.map((leg) => ("status" in leg ? leg.status : Math.round(leg.distanceMeters)));
const twelve = Array.from({ length: 12 }, (_, index) => stayAt(String(index), `Stay ${index}`, 40 + index, 5));

test("a leg whose route is unavailable says so and keeps its ends; the total is that of the other legs, and incomplete", async () => {
  const { router } = fakeRouter((from) => (from.lat === maas.place.lat ? "unavailable" : undefined));
  expect(await tripLegs({ home: null, travelMode: "caravan" }, [berk, maas, tour], router, { caravan: 40, camper: 50 })).toEqual({
    legs: [
      { from: end(berk), to: end(maas), distanceMeters: 1000 * (52.36 - 50.8514), durationSeconds: 136, geometry: [end(berk), end(maas)] },
      { from: end(maas), to: end(tour), status: "unavailable" },
    ],
    totalDistanceMeters: 1000 * (52.36 - 50.8514),
    totalIncomplete: true,
  });
});

test("a leg without a route says no_route: the total is incomplete, and the other routes are still asked for", async () => {
  const { router, asked } = fakeRouter((from) => (from.lat === 40 ? "no_route" : undefined));
  const answer = await tripLegs({ home: null, travelMode: "car" }, twelve, router);
  expect(outcomes(answer)).toEqual(["no_route", ...Array.from({ length: 10 }, () => 1000)]);
  expect(answer).toMatchObject({ totalDistanceMeters: 10000, totalIncomplete: true });
  expect(asked).toHaveLength(11);
});

test("after the first unavailable route no further routes are asked for: the legs that are left are unavailable, except the cached ones", async () => {
  // The first leg fails. Legs 5 and 9 are in the cache.
  const { router, asked } = fakeRouter((from) => (from.lat === 40 ? "unavailable" : undefined), (from) => from.lat === 45 || from.lat === 49);
  const answer = await tripLegs({ home: null, travelMode: "car" }, twelve, router);
  // Only the routes asked for at the same moment as the failing one were still fetched.
  expect(asked).toHaveLength(3);
  expect(outcomes(answer)).toEqual(["unavailable", 1000, 1000, "unavailable", "unavailable", 1000, "unavailable", "unavailable", "unavailable", 1000, "unavailable"]);
  expect(answer).toMatchObject({ totalDistanceMeters: 4000, totalIncomplete: true });
});

test("when every route is unavailable the legs are all there, with a total of 0 that is incomplete", async () => {
  const { router, asked } = fakeRouter(() => "unavailable");
  const answer = await tripLegs({ home, travelMode: "car" }, [berk, maas], router);
  expect(answer).toEqual({
    legs: [
      { from: home, to: end(berk), status: "unavailable" },
      { from: end(berk), to: end(maas), status: "unavailable" },
      { from: end(maas), to: home, status: "unavailable" },
    ],
    totalDistanceMeters: 0,
    totalIncomplete: true,
  });
  expect(asked.length).toBeLessThanOrEqual(3);
});

test("the routes of a trip are asked for at the same time, but never more than 3 at once", async () => {
  const stays = Array.from({ length: 12 }, (_, index) => stayAt(String(index), `Stay ${index}`, 40 + index, 5));
  const { router, asked, busy } = fakeRouter();
  const answer = await tripLegs({ home: null, travelMode: "car" }, stays, router);
  expect(names(answer)).toEqual(Array.from({ length: 11 }, (_, index) => `Stay ${index} > Stay ${index + 1}`));
  expect(asked).toHaveLength(11);
  expect(busy.most).toBe(3);
});

test("the speeds come from the settings, with 80 and 100 km/h when not set; a factor left in the settings does nothing", () => {
  expect(travelSpeeds({})).toEqual({ caravan: 80, camper: 100 });
  expect(travelSpeeds({ CARAVAN_SPEED_KMH: "", CAMPER_SPEED_KMH: "" })).toEqual({ caravan: 80, camper: 100 });
  expect(travelSpeeds({ CARAVAN_SPEED_KMH: "90", CAMPER_SPEED_KMH: "87.5" })).toEqual({ caravan: 90, camper: 87.5 });
  expect(travelSpeeds({ CARAVAN_FACTOR: "1.3", CAMPER_FACTOR: "abc" })).toEqual({ caravan: 80, camper: 100 });
});

test.each(["abc", "0", "-1", "Infinity", "87,5"])("a speed of %s is refused, naming the setting", (value) => {
  expect(() => travelSpeeds({ CARAVAN_SPEED_KMH: value })).toThrow("CARAVAN_SPEED_KMH must be a number above zero");
  expect(() => travelSpeeds({ CAMPER_SPEED_KMH: value })).toThrow("CAMPER_SPEED_KMH must be a number above zero");
});

test("the routes are asked for the user the legs are for, so they count for that user's share", async () => {
  const users: (string | undefined)[] = [];
  const router: Pick<Router, "route"> = {
    async route(from, to, _profile, _cachedOnly, user) {
      users.push(user);
      return { distanceMeters: 1000, durationSeconds: 60, geometry: [from, to] };
    },
  };
  await tripLegs({ home, travelMode: "car" }, [berk, maas], router, undefined, "7");
  expect(users).toEqual(["7", "7", "7"]);
});

test("a crossing gives the drives to and from its harbours, for the travel mode; its own route is never asked for and is in no distance or time", async () => {
  const harbour = (name: string, lat: number, lon: number) => ({ name, lat, lon, osm: { type: "W" as const, id: 2 }, address: "Kai 1", mapsQuery: `${name}, Kai 1` });
  const boat: Crossing = {
    id: "9", from: harbour("Kiel", 54, 10), to: harbour("Göteborg", 58, 12),
    departureDate: "2026-07-04", arrivalDate: "2026-07-05", departureTime: null, arrivalTime: null,
  };
  const { router, asked } = fakeRouter((from) => (from.lat === 52 ? "no_route" : undefined));
  const first = stayAt("1", "Noord", 48, 5);
  const start = { name: "Thuis", lat: 52, lon: 4 };
  const kiel = { name: "Kiel", lat: 54, lon: 10 };
  const goteborg = { name: "Göteborg", lat: 58, lon: 12 };
  // The ends are the places as such, as those of a stay.
  expect(await tripLegs({ home: start, travelMode: "caravan" }, [boat, first], router, { caravan: 40, camper: 50 })).toEqual({
    legs: [
      { from: start, to: kiel, status: "no_route" },
      { from: goteborg, to: end(first), distanceMeters: 10000, durationSeconds: 900, geometry: [goteborg, end(first)] },
      { from: end(first), to: start, distanceMeters: 4000, durationSeconds: 360, geometry: [end(first), start] },
    ],
    totalDistanceMeters: 14000,
    totalIncomplete: true,
  });
  expect([...asked].sort()).toEqual(["driving-car 48,5 > 52,4", "driving-car 52,4 > 54,10", "driving-car 58,12 > 48,5"]);
});

/** A stay at `latitudes`, an option at each; the one at `chosen` is the chosen one. */
const stayWithOptions = (id: string, latitudes: number[], chosen: number): WithDates<Stay> => {
  const options = latitudes.map((lat) => ({ ...stayAt(id, `At ${lat}`, lat, 5).options[0]!, id: `at-${lat}`, chosen: lat === chosen }));
  return { ...stayAt(id, `At ${chosen}`, chosen, 5), options };
};

test("the drives of a stay's options are answered in their order, with the chosen one's asked for first and then one option after the other", async () => {
  const { router, asked, busy } = fakeRouter();
  const stay = stayWithOptions("2", [45, 44, 46], 44);
  const steps = [stayWithOptions("1", [40, 60], 40), stay, stayAt("3", "After", 50, 5)];
  expect(await optionDrives({ home, travelMode: "caravan" }, steps, stay, router, { caravan: 40, camper: 50 })).toEqual([
    { optionId: "at-45", before: { distanceMeters: 5000, durationSeconds: 450 }, after: { distanceMeters: 5000, durationSeconds: 450 } },
    { optionId: "at-44", before: { distanceMeters: 4000, durationSeconds: 360 }, after: { distanceMeters: 6000, durationSeconds: 540 } },
    { optionId: "at-46", before: { distanceMeters: 6000, durationSeconds: 540 }, after: { distanceMeters: 4000, durationSeconds: 360 } },
  ]);
  // From the neighbour's chosen option, and never for its other one.
  expect(asked).toEqual(["40,5 > 44,5", "44,5 > 50,5", "40,5 > 45,5", "45,5 > 50,5", "40,5 > 46,5", "46,5 > 50,5"].map((ends) => `driving-car ${ends}`));
  expect(busy.most).toBe(2);
});

test("a side without a step is null and is not asked for; without a route it says so and the others are still asked for", async () => {
  const { router, asked } = fakeRouter((from) => (from.lat === 45 ? "no_route" : undefined));
  const stay = stayWithOptions("1", [45, 44], 45);
  expect(await optionDrives({ home: null, travelMode: "car" }, [stay, stayAt("2", "After", 50, 5)], stay, router)).toEqual([
    { optionId: "at-45", before: null, after: { status: "no_route" } },
    { optionId: "at-44", before: null, after: { distanceMeters: 6000, durationSeconds: 360 } },
  ]);
  expect(asked).toHaveLength(2);
});

test("after the first unavailable drive no further ones are asked for; the cached ones still show, and all count for the user", async () => {
  const stay = stayWithOptions("1", [45, 44, 46], 45);
  const { router, asked } = fakeRouter((from) => (from.lat === 45 ? "unavailable" : undefined), (from) => from.lat === 46);
  const users: unknown[] = [];
  const counted: Pick<Router, "route"> = { route: (from, to, profile, cachedOnly, user) => (users.push(user), router.route(from, to, profile, cachedOnly, user)) };
  expect(await optionDrives({ home: null, travelMode: "car" }, [stay, stayAt("2", "After", 50, 5)], stay, counted, undefined, "7")).toEqual([
    { optionId: "at-45", before: null, after: { status: "unavailable" } },
    { optionId: "at-44", before: null, after: { status: "unavailable" } },
    { optionId: "at-46", before: null, after: { distanceMeters: 4000, durationSeconds: 240 } },
  ]);
  expect(asked).toEqual(["driving-car 45,5 > 50,5"]);
  expect(users).toEqual(["7", "7", "7"]);
});

test("the options of a stay without dates, no step of the journey, have no drives and nothing is asked for", async () => {
  const { router, asked } = fakeRouter();
  const stay: Stay = { ...stayWithOptions("9", [45, 44], 44), arrivalDate: null, departureDate: null };
  expect(await optionDrives({ home, travelMode: "car" }, [berk, maas], stay, router)).toEqual([
    { optionId: "at-45", before: null, after: null },
    { optionId: "at-44", before: null, after: null },
  ]);
  expect(asked).toEqual([]);
});
