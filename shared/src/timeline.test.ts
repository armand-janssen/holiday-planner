import { expect, test } from "vitest";
import { gapDates, nights, tripTimeline } from "./timeline.ts";

const stay = (id: string, arrivalDate: string, departureDate: string) => ({ id, arrivalDate, departureDate });

test("the nights from one date to another, across a month, a year and a leap day", () => {
  expect(nights("2026-07-05", "2026-07-08")).toBe(3);
  expect(nights("2026-07-31", "2026-08-01")).toBe(1);
  expect(nights("2026-12-30", "2027-01-02")).toBe(3);
  expect(nights("2028-02-28", "2028-03-01")).toBe(2);
  // Across the change to summer time, which a local clock would make a day of 23 hours.
  expect(nights("2026-03-28", "2026-03-30")).toBe(2);
  expect(nights("2026-07-08", "2026-07-08")).toBe(0);
});

const trip = { startDate: "2026-07-04", endDate: "2026-07-18" };

test("with a home, the timeline runs from home through each stay in date order back home, with the leg before each", () => {
  const first = stay("a", "2026-07-04", "2026-07-09");
  const second = stay("b", "2026-07-09", "2026-07-18");
  // The order the stays come in does not matter: the dates do.
  expect(tripTimeline(trip, [second, first], true)).toEqual([
    { kind: "home" },
    { kind: "leg", index: 0 },
    { kind: "stay", stay: first, nights: 5 },
    { kind: "leg", index: 1 },
    { kind: "stay", stay: second, nights: 9 },
    { kind: "leg", index: 2 },
    { kind: "home" },
  ]);
});

test("a gap is the nights between the trip's start, the stays and the trip's end that no stay has; arriving on a departure day is none", () => {
  const first = stay("a", "2026-07-06", "2026-07-09");
  const second = stay("b", "2026-07-09", "2026-07-11");
  const third = stay("c", "2026-07-14", "2026-07-17");
  expect(tripTimeline(trip, [first, second, third], true)).toEqual([
    { kind: "home" },
    // Gone before the first stay: the gap first, then the leg there.
    { kind: "gap", arrivalDate: "2026-07-04", departureDate: "2026-07-06", nights: 2 },
    { kind: "leg", index: 0 },
    { kind: "stay", stay: first, nights: 3 },
    { kind: "leg", index: 1 },
    { kind: "stay", stay: second, nights: 2 },
    { kind: "gap", arrivalDate: "2026-07-11", departureDate: "2026-07-14", nights: 3 },
    { kind: "leg", index: 2 },
    { kind: "stay", stay: third, nights: 3 },
    { kind: "gap", arrivalDate: "2026-07-17", departureDate: "2026-07-18", nights: 1 },
    { kind: "leg", index: 3 },
    { kind: "home" },
  ]);
});

test("without a home there are no home steps, only the legs between the stays, and the gaps still show", () => {
  const first = stay("a", "2026-07-05", "2026-07-09");
  const second = stay("b", "2026-07-10", "2026-07-18");
  expect(tripTimeline(trip, [first, second], false)).toEqual([
    { kind: "gap", arrivalDate: "2026-07-04", departureDate: "2026-07-05", nights: 1 },
    { kind: "stay", stay: first, nights: 4 },
    { kind: "gap", arrivalDate: "2026-07-09", departureDate: "2026-07-10", nights: 1 },
    // The trip's first leg goes from the first stay to the second.
    { kind: "leg", index: 0 },
    { kind: "stay", stay: second, nights: 8 },
  ]);
  expect(tripTimeline(trip, [first], false)).toEqual([
    { kind: "gap", arrivalDate: "2026-07-04", departureDate: "2026-07-05", nights: 1 },
    { kind: "stay", stay: first, nights: 4 },
    { kind: "gap", arrivalDate: "2026-07-09", departureDate: "2026-07-18", nights: 9 },
  ]);
});

test("a trip without stays has no timeline, with or without a home", () => {
  expect(tripTimeline(trip, [], true)).toEqual([]);
  expect(tripTimeline(trip, [], false)).toEqual([]);
});

