import { expect, test } from "vitest";
import { AVAILABILITIES, chosenIsFull, otherIsBooked, stayDatesProblem, stayHasNight, tripHoldsStays, type StayOption } from "./stays.ts";

const trip = { startDate: "2026-07-04", endDate: "2026-07-18" };
const stay = (arrivalDate: string, departureDate: string) => ({ arrivalDate, departureDate });

test("a stay is at least one night: it departs after the day it arrives", () => {
  expect(stayHasNight(stay("2026-07-04", "2026-07-05"))).toBe(true);
  expect(stayHasNight(stay("2026-12-31", "2027-01-01"))).toBe(true);
  expect(stayHasNight(stay("2026-07-04", "2026-07-04"))).toBe(false);
  expect(stayHasNight(stay("2026-07-05", "2026-07-04"))).toBe(false);
});

test("a stay lies within the trip dates, the first and the last day included", () => {
  expect(stayDatesProblem(stay("2026-07-04", "2026-07-18"), trip, [])).toBeNull();
  expect(stayDatesProblem(stay("2026-07-10", "2026-07-11"), trip, [])).toBeNull();
  expect(stayDatesProblem(stay("2026-07-03", "2026-07-06"), trip, [])).toBe("stay_outside_trip");
  expect(stayDatesProblem(stay("2026-07-16", "2026-07-19"), trip, [])).toBe("stay_outside_trip");
  expect(stayDatesProblem(stay("2026-06-01", "2026-06-05"), trip, [])).toBe("stay_outside_trip");
  expect(stayDatesProblem(stay("2026-07-20", "2026-07-22"), trip, [])).toBe("stay_outside_trip");
});

test("a stay does not overlap another: one shared night is too many", () => {
  const others = [stay("2026-07-08", "2026-07-12")];
  expect(stayDatesProblem(stay("2026-07-11", "2026-07-13"), trip, others)).toBe("stay_overlaps");
  expect(stayDatesProblem(stay("2026-07-06", "2026-07-09"), trip, others)).toBe("stay_overlaps");
  expect(stayDatesProblem(stay("2026-07-09", "2026-07-10"), trip, others)).toBe("stay_overlaps");
  expect(stayDatesProblem(stay("2026-07-04", "2026-07-18"), trip, others)).toBe("stay_overlaps");
  expect(stayDatesProblem(stay("2026-07-08", "2026-07-12"), trip, others)).toBe("stay_overlaps");
});

test("arriving on the day another stay departs is allowed, and so is departing on the day another arrives", () => {
  const others = [stay("2026-07-08", "2026-07-12")];
  expect(stayDatesProblem(stay("2026-07-12", "2026-07-14"), trip, others)).toBeNull();
  expect(stayDatesProblem(stay("2026-07-04", "2026-07-08"), trip, others)).toBeNull();
  // Between two stays, touching both.
  expect(stayDatesProblem(stay("2026-07-12", "2026-07-14"), trip, [...others, stay("2026-07-14", "2026-07-18")])).toBeNull();
});

test("gaps between stays are allowed", () => {
  expect(stayDatesProblem(stay("2026-07-15", "2026-07-17"), trip, [stay("2026-07-05", "2026-07-07"), stay("2026-07-09", "2026-07-12")])).toBeNull();
});

test("a stay outside the trip is reported as that, also when it overlaps another stay too", () => {
  expect(stayDatesProblem(stay("2026-07-01", "2026-07-09"), trip, [stay("2026-07-08", "2026-07-12")])).toBe("stay_outside_trip");
});

test("trip dates hold the stays when every stay lies within them, the first and the last day included", () => {
  const stays = [stay("2026-07-05", "2026-07-08"), stay("2026-07-10", "2026-07-16")];
  expect(tripHoldsStays(trip, stays)).toBe(true);
  expect(tripHoldsStays({ startDate: "2026-07-05", endDate: "2026-07-16" }, stays)).toBe(true);
  expect(tripHoldsStays({ startDate: "2026-07-06", endDate: "2026-07-18" }, stays)).toBe(false);
  expect(tripHoldsStays({ startDate: "2026-07-04", endDate: "2026-07-15" }, stays)).toBe(false);
  expect(tripHoldsStays({ startDate: "2026-08-01", endDate: "2026-08-01" }, stays)).toBe(false);
  // A trip without stays can have any dates, also one day.
  expect(tripHoldsStays({ startDate: "2026-08-01", endDate: "2026-08-01" }, [])).toBe(true);
});

test("a stay warns when its chosen option is full, whatever the others are", () => {
  const option = (chosen: boolean, availability: StayOption["availability"]) => ({ chosen, availability }) as StayOption;
  expect([null, ...AVAILABILITIES].filter((availability) => chosenIsFull({ options: [option(true, availability)] }))).toEqual(["full"]);
  expect(chosenIsFull({ options: [option(false, "full"), option(true, "available")] })).toBe(false);
  expect(chosenIsFull({ options: [option(false, "booked"), option(true, "full")] })).toBe(true);
});

test("a stay warns when an option that is not chosen is booked, unless the chosen one is booked too", () => {
  const option = (chosen: boolean, availability: StayOption["availability"]) => ({ chosen, availability }) as StayOption;
  for (const chosen of [null, ...AVAILABILITIES]) {
    expect(otherIsBooked({ options: [option(true, chosen)] }), `only ${chosen}`).toBe(false);
    for (const other of [null, ...AVAILABILITIES]) {
      const warns = other === "booked" && chosen !== "booked";
      expect(otherIsBooked({ options: [option(false, null), option(true, chosen), option(false, other)] }), `${chosen}, other ${other}`).toBe(warns);
    }
  }
});
