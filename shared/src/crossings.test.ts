import { expect, test } from "vitest";
import { crossingDatesProblem, inJourneyOrder, journey, tripHoldsCrossings } from "./crossings.ts";
import { stayDatesProblem } from "./stays.ts";

const trip = { startDate: "2026-07-04", endDate: "2026-07-18" };
const stay = (arrivalDate: string, departureDate: string) => ({ arrivalDate, departureDate });
const crossing = (departureDate: string, arrivalDate: string) => ({ departureDate, arrivalDate });
const problem = (dates: ReturnType<typeof crossing>, stays: ReturnType<typeof stay>[] = [], crossings: ReturnType<typeof crossing>[] = []) =>
  crossingDatesProblem(dates, trip, stays, crossings);

test("a crossing lies within the trip dates, the first and the last day included", () => {
  expect(problem(crossing("2026-07-04", "2026-07-05"))).toBeNull();
  expect(problem(crossing("2026-07-17", "2026-07-18"))).toBeNull();
  expect(problem(crossing("2026-07-04", "2026-07-04"))).toBeNull();
  expect(problem(crossing("2026-07-18", "2026-07-18"))).toBeNull();
  expect(problem(crossing("2026-07-03", "2026-07-04"))).toBe("crossing_outside_trip");
  expect(problem(crossing("2026-07-18", "2026-07-19"))).toBe("crossing_outside_trip");
});

test("a night belongs to one step only: no crossing in a night of a stay or of another crossing", () => {
  const stays = [stay("2026-07-05", "2026-07-09")];
  expect(problem(crossing("2026-07-04", "2026-07-06"), stays)).toBe("crossing_overlaps");
  expect(problem(crossing("2026-07-08", "2026-07-09"), stays)).toBe("crossing_overlaps");
  expect(problem(crossing("2026-07-04", "2026-07-18"), stays)).toBe("crossing_overlaps");
  // Touching: the day before the stay, and from the day it ends.
  expect(problem(crossing("2026-07-04", "2026-07-05"), stays)).toBeNull();
  expect(problem(crossing("2026-07-09", "2026-07-10"), stays)).toBeNull();

  const crossings = [crossing("2026-07-10", "2026-07-12")];
  expect(problem(crossing("2026-07-11", "2026-07-13"), [], crossings)).toBe("crossing_overlaps");
  expect(problem(crossing("2026-07-10", "2026-07-12"), [], crossings)).toBe("crossing_overlaps");
  expect(problem(crossing("2026-07-12", "2026-07-13"), [], crossings)).toBeNull();
});

test("a crossing within one day is fine on a day a stay starts or ends and between stays, not in the middle of a stay or a night boat", () => {
  const stays = [stay("2026-07-05", "2026-07-08"), stay("2026-07-10", "2026-07-12")];
  for (const day of ["2026-07-04", "2026-07-05", "2026-07-08", "2026-07-09", "2026-07-10", "2026-07-12"]) expect(problem(crossing(day, day), stays), day).toBeNull();
  for (const day of ["2026-07-06", "2026-07-07", "2026-07-11"]) expect(problem(crossing(day, day), stays), day).toBe("crossing_overlaps");
  expect(problem(crossing("2026-07-06", "2026-07-06"), [], [crossing("2026-07-05", "2026-07-07")])).toBe("crossing_overlaps");
  // Several on one day.
  expect(problem(crossing("2026-07-09", "2026-07-09"), stays, [crossing("2026-07-09", "2026-07-09")])).toBeNull();
});

test("a crossing outside the trip is reported as that, also when it overlaps too", () => {
  expect(problem(crossing("2026-07-03", "2026-07-07"), [stay("2026-07-05", "2026-07-08")])).toBe("crossing_outside_trip");
});

