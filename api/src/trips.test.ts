import { expect, test } from "vitest";
import { tripInput } from "./trips.ts";

const summer = { name: "Zomer", startDate: "2026-07-04", endDate: "2026-07-18", travelMode: "caravan" };
const refused = (field: string, reason: string) => ({ field, reason });

test("a trip with a name, two dates and a travel mode is accepted, with the name trimmed", () => {
  expect(tripInput({ ...summer, name: "  Zomer 2026 " })).toEqual({ ...summer, name: "Zomer 2026" });
});

test("what the body holds besides the trip's fields is left out", () => {
  expect(tripInput({ ...summer, ownerId: "1", id: "9" })).toEqual(summer);
});

test("the name has 1 to 100 characters and no control characters", () => {
  expect(tripInput({ ...summer, name: undefined })).toEqual(refused("name", "required"));
  expect(tripInput({ ...summer, name: 7 })).toEqual(refused("name", "required"));
  expect(tripInput({ ...summer, name: "   " })).toEqual(refused("name", "required"));
  expect(tripInput({ ...summer, name: "x".repeat(101) })).toEqual(refused("name", "too_long"));
  expect(tripInput({ ...summer, name: "a\u0000b" })).toEqual(refused("name", "invalid_characters"));
  expect(tripInput({ ...summer, name: "x".repeat(100) })).toMatchObject({ name: "x".repeat(100) });
  expect(tripInput({ ...summer, name: `<b>Zomer & "zo"</b> 🚐` })).toMatchObject({ name: `<b>Zomer & "zo"</b> 🚐` });
});

test.each(["startDate", "endDate"])("%s is a real calendar date, written as 2026-07-04", (field) => {
  expect(tripInput({ ...summer, [field]: undefined })).toEqual(refused(field, "required"));
  expect(tripInput({ ...summer, [field]: "" })).toEqual(refused(field, "required"));
  for (const value of ["2026-02-30", "2026-13-01", "2025-02-29", "2026-7-4", "04-07-2026", "2026-07-04T00:00:00Z", "0000-01-01", " 2026-07-04", 20260704, null]) {
    expect(tripInput({ ...summer, [field]: value })).toEqual(refused(field, "invalid"));
  }
});

test("a leap day is a real date", () => {
  expect(tripInput({ ...summer, startDate: "2028-02-29", endDate: "2028-03-01" })).toMatchObject({ startDate: "2028-02-29" });
});

test("the end date is on or after the start date: a one-day trip is allowed", () => {
  expect(tripInput({ ...summer, endDate: "2026-07-04" })).toMatchObject({ startDate: "2026-07-04", endDate: "2026-07-04" });
  expect(tripInput({ ...summer, endDate: "2026-07-03" })).toEqual(refused("endDate", "before_start"));
  expect(tripInput({ ...summer, startDate: "2026-12-31", endDate: "2027-01-01" })).toMatchObject({ endDate: "2027-01-01" });
});

test("the travel mode is car, caravan or camper", () => {
  for (const travelMode of ["car", "caravan", "camper"]) {
    expect(tripInput({ ...summer, travelMode })).toMatchObject({ travelMode });
  }
  expect(tripInput({ ...summer, travelMode: undefined })).toEqual(refused("travelMode", "required"));
  for (const travelMode of ["bike", "Car", "", 1, null]) {
    expect(tripInput({ ...summer, travelMode })).toEqual(refused("travelMode", "invalid"));
  }
});
