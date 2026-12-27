import { expect, test } from "vitest";
import { crossingInput } from "./crossings.ts";

const place = (name: string, lat: number, lon: number) => ({ name, lat, lon, osm: null, address: null, mapsQuery: null });
const boat = {
  from: place("Kiel", 54.3233, 10.1394),
  to: place("Göteborg", 57.7089, 11.9746),
  departureDate: "2026-07-04",
  arrivalDate: "2026-07-05",
  departureTime: "18:45",
  arrivalTime: "09:15",
};
const refused = (field: string, reason: string) => ({ code: "validation_failed", field, reason });

test("a crossing with two harbours, dates and times is accepted, with what a stay's place has and nothing else from the body", () => {
  const found = { ...boat.from, name: " Kiel ", osm: { type: "W", id: 12 }, address: " Kai 1, Kiel ", mapsQuery: "Kiel, Kai 1", description: "x" };
  expect(crossingInput({ ...boat, from: found, id: "9", tripId: "1" })).toEqual({
    ...boat,
    from: { ...boat.from, osm: { type: "W", id: 12 }, address: "Kai 1, Kiel", mapsQuery: "Kiel, Kai 1" },
  });
});

test("either time may be left out, null or empty: not known", () => {
  for (const none of [undefined, null, ""]) {
    expect(crossingInput({ ...boat, departureTime: none })).toEqual({ ...boat, departureTime: null });
    expect(crossingInput({ ...boat, arrivalTime: none })).toEqual({ ...boat, arrivalTime: null });
  }
});

test.each(["departureTime", "arrivalTime"])("%s is a time of a day, written as 09:05", (field) => {
  for (const time of ["00:00", "09:05", "23:59"]) expect(crossingInput({ ...boat, [field]: time })).toMatchObject({ [field]: time });
  for (const time of ["24:00", "9:05", "09:60", "09:05:00", "0905", " 09:05", "09:05\n", "noon", 905, true, ["09:05"], {}]) expect(crossingInput({ ...boat, [field]: time }), String(time)).toEqual(refused(field, "invalid"));
});

test("an arrival time before the departure time on one date is accepted: the harbours can be in different time zones", () => {
  const ferry = { ...boat, arrivalDate: boat.departureDate, departureTime: "10:00", arrivalTime: "09:40" };
  expect(crossingInput(ferry)).toEqual(ferry);
});

test.each(["from", "to"])("what is wrong with the harbour %s names it", (side) => {
  const harbour = boat[side as "from" | "to"];
  for (const none of [undefined, null, "Kiel", [], {}, { ...harbour, lat: 91 }, { ...harbour, lon: "10" }]) expect(crossingInput({ ...boat, [side]: none })).toEqual({ code: "invalid_coordinates", field: side });
  const changed = (change: object) => crossingInput({ ...boat, [side]: { ...harbour, ...change } });
  expect(changed({ name: " " })).toEqual(refused(`${side}.name`, "required"));
  expect(changed({ name: "x".repeat(101) })).toEqual(refused(`${side}.name`, "too_long"));
  expect(changed({ osm: { type: "W" } })).toEqual(refused(`${side}.osm`, "invalid"));
  expect(changed({ address: "a\u0000b" })).toEqual(refused(`${side}.address`, "invalid_characters"));
  expect(changed({ mapsQuery: "Kiel" })).toEqual(refused(`${side}.mapsQuery`, "invalid"));
});

test.each(["departureDate", "arrivalDate"])("%s is a real calendar date, written as 2026-07-04", (field) => {
  for (const none of [undefined, ""]) expect(crossingInput({ ...boat, [field]: none })).toEqual(refused(field, "required"));
  for (const date of ["2026-02-30", "2026-7-4", "2026-07-04T00:00:00Z", 20260704, null]) expect(crossingInput({ ...boat, [field]: date })).toEqual(refused(field, "invalid"));
});

test("a crossing arrives on the departure date or later", () => {
  expect(crossingInput({ ...boat, arrivalDate: "2026-07-04" })).toMatchObject({ arrivalDate: "2026-07-04" });
  expect(crossingInput({ ...boat, arrivalDate: "2026-07-03" })).toEqual(refused("arrivalDate", "before_departure"));
});

test("what is wrong is reported in the order departure harbour, arrival harbour, dates, departure time, arrival time", () => {
  const wrong = { from: {}, to: {}, departureDate: "soon", arrivalDate: "later", departureTime: "x", arrivalTime: "y" };
  expect(crossingInput(wrong)).toEqual({ code: "invalid_coordinates", field: "from" });
  expect(crossingInput({ ...wrong, from: boat.from })).toEqual({ code: "invalid_coordinates", field: "to" });
  const harbours = { ...wrong, from: boat.from, to: boat.to };
  expect(crossingInput(harbours)).toEqual(refused("departureDate", "invalid"));
  expect(crossingInput({ ...harbours, departureDate: "2026-07-04" })).toEqual(refused("arrivalDate", "invalid"));
  expect(crossingInput({ ...harbours, departureDate: "2026-07-04", arrivalDate: "2026-07-03" })).toEqual(refused("arrivalDate", "before_departure"));
  expect(crossingInput({ ...harbours, departureDate: "2026-07-04", arrivalDate: "2026-07-05" })).toEqual(refused("departureTime", "invalid"));
  expect(crossingInput({ ...harbours, departureDate: "2026-07-04", arrivalDate: "2026-07-05", departureTime: "10:00" })).toEqual(refused("arrivalTime", "invalid"));
});