test("the same rule the other way round: no stay in a night on board or around a crossing", () => {
  const boat = [crossing("2026-07-05", "2026-07-07")];
  const ferry = [crossing("2026-07-06", "2026-07-06")];
  expect(stayDatesProblem(stay("2026-07-06", "2026-07-08"), trip, [], boat)).toBe("stay_overlaps_crossing");
  expect(stayDatesProblem(stay("2026-07-05", "2026-07-06"), trip, [], boat)).toBe("stay_overlaps_crossing");
  expect(stayDatesProblem(stay("2026-07-05", "2026-07-07"), trip, [], ferry)).toBe("stay_overlaps_crossing");
  expect(stayDatesProblem(stay("2026-07-07", "2026-07-08"), trip, [], boat)).toBeNull();
  expect(stayDatesProblem(stay("2026-07-04", "2026-07-05"), trip, [], boat)).toBeNull();
  expect(stayDatesProblem(stay("2026-07-06", "2026-07-08"), trip, [], ferry)).toBeNull();
  expect(stayDatesProblem(stay("2026-07-04", "2026-07-06"), trip, [], ferry)).toBeNull();
  // As before crossings first: outside the trip, then another stay.
  expect(stayDatesProblem(stay("2026-07-03", "2026-07-08"), trip, [], boat)).toBe("stay_outside_trip");
  expect(stayDatesProblem(stay("2026-07-04", "2026-07-08"), trip, [stay("2026-07-07", "2026-07-09")], boat)).toBe("stay_overlaps");
});

test("trip dates hold the crossings when each lies within them, the first and the last day included", () => {
  const crossings = [crossing("2026-07-04", "2026-07-05"), crossing("2026-07-17", "2026-07-18")];
  expect(tripHoldsCrossings(trip, crossings)).toBe(true);
  expect(tripHoldsCrossings({ ...trip, startDate: "2026-07-05" }, crossings)).toBe(false);
  expect(tripHoldsCrossings({ ...trip, endDate: "2026-07-17" }, crossings)).toBe(false);
  expect(tripHoldsCrossings({ startDate: "2026-08-01", endDate: "2026-08-01" }, [])).toBe(true);
});

test("crossings are in the order of the journey: by departure, then arrival date; within one day by departure time, without a time last, then as added", () => {
  const boat = (name: string, departureDate: string, arrivalDate: string, departureTime: string | null) => ({ name, from: "a harbour", departureDate, arrivalDate, departureTime });
  const added = [
    boat("back", "2026-07-17", "2026-07-18", "09:00"),
    boat("night", "2026-07-09", "2026-07-10", "08:00"),
    boat("no time", "2026-07-09", "2026-07-09", null),
    boat("no time either", "2026-07-09", "2026-07-09", null),
    boat("evening", "2026-07-09", "2026-07-09", "18:30"),
    boat("morning", "2026-07-09", "2026-07-09", "09:05"),
    boat("morning too", "2026-07-09", "2026-07-09", "09:05"),
    boat("there", "2026-07-04", "2026-07-05", null),
  ];
  expect(inJourneyOrder(added).map(({ name }) => name)).toEqual(["there", "morning", "morning too", "evening", "no time", "no time either", "night", "back"]);
});

test("stays and crossings are one journey, by start date, then end date: a crossing within one day comes after the stay that ends that day and before the one that starts", () => {
  const home = { ...stay("2026-07-05", "2026-07-09"), name: "first" };
  const next = { ...stay("2026-07-09", "2026-07-12"), name: "second" };
  const boat = (name: string, departureDate: string, arrivalDate: string, departureTime: string | null = null) => ({ name, from: "a harbour", departureDate, arrivalDate, departureTime });
  const crossings = [boat("back", "2026-07-12", "2026-07-13"), boat("later", "2026-07-09", "2026-07-09"), boat("earlier", "2026-07-09", "2026-07-09", "10:00"), boat("there", "2026-07-04", "2026-07-05")];
  expect(journey([next, home], crossings).map(({ name }) => name)).toEqual(["there", "first", "earlier", "later", "second", "back"]);
  expect(journey([next, home], []).map(({ name }) => name)).toEqual(["first", "second"]);
});
