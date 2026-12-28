import { expect, test, vi } from "vitest";
import type { Db } from "./auth.ts";
import { optionInput, saveStay, stayInput } from "./stays.ts";

const berk = { type: "camping", place: { name: "De Berk", lat: 52.36, lon: 4.8852, osm: null, address: null, mapsQuery: null }, arrivalDate: "2026-07-08", departureDate: "2026-07-12", priceCents: null, notes: null, url: null, availability: null };
const refused = (field: string, reason: string) => ({ code: "validation_failed", field, reason });
const noCoordinates = { code: "invalid_coordinates" };

test("a stay with a type, a place and two dates is accepted, with the place's name trimmed", () => {
  expect(stayInput({ ...berk, place: { ...berk.place, name: "  De Berk " } })).toEqual(berk);
});

test("what the body holds besides the stay's fields is left out", () => {
  expect(stayInput({ ...berk, id: "9", tripId: "1", place: { ...berk.place, description: "x" } })).toEqual(berk);
});

test("the place keeps the OpenStreetMap object it was found as; left out, it has none", () => {
  const found = { ...berk.place, osm: { type: "W", id: 29989787 } };
  expect(stayInput({ ...berk, place: found })).toEqual({ ...berk, place: found });
  const clicked = { name: berk.place.name, lat: berk.place.lat, lon: berk.place.lon };
  expect(stayInput({ ...berk, place: clicked })).toEqual(berk);
  expect(stayInput({ ...berk, place: { ...berk.place, osm: { type: "W" } } })).toEqual(refused("osm", "invalid"));
});

test("the type is camping, hotel, bnb or other", () => {
  for (const type of ["camping", "hotel", "bnb", "other"]) expect(stayInput({ ...berk, type })).toMatchObject({ type });
  expect(stayInput({ ...berk, type: undefined })).toEqual(refused("type", "required"));
  for (const type of ["b&b", "Hotel", "tent", "", 1, null]) expect(stayInput({ ...berk, type })).toEqual(refused("type", "invalid"));
});

test("the place is an object with coordinates on earth and a name of 1 to 100 characters", () => {
  for (const place of [undefined, null, "De Berk", [], {}, { ...berk.place, lat: 91 }, { ...berk.place, lon: "4.8852" }, { name: "De Berk", lat: 52.36 }]) {
    expect(stayInput({ ...berk, place })).toEqual(noCoordinates);
  }
  expect(stayInput({ ...berk, place: { ...berk.place, name: " " } })).toEqual(refused("name", "required"));
  expect(stayInput({ ...berk, place: { ...berk.place, name: "x".repeat(101) } })).toEqual(refused("name", "too_long"));
  expect(stayInput({ ...berk, place: { ...berk.place, name: "a\u0000b" } })).toEqual(refused("name", "invalid_characters"));
});

test.each(["arrivalDate", "departureDate"])("%s is a real calendar date, written as 2026-07-04", (field) => {
  expect(stayInput({ ...berk, [field]: undefined })).toEqual(refused(field, "required"));
  expect(stayInput({ ...berk, [field]: "" })).toEqual(refused(field, "required"));
  // One date without the other.
  expect(stayInput({ ...berk, [field]: null })).toEqual(refused(field, "required"));
  for (const value of ["2026-02-30", "2026-13-01", "2026-7-4", "04-07-2026", "2026-07-04T00:00:00Z", " 2026-07-04", 20260704]) {
    expect(stayInput({ ...berk, [field]: value })).toEqual(refused(field, "invalid"));
  }
});

test("a stay is without dates only when both are null; the refusals keep their order", () => {
  const none = { arrivalDate: null, departureDate: null };
  expect(stayInput({ ...berk, ...none })).toMatchObject({ type: "camping", ...none });
  expect(stayInput({ ...berk, arrivalDate: undefined, departureDate: undefined })).toEqual(refused("arrivalDate", "required"));
  expect(stayInput({ ...berk, arrivalDate: null, departureDate: undefined })).toEqual(refused("arrivalDate", "required"));
  expect(stayInput({ ...berk, arrivalDate: undefined, departureDate: null })).toEqual(refused("arrivalDate", "required"));
  expect(stayInput({ ...berk, arrivalDate: "2026-02-30", departureDate: null })).toEqual(refused("arrivalDate", "invalid"));
  expect(stayInput({ ...berk, ...none, type: "tent" })).toEqual(refused("type", "invalid"));
  expect(stayInput({ ...berk, ...none, priceCents: -1 })).toEqual(refused("priceCents", "invalid"));
});

test("a stay is at least one night: the departure date is after the arrival date", () => {
  expect(stayInput({ ...berk, departureDate: "2026-07-09" })).toMatchObject({ departureDate: "2026-07-09" });
  expect(stayInput({ ...berk, arrivalDate: "2026-12-31", departureDate: "2027-01-01" })).toMatchObject({ departureDate: "2027-01-01" });
  expect(stayInput({ ...berk, departureDate: "2026-07-08" })).toEqual(refused("departureDate", "not_after_arrival"));
  expect(stayInput({ ...berk, departureDate: "2026-07-07" })).toEqual(refused("departureDate", "not_after_arrival"));
});

test("what is wrong is reported in the order type, place, arrival date, departure date", () => {
  const allWrong = { type: "tent", place: { lat: 91 }, arrivalDate: "soon", departureDate: "later" };
  expect(stayInput(allWrong)).toEqual(refused("type", "invalid"));
  expect(stayInput({ ...allWrong, type: "hotel" })).toEqual(noCoordinates);
  expect(stayInput({ ...allWrong, type: "hotel", place: { ...berk.place, name: "" } })).toEqual(refused("name", "required"));
  expect(stayInput({ ...allWrong, type: "hotel", place: berk.place })).toEqual(refused("arrivalDate", "invalid"));
  expect(stayInput({ ...allWrong, type: "hotel", place: berk.place, arrivalDate: "2026-07-08" })).toEqual(refused("departureDate", "invalid"));
});

