import { expect, test } from "vitest";
import { isDayOrder, poisByDay, poisOfDay, poisOutsideStay, stayDays, stayHasDay } from "./days.ts";

const stay = (arrivalDate: string, departureDate: string) => ({ arrivalDate, departureDate });

test("the days of a stay run from the arrival day up to and including the departure day", () => {
  expect(stayDays(stay("2026-07-05", "2026-07-08"))).toEqual(["2026-07-05", "2026-07-06", "2026-07-07", "2026-07-08"]);
  expect(stayDays(stay("2026-07-31", "2026-08-01"))).toEqual(["2026-07-31", "2026-08-01"]);
  expect(stayDays(stay("2026-12-31", "2027-01-01"))).toEqual(["2026-12-31", "2027-01-01"]);
  expect(stayDays(stay("2028-02-28", "2028-03-01"))).toEqual(["2028-02-28", "2028-02-29", "2028-03-01"]);
});

test("a day is a day of the stay from its arrival day up to and including its departure day", () => {
  const berk = stay("2026-07-05", "2026-07-08");
  expect(stayHasDay(berk, "2026-07-05")).toBe(true);
  expect(stayHasDay(berk, "2026-07-06")).toBe(true);
  expect(stayHasDay(berk, "2026-07-08")).toBe(true);
  expect(stayHasDay(berk, "2026-07-04")).toBe(false);
  expect(stayHasDay(berk, "2026-07-09")).toBe(false);
});

test("after a date change, the POIs planned on a day the stay no longer has fall outside it", () => {
  const pois = [
    { id: "1", day: "2026-07-05" },
    { id: "2", day: "2026-07-07" },
    { id: "3", day: null },
    { id: "4", day: "2026-07-08" },
  ];
  expect(poisOutsideStay(pois, stay("2026-07-05", "2026-07-08"))).toEqual([]);
  expect(poisOutsideStay(pois, stay("2026-07-05", "2026-07-07"))).toEqual([{ id: "4", day: "2026-07-08" }]);
  expect(poisOutsideStay(pois, stay("2026-07-06", "2026-07-10")).map(({ id }) => id)).toEqual(["1"]);
  expect(poisOutsideStay(pois, stay("2026-07-10", "2026-07-12")).map(({ id }) => id)).toEqual(["1", "2", "4"]);
});

test("a new order of a day lists exactly that day's POIs, each once", () => {
  expect(isDayOrder(["1", "2", "3"], ["3", "1", "2"])).toBe(true);
  expect(isDayOrder(["1", "2", "3"], ["1", "2", "3"])).toBe(true);
  expect(isDayOrder([], [])).toBe(true);
  // One missing, one too many, one twice, one of another day.
  expect(isDayOrder(["1", "2", "3"], ["1", "2"])).toBe(false);
  expect(isDayOrder(["1", "2"], ["1", "2", "3"])).toBe(false);
  expect(isDayOrder(["1", "2"], ["1", "1"])).toBe(false);
  expect(isDayOrder(["1", "2", "3"], ["1", "2", "2", "3"])).toBe(false);
  expect(isDayOrder(["1", "2"], ["1", "4"])).toBe(false);
});

test("the POIs planned on a day are those of that day, in their order on it, whatever order they come in", () => {
  const pois = [
    { id: "1", day: "2026-07-06", dayOrder: 2 },
    { id: "2", day: "2026-07-05", dayOrder: 0 },
    { id: "3", day: "2026-07-06", dayOrder: 0 },
    { id: "4", day: null, dayOrder: null },
    { id: "5", day: "2026-07-06", dayOrder: 1 },
  ];
  expect(poisOfDay(pois, "2026-07-06").map(({ id }) => id)).toEqual(["3", "5", "1"]);
  expect(poisOfDay(pois, "2026-07-05").map(({ id }) => id)).toEqual(["2"]);
  expect(poisOfDay(pois, "2026-07-07")).toEqual([]);
  // The list it was given is left as it was.
  expect(pois.map(({ id }) => id)).toEqual(["1", "2", "3", "4", "5"]);
});

test("a stay's POIs are in order by day and by their place on it, then those without a day as they were given", () => {
  const poi = (name: string, day: string | null, dayOrder: number | null) => ({ name, day, dayOrder });
  const given = [poi("no day 1", null, null), poi("6 July, last", "2026-07-06", 5), poi("5 July", "2026-07-05", 9), poi("no day 2", null, null), poi("6 July, first", "2026-07-06", 0)];
  expect(poisByDay(given).map(({ name }) => name)).toEqual(["5 July", "6 July, first", "6 July, last", "no day 1", "no day 2"]);
});
