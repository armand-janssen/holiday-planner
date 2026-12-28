import { expect, test } from "vitest";
import { DEFAULT_TRAVEL_SPEEDS, drivesDifference, legDuration, legEnds, placesAround, type OptionDrives } from "./legs.ts";

test("by car a leg takes the car's time, in whole seconds", () => {
  expect(legDuration(100000, 3600, "car")).toBe(3600);
  // Also faster than a caravan or a camper may go.
  expect(legDuration(300000, 6841.28, "car")).toBe(6841);
});

const hours = (h: number, min: number) => (h * 60 + min) * 60;

test("with a caravan a leg takes the car's time, or its distance at 80 km/h when that is longer; with a camper at 100 km/h", () => {
  expect(DEFAULT_TRAVEL_SPEEDS).toEqual({ caravan: 80, camper: 100 });
  // Slow roads, 62 km/h by car: nothing is slower.
  expect(legDuration(359800, hours(5, 47), "caravan")).toBe(hours(5, 47));
  expect(legDuration(359800, hours(5, 47), "camper")).toBe(hours(5, 47));
  // A motorway, 118 km/h by car: 7 hours 20 with a caravan, 5 hours 52 with a camper.
  expect(legDuration(586300, hours(4, 57), "caravan")).toBe(26384);
  expect(legDuration(586300, hours(4, 57), "camper")).toBe(21107);
  // Between the two speeds, 90 km/h by car: only the caravan is slower.
  expect(legDuration(90000, 3600, "caravan")).toBe(4050);
  expect(legDuration(90000, 3600, "camper")).toBe(3600);
  // In whole seconds, also when it is the car's time.
  expect(legDuration(100000, 6841.28, "caravan")).toBe(6841);
  expect(legDuration(0, 0, "caravan")).toBe(0);
});

test("the speeds can be set; the car's time never changes with them", () => {
  const speeds = { caravan: 50, camper: 60 };
  expect(legDuration(90000, 3600, "caravan", speeds)).toBe(6480);
  expect(legDuration(90000, 3600, "camper", speeds)).toBe(5400);
  expect(legDuration(90000, 3600, "car", speeds)).toBe(3600);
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

const nights = { arrivalDate: "2026-07-05", departureDate: "2026-07-08" };
const first = { id: "1", place: berk, ...nights };
const last = { id: "2", place: maas, ...nights };
const around = (...args: Parameters<typeof placesAround>) => {
  const { before, after } = placesAround(...args);
  return [before?.name ?? null, after?.name ?? null];
};

test("the drives of a stay's options come from the step before it and go to the step after it", () => {
  const middle = { id: "3", place: kiel, ...nights };
  expect(around(null, [first, middle, last], "3")).toEqual(["De Berk", "Hotel Maas"]);
  // The first and the last stay: home, or nothing without one.
  expect(around(home, [first, last], "1")).toEqual(["Thuis", "Hotel Maas"]);
  expect(around(home, [first, last], "2")).toEqual(["De Berk", "Thuis"]);
  expect(around(null, [first, last], "1")).toEqual([null, "Hotel Maas"]);
  expect(around(null, [first, last], "2")).toEqual(["De Berk", null]);
  expect(around(home, [first], "1")).toEqual(["Thuis", "Thuis"]);
  expect(around(null, [first], "1")).toEqual([null, null]);
});

test("next to a crossing they come from the harbour it arrives at and go to the one it departs from, also when it has the stay's id", () => {
  expect(around(home, [{ id: "1", ...there }, first, { id: "2", ...there }], "1")).toEqual(["Göteborg", "Kiel"]);
  expect(around(null, [{ id: "1", ...there }, first], "1")).toEqual(["Göteborg", null]);
});

const drive = (distanceMeters: number, durationSeconds: number) => ({ distanceMeters, durationSeconds });
const drives = (before: OptionDrives["before"], after: OptionDrives["after"]): OptionDrives => ({ optionId: "1", before, after });

test("the difference with the chosen option is over both sides together, less being negative; a side without a step does not count", () => {
  const chosen = drives(drive(100000, 3600), drive(50000, 1800));
  expect(drivesDifference(drives(drive(130000, 4000), drive(10000, 600)), chosen)).toEqual(drive(-10000, -800));
  expect(drivesDifference(chosen, chosen)).toEqual(drive(0, 0));
  expect(drivesDifference(drives(null, drive(70000, 2000)), drives(null, drive(50000, 1800)))).toEqual(drive(20000, 200));
});

test("without one of the drives it needs there is no difference, on either side and of either option", () => {
  const whole = drives(drive(1, 1), drive(1, 1));
  for (const status of ["no_route", "unavailable"] as const) {
    for (const missing of [drives({ status }, drive(1, 1)), drives(drive(1, 1), { status })]) {
      expect(drivesDifference(missing, whole)).toBeNull();
      expect(drivesDifference(whole, missing)).toBeNull();
    }
  }
});