test("a gap's dates in a new stay's address are taken only when both are dates inside the trip, a night apart at least", () => {
  expect(gapDates("2026-07-11", "2026-07-14", trip)).toEqual({ arrivalDate: "2026-07-11", departureDate: "2026-07-14" });
  expect(gapDates("2026-07-04", "2026-07-18", trip)).toEqual({ arrivalDate: "2026-07-04", departureDate: "2026-07-18" });
  // Outside the trip.
  expect(gapDates("2026-07-03", "2026-07-06", trip)).toBeNull();
  expect(gapDates("2026-07-16", "2026-07-19", trip)).toBeNull();
  // No night.
  expect(gapDates("2026-07-10", "2026-07-10", trip)).toBeNull();
  expect(gapDates("2026-07-12", "2026-07-10", trip)).toBeNull();
  // Not dates: no such day, another form, missing, or given twice.
  expect(gapDates("2026-07-32", "2026-07-14", trip)).toBeNull();
  expect(gapDates("2026-7-11", "2026-07-14", trip)).toBeNull();
  expect(gapDates("2026-07-11", undefined, trip)).toBeNull();
  expect(gapDates(["2026-07-11", "2026-07-12"], "2026-07-14", trip)).toBeNull();
});

const boat = (id: string, departureDate: string, arrivalDate: string, departureTime: string | null = null) => ({ id, from: "a harbour", departureDate, arrivalDate, departureTime });

test("a night boat on the first day: home, the drive to the harbour, the boat with its night, the drive to the first stay; a night on board is no gap", () => {
  const there = boat("x", "2026-07-04", "2026-07-05");
  const first = stay("a", "2026-07-05", "2026-07-17");
  const back = boat("y", "2026-07-17", "2026-07-18");
  expect(tripTimeline(trip, [first], true, [back, there])).toEqual([
    { kind: "home" },
    { kind: "leg", index: 0 },
    { kind: "crossing", crossing: there, nights: 1 },
    { kind: "leg", index: 1 },
    { kind: "stay", stay: first, nights: 12 },
    { kind: "leg", index: 2 },
    { kind: "crossing", crossing: back, nights: 1 },
    { kind: "leg", index: 3 },
    { kind: "home" },
  ]);
});

test("a crossing within one day splits the gap it falls in, each part with its own dates", () => {
  const first = stay("a", "2026-07-04", "2026-07-12");
  const ferry = boat("x", "2026-07-13", "2026-07-13");
  expect(tripTimeline({ ...trip, endDate: "2026-07-14" }, [first], true, [ferry])).toEqual([
    { kind: "home" },
    { kind: "leg", index: 0 },
    { kind: "stay", stay: first, nights: 8 },
    { kind: "gap", arrivalDate: "2026-07-12", departureDate: "2026-07-13", nights: 1 },
    { kind: "leg", index: 1 },
    { kind: "crossing", crossing: ferry, nights: 0 },
    { kind: "gap", arrivalDate: "2026-07-13", departureDate: "2026-07-14", nights: 1 },
    { kind: "leg", index: 2 },
    { kind: "home" },
  ]);
});

test("crossings without stays have a timeline; two on one day go by departure time, with the leg between them", () => {
  const evening = boat("x", "2026-07-04", "2026-07-04", "18:00");
  const morning = boat("y", "2026-07-04", "2026-07-04", "09:00");
  expect(tripTimeline(trip, [], false, [evening, morning])).toEqual([
    { kind: "crossing", crossing: morning, nights: 0 },
    { kind: "leg", index: 0 },
    { kind: "crossing", crossing: evening, nights: 0 },
    { kind: "gap", arrivalDate: "2026-07-04", departureDate: "2026-07-18", nights: 14 },
  ]);
});

test("the harbour it departs from makes a step a crossing: a stay with a departure time is still a stay", () => {
  const first = { ...stay("a", "2026-07-04", "2026-07-18"), departureTime: "10:00" };
  expect(tripTimeline(trip, [first], false)).toEqual([{ kind: "stay", stay: first, nights: 14 }]);
});
