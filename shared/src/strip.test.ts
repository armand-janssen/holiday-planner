import { afterEach, expect, test, vi } from "vitest";
import { deviceDate, todayOnStrip, tripStrip } from "./strip.ts";

const trip = { startDate: "2026-07-04", endDate: "2026-07-14" };
const stay = (id: string, arrivalDate: string, departureDate: string) => ({ id, arrivalDate, departureDate });

test("each stay is a segment from its arrival to its departure, as parts of the trip's nights, in date order; the gaps stay empty", () => {
  const first = stay("a", "2026-07-04", "2026-07-06");
  const second = stay("b", "2026-07-06", "2026-07-07");
  const third = stay("c", "2026-07-09", "2026-07-14");
  // Ten nights: the first stay has the first two, the second the third, a gap of two, then the last five.
  expect(tripStrip(trip, [third, first, second])).toEqual({
    nights: 10,
    planned: 8,
    segments: [
      { stay: first, start: 0, width: 0.2 },
      { stay: second, start: 0.2, width: 0.1 },
      { stay: third, start: 0.5, width: 0.5 },
    ],
  });
});

test("a trip without stays is the empty line", () => {
  expect(tripStrip(trip, [])).toEqual({ nights: 10, planned: 0, segments: [] });
  // A trip of one day has no nights: no segment, and nothing divided by them.
  expect(tripStrip({ startDate: "2026-07-04", endDate: "2026-07-04" }, [])).toEqual({ nights: 0, planned: 0, segments: [] });
});

test("a crossing with nights is a segment between the stays, its nights planned; one within a day has none", () => {
  // The trip of a night boat on day 1, the first stay on day 2, a ferry within one day and a night boat home.
  const boat = { departureDate: "2026-07-04", arrivalDate: "2026-07-05" };
  const ferry = { departureDate: "2026-07-09", arrivalDate: "2026-07-09" };
  const back = { departureDate: "2026-07-12", arrivalDate: "2026-07-14" };
  const only = stay("a", "2026-07-05", "2026-07-09");
  expect(tripStrip(trip, [only], [back, ferry, boat])).toEqual({
    nights: 10,
    planned: 7,
    segments: [
      { crossing: boat, start: 0, width: 0.1 },
      { stay: only, start: 0.1, width: 0.4 },
      { crossing: back, start: 0.8, width: 0.2 },
    ],
  });
  // A trip of one day with a ferry: no nights, nothing divided by them.
  const day = { startDate: "2026-07-09", endDate: "2026-07-09" };
  expect(tripStrip(day, [], [ferry])).toEqual({ nights: 0, planned: 0, segments: [] });
});

test("today is on the line at its date while the trip runs, from its first to its last day, and nowhere before or after", () => {
  expect(todayOnStrip(trip, "2026-07-04")).toBe(0);
  expect(todayOnStrip(trip, "2026-07-07")).toBe(0.3);
  expect(todayOnStrip(trip, "2026-07-14")).toBe(1);
  expect(todayOnStrip(trip, "2026-07-03")).toBeNull();
  expect(todayOnStrip(trip, "2026-07-15")).toBeNull();
  // Across a year's end.
  expect(todayOnStrip({ startDate: "2026-12-30", endDate: "2027-01-03" }, "2027-01-01")).toBe(0.5);
});

test("on the day of a trip of one day, today is at the line's start", () => {
  expect(todayOnStrip({ startDate: "2026-07-04", endDate: "2026-07-04" }, "2026-07-04")).toBe(0);
});

afterEach(() => {
  vi.unstubAllEnvs();
});

test.each(["Asia/Tokyo", "America/New_York"])("the device's date is the calendar date of its own clock in %s, also at the start and the end of a day, when UTC has another", (timeZone) => {
  vi.stubEnv("TZ", timeZone);
  expect(deviceDate(new Date(2026, 6, 4, 23, 59))).toBe("2026-07-04");
  expect(deviceDate(new Date(2026, 6, 4, 0, 1))).toBe("2026-07-04");
  expect(deviceDate(new Date(2026, 0, 1, 0, 1))).toBe("2026-01-01");
  expect(deviceDate(new Date(2025, 11, 31, 23, 59))).toBe("2025-12-31");
});
