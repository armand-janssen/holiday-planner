import type { Poi, PoiTravelTimes, TravelTime } from "@holiday-planner/shared";
import { expect, test } from "vitest";
import { sortPois } from "./sort-pois.ts";

const poi = (id: string, name: string): Poi => ({ id, place: { name, lat: 52, lon: 4, osm: null, address: null, mapsQuery: null }, category: "museum", url: null, notes: null, source: "search", stayId: "1", day: null, dayOrder: null });
const travel = (distanceMeters: number, durationSeconds: number): TravelTime => ({ distanceMeters, durationSeconds });
const times = (poiId: string, car: TravelTime, bike: TravelTime = car, foot: TravelTime = bike): PoiTravelTimes => ({
  poiId,
  times: { "driving-car": car, "cycling-regular": bike, "foot-walking": foot },
});
const pois = [poi("1", "Museum"), poi("2", "Bakker"), poi("3", "Strand"), poi("4", "Abdij")];
const names = (sorted: Poi[]) => sorted.map((each) => each.place.name);

test("without travel times the POIs are in order of their names", () => {
  expect(names(sortPois(pois, null, "driving-car", "distance", "en"))).toEqual(["Abdij", "Bakker", "Museum", "Strand"]);
  // The list given is left as it was.
  expect(names(pois)).toEqual(["Museum", "Bakker", "Strand", "Abdij"]);
});

test("POIs are sorted by distance or by travel time, nearest or quickest first, for the chosen mode", () => {
  const answer = [
    // By car the museum is the nearest but the slowest; by bike it is the other way round.
    times("1", travel(1000, 900), travel(5000, 100)),
    times("2", travel(2000, 600), travel(4000, 200)),
    times("3", travel(3000, 300), travel(3000, 300)),
    times("4", travel(4000, 800), travel(2000, 400)),
  ];
  expect(names(sortPois(pois, answer, "driving-car", "distance", "en"))).toEqual(["Museum", "Bakker", "Strand", "Abdij"]);
  expect(names(sortPois(pois, answer, "driving-car", "duration", "en"))).toEqual(["Strand", "Bakker", "Abdij", "Museum"]);
  expect(names(sortPois(pois, answer, "cycling-regular", "distance", "en"))).toEqual(["Abdij", "Strand", "Bakker", "Museum"]);
  expect(names(sortPois(pois, answer, "cycling-regular", "duration", "en"))).toEqual(["Museum", "Bakker", "Strand", "Abdij"]);
  // On foot is as by bike here.
  expect(names(sortPois(pois, answer, "foot-walking", "duration", "en"))).toEqual(["Museum", "Bakker", "Strand", "Abdij"]);
});

test("POIs without a result for the chosen mode come last, in order of their names: unavailable, no route, too far and not answered alike", () => {
  const answer = [
    times("1", { status: "unavailable" }, travel(5000, 100), { status: "too_far" }),
    times("2", travel(2000, 600), { status: "no_route" }),
    times("3", { status: "no_route" }, travel(3000, 300)),
    // The abbey is not in the answer at all.
  ];
  expect(names(sortPois(pois, answer, "driving-car", "distance", "en"))).toEqual(["Bakker", "Abdij", "Museum", "Strand"]);
  expect(names(sortPois(pois, answer, "driving-car", "duration", "en"))).toEqual(["Bakker", "Abdij", "Museum", "Strand"]);
  // A result for another mode does not count.
  expect(names(sortPois(pois, answer, "cycling-regular", "distance", "en"))).toEqual(["Strand", "Museum", "Abdij", "Bakker"]);
  expect(names(sortPois(pois, answer, "foot-walking", "distance", "en"))).toEqual(["Strand", "Abdij", "Bakker", "Museum"]);
});

test("POIs that are as far or take as long are in order of their names, and a distance of 0 is a result", () => {
  const answer = [times("1", travel(1000, 60)), times("2", travel(1000, 60)), times("3", travel(0, 0)), times("4", travel(1000, 60))];
  expect(names(sortPois(pois, answer, "driving-car", "distance", "en"))).toEqual(["Strand", "Abdij", "Bakker", "Museum"]);
  expect(names(sortPois(pois, answer, "driving-car", "duration", "en"))).toEqual(["Strand", "Abdij", "Bakker", "Museum"]);
  // Two with the same name keep the order they came in.
  const twins = [poi("9", "Museum"), poi("8", "Museum")];
  expect(sortPois(twins, null, "driving-car", "distance", "en").map(({ id }) => id)).toEqual(["9", "8"]);
});
