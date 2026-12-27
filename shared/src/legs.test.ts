import { expect, test } from "vitest";
import { DEFAULT_TRAVEL_FACTORS, legDuration, legEnds } from "./legs.ts";

test("by car a leg takes the car's time, in whole seconds", () => {
  expect(legDuration(3600, "car")).toBe(3600);
  expect(legDuration(6841.28, "car")).toBe(6841);
});

test("with a caravan a leg takes 1.3 times the car's time, with a camper 1.15 times", () => {
  expect(DEFAULT_TRAVEL_FACTORS).toEqual({ caravan: 1.3, camper: 1.15 });
  expect(legDuration(3600, "caravan")).toBe(4680);
  expect(legDuration(3600, "camper")).toBe(4140);
  expect(legDuration(6841.28, "caravan")).toBe(8894);
  expect(legDuration(0, "caravan")).toBe(0);
});

test("the factors can be set; the car's time never changes with them", () => {
  const factors = { caravan: 1.5, camper: 2 };
  expect(legDuration(3600, "caravan", factors)).toBe(5400);
  expect(legDuration(3600, "camper", factors)).toBe(7200);
  expect(legDuration(3600, "car", factors)).toBe(3600);
});

const home = { name: "Thuis", lat: 52.08, lon: 4.3 };
const berk = { name: "De Berk", lat: 52.36, lon: 4.8852 };
const maas = { name: "Hotel Maas", lat: 50.8514, lon: 5.691 };

test("the legs of a trip run from stay to stay, and with a home from it to the first stay and from the last stay back", () => {
  expect(legEnds(null, [berk, maas])).toEqual([{ from: berk, to: maas }]);
  expect(legEnds(home, [berk, maas])).toEqual([{ from: home, to: berk }, { from: berk, to: maas }, { from: maas, to: home }]);
  expect(legEnds(home, [berk])).toEqual([{ from: home, to: berk }, { from: berk, to: home }]);
});

test("fewer than two points to connect are no legs", () => {
  expect(legEnds(null, [])).toEqual([]);
  expect(legEnds(home, [])).toEqual([]);
  expect(legEnds(null, [berk])).toEqual([]);
});

const kiel = { name: "Kiel", lat: 54.3233, lon: 10.1394 };
const goteborg = { name: "Göteborg", lat: 57.7089, lon: 11.9746 };
const there = { from: kiel, to: goteborg };
const back = { from: goteborg, to: kiel };
const ends = (...args: Parameters<typeof legEnds>) => legEnds(...args).map(({ from, to }) => `${from.name} > ${to.name}`);

test("the legs go to a crossing's departure harbour and on from its arrival harbour; the crossing itself is no leg", () => {
  // The trip that starts with a night boat, and the same trip with the boat back too.
  expect(ends(home, [there, { place: berk }])).toEqual(["Thuis > Kiel", "Göteborg > De Berk", "De Berk > Thuis"]);
  expect(ends(home, [there, { place: berk }, back])).toEqual(["Thuis > Kiel", "Göteborg > De Berk", "De Berk > Göteborg", "Kiel > Thuis"]);
  // Between two stays, and two boats after each other.
  expect(ends(null, [{ place: berk }, there, { place: maas }])).toEqual(["De Berk > Kiel", "Göteborg > Hotel Maas"]);
  expect(ends(home, [{ from: berk, to: maas }, there])).toEqual(["Thuis > De Berk", "Hotel Maas > Kiel", "Göteborg > Thuis"]);
});

test("crossings without stays have legs too; without a home the journey runs from its first to its last step", () => {
  expect(ends(home, [there])).toEqual(["Thuis > Kiel", "Göteborg > Thuis"]);
  expect(ends(null, [there])).toEqual([]);
  expect(ends(null, [there, back])).toEqual(["Göteborg > Göteborg"]);
  expect(ends(null, [there, { place: berk }])).toEqual(["Göteborg > De Berk"]);
});
