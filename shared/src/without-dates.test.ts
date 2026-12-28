import { expect, test } from "vitest";
import { crossingDatesProblem, journey, tripHoldsCrossings } from "./crossings.ts";
import { newCrossingDeparture, newStayArrival } from "./dates.ts";
import { legEnds, placesAround } from "./legs.ts";
import { hasDates, stayDatesProblem, tripHoldsStays, type NoStayDates, type StayDates } from "./stays.ts";
import { tripStrip } from "./strip.ts";
import { tripTimeline } from "./timeline.ts";

// A stay without dates is no step of the journey: every rule is about the stays that `hasDates` leaves.

const trip = { startDate: "2026-07-04", endDate: "2026-07-18" };
const home = { name: "Thuis", lat: 52.08, lon: 4.3 };
const place = (name: string) => ({ name, lat: 50, lon: 5 });
const stay = (id: string, dates: StayDates | NoStayDates) => ({ id, place: place(id), ...dates });
const noDates: NoStayDates = { arrivalDate: null, departureDate: null };
const first = stay("first", { arrivalDate: "2026-07-05", departureDate: "2026-07-08" });
const second = stay("second", { arrivalDate: "2026-07-10", departureDate: "2026-07-12" });
const all = [stay("loose", noDates), first, stay("loose too", noDates), second];
const boat = { from: place("Kiel"), to: place("Göteborg"), departureDate: "2026-07-12", arrivalDate: "2026-07-13", departureTime: null };

test("the stays with dates are told from those without, in the order they had", () => {
  expect(all.filter(hasDates).map(({ id }) => id)).toEqual(["first", "second"]);
  expect([stay("loose", noDates)].filter(hasDates)).toEqual([]);
});

test("the journey, its legs, the timeline and the strip have the stays with dates only", () => {
  const planned = all.filter(hasDates);
  const steps = journey(planned, [boat]);
  expect(steps).toEqual([first, second, boat]);
  expect(legEnds(home, steps).map(({ from, to }) => `${from.name} > ${to.name}`)).toEqual(["Thuis > first", "first > second", "second > Kiel", "Göteborg > Thuis"]);
  expect(tripTimeline(trip, planned, true, [boat]).flatMap((item) => (item.kind === "stay" ? [[item.stay.id, item.nights]] : []))).toEqual([["first", 3], ["second", 2]]);
  expect(tripStrip(trip, planned, [boat])).toMatchObject({ nights: 14, planned: 6, segments: { length: 3 } });
});

test("the dates a new stay and a new crossing start with, and every date rule, are about the stays with dates only", () => {
  const planned = all.filter(hasDates);
  expect(newStayArrival(trip, planned, [])).toBe("2026-07-12");
  expect(newCrossingDeparture(trip, planned, [])).toBe("2026-07-12");
  expect(stayDatesProblem({ arrivalDate: "2026-07-08", departureDate: "2026-07-10" }, trip, planned)).toBeNull();
  expect(stayDatesProblem({ arrivalDate: "2026-07-11", departureDate: "2026-07-13" }, trip, planned)).toBe("stay_overlaps");
  expect(crossingDatesProblem(boat, trip, planned, [])).toBeNull();
  expect(tripHoldsStays({ startDate: "2026-07-05", endDate: "2026-07-12" }, planned)).toBe(true);
  expect(tripHoldsCrossings(trip, [boat])).toBe(true);
});

test("a stay that is no step of the journey has no place before or after it, with and without a home", () => {
  const steps = journey(all.filter(hasDates), [boat]);
  expect(placesAround(home, steps, "loose")).toEqual({ before: null, after: null });
  expect(placesAround(null, steps, "loose")).toEqual({ before: null, after: null });
  expect(placesAround(home, [], "loose")).toEqual({ before: null, after: null });
  expect(placesAround(home, steps, "first")).toEqual({ before: home, after: second.place });
});
