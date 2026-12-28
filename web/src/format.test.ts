import { afterEach, expect, test, vi } from "vitest";
import { formatDate, formatDateRange, formatDifference, formatDistance, formatDuration, formatNumber } from "./format.ts";

afterEach(() => {
  vi.unstubAllEnvs();
});

test("formats a date for Dutch and for English", () => {
  const date = new Date("2026-07-04T00:00:00Z");
  expect(formatDate(date, "nl")).toBe("4 jul 2026");
  expect(formatDate(date, "en")).toBe("Jul 4, 2026");
});

test("a date is the same calendar day whatever the time zone of the machine", () => {
  // In Tokyo this moment is already 5 July, in New York the other one is still 3 July.
  vi.stubEnv("TZ", "Asia/Tokyo");
  expect(formatDate(new Date("2026-07-04T23:30:00Z"), "en")).toBe("Jul 4, 2026");
  vi.stubEnv("TZ", "America/New_York");
  expect(formatDate(new Date("2026-07-04T00:30:00Z"), "en")).toBe("Jul 4, 2026");
});

test("a date range is two dates with a dash between them, for Dutch and for English", () => {
  expect(formatDateRange("2026-07-05", "2026-07-08", "nl")).toBe("5 jul 2026 – 8 jul 2026");
  expect(formatDateRange("2026-07-05", "2026-07-08", "en")).toBe("Jul 5, 2026 – Jul 8, 2026");
});

test("formats a number for Dutch and for English", () => {
  expect(formatNumber(1234.5, "nl")).toBe("1.234,5");
  expect(formatNumber(1234.5, "en")).toBe("1,234.5");
});

test("a number with a fixed number of decimals is rounded to them, and keeps a zero", () => {
  expect(formatNumber(12, "nl", 1)).toBe("12,0");
  expect(formatNumber(12, "en", 1)).toBe("12.0");
  expect(formatNumber(1234.56, "nl", 1)).toBe("1.234,6");
  expect(formatNumber(0.04, "en", 1)).toBe("0.0");
  expect(formatNumber(0.05, "en", 1)).toBe("0.1");
});

test("a distance is shown in km with one decimal, for Dutch and for English", () => {
  expect(formatDistance(171032, "nl")).toBe("171,0 km");
  expect(formatDistance(171032, "en")).toBe("171.0 km");
  expect(formatDistance(1234560, "nl")).toBe("1.234,6 km");
  expect(formatDistance(1234560, "en")).toBe("1,234.6 km");
  expect(formatDistance(49, "en")).toBe("0.0 km");
  expect(formatDistance(50, "en")).toBe("0.1 km");
  expect(formatDistance(0, "nl")).toBe("0,0 km");
});

test("a duration is shown in hours and minutes, for Dutch and for English", () => {
  expect(formatDuration(6841, "en")).toBe("1 hr 54 min");
  expect(formatDuration(6841, "nl")).toBe("1 uur 54 min");
  expect(formatDuration(8894, "en")).toBe("2 hr 28 min");
  // A day and more stays hours.
  expect(formatDuration(100 * 3600 + 5 * 60, "nl")).toBe("100 uur 5 min");
});

test("a duration under an hour is minutes only, a whole hour keeps its 0 minutes, and seconds round to the nearest minute", () => {
  expect(formatDuration(45 * 60, "en")).toBe("45 min");
  expect(formatDuration(0, "nl")).toBe("0 min");
  expect(formatDuration(7200, "en")).toBe("2 hr 0 min");
  expect(formatDuration(29, "en")).toBe("0 min");
  expect(formatDuration(30, "en")).toBe("1 min");
  // 59 minutes and 31 seconds is an hour, not "0 hr 60 min".
  expect(formatDuration(3571, "nl")).toBe("1 uur 0 min");
});

test("a difference has its sign in front, and none when it is nothing once rounded, for Dutch and for English", () => {
  expect([12345, -12345, 0, -49].map((meters) => formatDifference(formatDistance, meters, "nl"))).toEqual(["+12,3 km", "−12,3 km", "0,0 km", "0,0 km"]);
  expect([5400, -300, 29, -29].map((seconds) => formatDifference(formatDuration, seconds, "nl"))).toEqual(["+1 uur 30 min", "−5 min", "0 min", "0 min"]);
  expect([formatDifference(formatDistance, -1234567, "en"), formatDifference(formatDuration, 5400, "en")]).toEqual(["−1,234.6 km", "+1 hr 30 min"]);
});