test.each(["priceCents", "notes", "url", "availability"])("%s is optional: left out, null and empty all mean none", (field) => {
  for (const value of [undefined, null, ""]) expect(stayInput({ ...berk, [field]: value })).toEqual(berk);
});

test("the price is a whole number of cents from 0 to 9,999,999", () => {
  for (const priceCents of [0, 1, 123450, 9_999_999]) expect(stayInput({ ...berk, priceCents })).toEqual({ ...berk, priceCents });
  for (const priceCents of [-1, 10_000_000, 12.5, "1234", " ", true, false, [], {}, NaN, Infinity]) expect(stayInput({ ...berk, priceCents })).toEqual(refused("priceCents", "invalid"));
});

test("the notes and the url have the limits of a POI's, and are trimmed", () => {
  expect(stayInput({ ...berk, notes: "  Pitch 12\nCall first ", url: " https://example.com/book " })).toEqual({ ...berk, notes: "Pitch 12\nCall first", url: "https://example.com/book" });
  expect(stayInput({ ...berk, notes: "x".repeat(2000) })).toMatchObject({ notes: "x".repeat(2000) });
  expect(stayInput({ ...berk, notes: "x".repeat(2001) })).toEqual(refused("notes", "too_long"));
  for (const notes of ["a\u0000b", 5, {}]) expect(stayInput({ ...berk, notes })).toEqual(refused("notes", "invalid"));
  expect(stayInput({ ...berk, url: `https://${"x".repeat(493)}` })).toEqual(refused("url", "too_long"));
  for (const url of ["example.com", "javascript:alert(1)", "https://a\nb.nl", 5, {}]) expect(stayInput({ ...berk, url })).toEqual(refused("url", "invalid"));
});

test("the availability is asked, available, full or booked", () => {
  for (const availability of ["asked", "available", "full", "booked"]) expect(stayInput({ ...berk, availability })).toEqual({ ...berk, availability });
  for (const availability of ["Full", "vol", " full", 1, true, []]) expect(stayInput({ ...berk, availability })).toEqual(refused("availability", "invalid"));
});

test("after the dates, what is wrong is reported in the order price, notes, url, availability", () => {
  const allWrong = { ...berk, departureDate: "2026-07-08", priceCents: -1, notes: 5, url: "x", availability: "x" };
  expect(stayInput(allWrong)).toEqual(refused("departureDate", "not_after_arrival"));
  const dated = { ...allWrong, departureDate: "2026-07-12" };
  expect(stayInput(dated)).toEqual(refused("priceCents", "invalid"));
  expect(stayInput({ ...dated, priceCents: 1 })).toEqual(refused("notes", "invalid"));
  expect(stayInput({ ...dated, priceCents: 1, notes: "" })).toEqual(refused("url", "invalid"));
  expect(stayInput({ ...dated, priceCents: 1, notes: "", url: "" })).toEqual(refused("availability", "invalid"));
});

// A database whose trip has no stays, and that refuses the insert the way PostgreSQL does.
function databaseRefusing(error: unknown) {
  const query = vi.fn(async (sql: string) => {
    if (sql.includes("from trips")) return { rows: [{ startDate: "2026-07-04", endDate: "2026-07-18" }] };
    if (sql.includes("insert into stays")) throw error;
    return { rows: [] };
  });
  const release = vi.fn();
  return { query, release, db: { query, connect: async () => ({ query, release }) } as unknown as Db };
}

test("a stay that the database's own overlap rule refuses is an overlap, not a failure", async () => {
  const { db, query, release } = databaseRefusing(Object.assign(new Error("conflicting key value"), { constraint: "stays_no_overlap" }));
  expect(await saveStay(db, "5", berk as Parameters<typeof saveStay>[2])).toBe("stay_overlaps");
  expect(query.mock.calls.at(-1)?.[0]).toBe("rollback");
  expect(release).toHaveBeenCalledTimes(1);
});

test("anything else the database refuses is still a failure", async () => {
  const { db } = databaseRefusing(Object.assign(new Error("stay_options_on_earth"), { constraint: "stay_options_on_earth" }));
  await expect(saveStay(db, "5", berk as Parameters<typeof saveStay>[2])).rejects.toThrow("stay_options_on_earth");
});

test("an option is read as a stay is, without the dates: what is wrong is reported in the same order", () => {
  const { type, place } = berk;
  const option = { type, place, priceCents: 0, notes: "Pitch 12", url: "https://example.com", availability: "full" };
  expect(optionInput({ ...option, chosen: true, id: "9", arrivalDate: "soon", departureDate: "later" })).toEqual(option);
  expect(optionInput({ type, place })).toEqual({ type, place, priceCents: null, notes: null, url: null, availability: null });
  let body: Record<string, unknown> = { place: { lat: 91 }, priceCents: -1, notes: 5, url: "x", availability: "maybe" };
  for (const [field, right, refusal] of [
    ["type", type, refused("type", "required")],
    ["place", place, noCoordinates],
    ["priceCents", 0, refused("priceCents", "invalid")],
    ["notes", null, refused("notes", "invalid")],
    ["url", "", refused("url", "invalid")],
    ["availability", "asked", refused("availability", "invalid")],
  ] as const) {
    expect(optionInput(body), field).toEqual(refusal);
    body = { ...body, [field]: right };
  }
  expect(optionInput(body)).toMatchObject({ availability: "asked" });
});
