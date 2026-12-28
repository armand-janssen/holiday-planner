import type { StayOption } from "@holiday-planner/shared";
import { expect, test } from "vitest";
import { filtersInUse, foundOption, matches, noFilters, type Filters } from "./list-filter.ts";

const item = { place: { name: "Göteborg Museum", address: "Norra Hamngatan 12, Sverige" as string | null }, notes: "Open on Sunday.\nBring cash." as string | null, kind: "museum", stayId: "3" as string | null };
const found = (search: string, over: Partial<typeof item> = {}) => matches({ ...noFilters, search }, { ...item, ...over });
const named = (name: string) => ({ place: { name, address: null } });

test.each([
  ["", true],
  ["   ", true],
  ["museum", true],
  ["goteborg", true],
  ["GÖTEBORG", true],
  ["  teb  ", true],
  ["hamngatan 12", true],
  ["cash", true],
  // Every word, in any order and each in another part.
  ["sunday goteborg sverige", true],
  ["goteborg monday", false],
  // Signs are searched for as they are.
  ["12, sv", true],
  [".*", false],
])("%j is found in a name, an address or notes: %s", (search, expected) => {
  expect(found(search)).toBe(expected);
});

test("a word is not found across the end of the name and the start of the address", () => {
  expect(found("museumnorra")).toBe(false);
});

test.each([
  ["Tromsø", "tromso"],
  ["Ærø", "aero"],
  ["Weiße Straße", "weisse strasse"],
  ["Łódź", "lodz"],
  ["Ísafjörður", "isafjordur"],
  ["Þingvellir", "thingvellir"],
  ["Cœur", "coeur"],
  ["İzmir", "izmir"],
  // Composed and not; and the apostrophe that a phone types.
  ["Cafe\u0301", "café"],
  ["'t Strand", "’t strand"],
])("%s is found by %j, and the other way round", (name, search) => {
  expect(found(search, named(name))).toBe(true);
  expect(found(name, named(search))).toBe(true);
});

test("an item without an address or notes is searched by what it has", () => {
  const bare = { place: { name: "Brug", address: null }, notes: null };
  expect([found("brug", bare), found("null", bare), found("undefined", { ...bare, notes: undefined })]).toEqual([true, false, false]);
});

test.each<[Partial<Filters>, boolean]>([
  [{}, true],
  [{ kinds: ["museum"] }, true],
  [{ kinds: ["beach", "museum"] }, true],
  [{ kinds: ["beach"] }, false],
  [{ stay: "3" }, true],
  [{ stay: "4" }, false],
  [{ stay: "none" }, false],
  [{ search: "goteborg", kinds: ["museum"], stay: "3" }, true],
  [{ search: "oslo", kinds: ["museum"], stay: "3" }, false],
  [{ search: "goteborg", kinds: ["beach"], stay: "3" }, false],
  [{ search: "goteborg", kinds: ["museum"], stay: "4" }, false],
])("an item matches all of %j: %s", (filters, expected) => {
  expect(matches({ ...noFilters, ...filters }, item)).toBe(expected);
});

test("a POI without a stay matches only that choice", () => {
  const loose = { ...item, stayId: null };
  expect(["", "none", "3"].map((stay) => matches({ ...noFilters, stay }, loose))).toEqual([true, true, false]);
});

test("a choice that is gone from the trip no longer filters, and a list of fewer than 6 has no filters", () => {
  const chosen = { search: "a", kinds: ["museum", "beach"], stay: "3" };
  expect(filtersInUse(chosen, 6, ["museum", "beach"], ["3"])).toEqual(chosen);
  expect(filtersInUse(chosen, 6, ["beach"], ["4"])).toEqual({ search: "a", kinds: ["beach"], stay: "" });
  expect(filtersInUse({ ...chosen, stay: "none" }, 6, ["museum"], ["3"]).stay).toBe("none");
  // Without stays there is no choice of one.
  expect(filtersInUse({ ...chosen, stay: "none" }, 6, ["museum"]).stay).toBe("");
  expect(filtersInUse(chosen, 5, ["museum", "beach"], ["3"])).toEqual(noFilters);
});

const option = (name: string, address: string | null = null, notes: string | null = null, chosen = false): StayOption => ({ id: name, chosen, type: chosen ? "camping" : "hotel", place: { name, lat: 52, lon: 5, osm: null, address, mapsQuery: null }, priceCents: null, notes, url: null, availability: null });
// In the order they were added; the second one is chosen.
const options = [option("Bos en Meer", "Dorpsstraat 1"), option("De Berk", "Göteborg", "Pitch 12", true), option("Hotel Maas", "Maastricht", "Call Anna"), option("Maaszicht", "Roermond", "Pitch 7")];
const foundBy = (filters: Partial<Filters>) => foundOption({ ...noFilters, ...filters }, { type: "camping", options })?.place.name;

test.each([
  // By the chosen one, also when one added before it matches too.
  ["", "De Berk"],
  ["goteborg", "De Berk"],
  ["pitch", "De Berk"],
  ["e", "De Berk"],
  // By the name, the address and the note of another one.
  ["zicht", "Maaszicht"],
  ["DORPSSTRAAT", "Bos en Meer"],
  ["anna", "Hotel Maas"],
  // Of several the first one added.
  ["maas", "Hotel Maas"],
  // Every word in the same option, each in another part of it.
  ["7 maas roermond", "Maaszicht"],
  ["berk 12", "De Berk"],
  // Each word is in an option, but no option has both.
  ["berk maas", undefined],
  ["maastricht pitch", undefined],
  ["oslo", undefined],
])("a stay is found by %j through its option %s", (search, expected) => {
  expect(foundBy({ search })).toBe(expected);
});

test("a filter on type is about the chosen option, also for a stay found by another one", () => {
  expect([foundBy({ kinds: ["camping"] }), foundBy({ kinds: ["hotel"] })]).toEqual(["De Berk", undefined]);
  expect([foundBy({ search: "anna", kinds: ["camping"] }), foundBy({ search: "anna", kinds: ["hotel"] })]).toEqual(["Hotel Maas", undefined]);
});
