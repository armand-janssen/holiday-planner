import { MAX_POIS_AT_ONCE } from "@holiday-planner/shared";
import { expect, test } from "vitest";
import { assignInput, poiInput } from "./pois.ts";

const museum = {
  place: { name: "Rijksmuseum", lat: 52.36, lon: 4.8852, osm: { type: "W", id: 29989787 }, address: "Museumstraat 1, 1071 XX Amsterdam", mapsQuery: "Rijksmuseum, Museumstraat 1, 1071 XX Amsterdam" },
  category: "museum",
  url: "https://www.rijksmuseum.nl/nl",
  notes: "Nachtwacht.\nOp maandag rustig.",
  source: "search",
  stayId: "12",
};
const refused = (field: string, reason: string) => ({ code: "validation_failed", field, reason });

test("a POI with a place, category, url, notes, source and stay is accepted, with its texts trimmed", () => {
  expect(poiInput({ ...museum, place: { ...museum.place, name: " Rijksmuseum " }, url: ` ${museum.url} `, notes: `  ${museum.notes}\n` })).toEqual(museum);
});

test("url, notes and stay are optional: left out, null or empty they are null", () => {
  const bare = { ...museum, url: null, notes: null, stayId: null };
  expect(poiInput({ place: museum.place, category: "museum", source: "search" })).toEqual(bare);
  expect(poiInput({ ...museum, url: null, notes: null, stayId: null })).toEqual(bare);
  expect(poiInput({ ...museum, url: "  ", notes: " \n ", stayId: null })).toEqual(bare);
});

test("what the body holds besides the POI's fields is left out", () => {
  expect(poiInput({ ...museum, id: "9", tripId: "1", day: "2026-07-04", place: { ...museum.place, description: "x" } })).toEqual(museum);
});

test("the place is an object with coordinates on earth and a name of 1 to 100 characters", () => {
  for (const place of [undefined, null, "Rijksmuseum", [], {}, { ...museum.place, lat: 91 }, { ...museum.place, lon: "4.8852" }, { name: "x", lat: 52.36 }]) {
    expect(poiInput({ ...museum, place })).toEqual({ code: "invalid_coordinates" });
  }
  expect(poiInput({ ...museum, place: { ...museum.place, name: " " } })).toEqual(refused("name", "required"));
  expect(poiInput({ ...museum, place: { ...museum.place, name: "x".repeat(100) } })).toMatchObject({ category: "museum" });
  expect(poiInput({ ...museum, place: { ...museum.place, name: "x".repeat(101) } })).toEqual(refused("name", "too_long"));
});

test("the place keeps the OpenStreetMap object it was found as; left out or null, it has none", () => {
  const clicked = { name: museum.place.name, lat: museum.place.lat, lon: museum.place.lon };
  const notFound = { ...clicked, osm: null, address: null, mapsQuery: null };
  expect(poiInput({ ...museum, place: clicked })).toEqual({ ...museum, place: notFound });
  expect(poiInput({ ...museum, place: { ...clicked, osm: null } })).toEqual({ ...museum, place: notFound });
  for (const osm of [{ id: 29989787 }, { type: "Q", id: 1 }, { type: "N", id: 0 }, "W29989787"]) {
    expect(poiInput({ ...museum, place: { ...museum.place, osm } })).toEqual(refused("osm", "invalid"));
  }
});

test("the category is one of the six", () => {
  for (const category of ["museum", "parking", "restaurant", "viewpoint", "shop", "other"]) {
    expect(poiInput({ ...museum, category })).toMatchObject({ category });
  }
  expect(poiInput({ ...museum, category: undefined })).toEqual(refused("category", "required"));
  for (const category of ["Museum", "winery", "", 1, null]) expect(poiInput({ ...museum, category })).toEqual(refused("category", "invalid"));
});

test("the source is search, map-click or coordinates", () => {
  for (const source of ["search", "map-click", "coordinates"]) expect(poiInput({ ...museum, source })).toMatchObject({ source });
  expect(poiInput({ ...museum, source: undefined })).toEqual(refused("source", "required"));
  for (const source of ["map_click", "drag", "", 1, null]) expect(poiInput({ ...museum, source })).toEqual(refused("source", "invalid"));
});

test.each(["https://example.com", "http://example.com/a?b=c#d", "HTTPS://EXAMPLE.COM", `https://example.com/${"x".repeat(480)}`])(
  "the url %s is kept as it was sent",
  (url) => {
    expect(url.length).toBeLessThanOrEqual(500);
    expect(poiInput({ ...museum, url })).toMatchObject({ url });
  },
);

test.each([
  "example.com",
  "www.example.com",
  "/museum",
  "//example.com",
  "javascript:alert(1)",
  "JAVASCRIPT:alert(1)",
  "java\tscript:alert(1)",
  "data:text/html,<script>alert(1)</script>",
  "ftp://example.com",
  "mailto:a@example.com",
  "http:example.com",
  "http://",
  "https://example.com/\u0000",
  "https://example.com/a\nb",
  1,
  true,
  {},
  ["https://example.com"],
])("the url %j is refused: only an absolute http or https address is a url", (url) => {
  expect(poiInput({ ...museum, url })).toEqual(refused("url", "invalid"));
});

test("a url is at most 500 characters and notes at most 2,000", () => {
  const url = (length: number) => `https://example.com/${"x".repeat(length - 20)}`;
  expect(poiInput({ ...museum, url: url(500) })).toMatchObject({ url: url(500) });
  expect(poiInput({ ...museum, url: url(501) })).toEqual(refused("url", "too_long"));
  expect(poiInput({ ...museum, notes: "n".repeat(2000) })).toMatchObject({ notes: "n".repeat(2000) });
  expect(poiInput({ ...museum, notes: "n".repeat(2001) })).toEqual(refused("notes", "too_long"));
});

test("notes are text with line breaks; a NUL character or something that is not text is refused", () => {
  expect(poiInput({ ...museum, notes: "<b>vet</b>\n\ttab" })).toMatchObject({ notes: "<b>vet</b>\n\ttab" });
  expect(poiInput({ ...museum, notes: "a\u0000b" })).toEqual(refused("notes", "invalid"));
  for (const notes of [1, true, {}, ["x"]]) expect(poiInput({ ...museum, notes })).toEqual(refused("notes", "invalid"));
});

test("the stay is the id of a stay, written the one way an id is written", () => {
  expect(poiInput({ ...museum, stayId: "7" })).toMatchObject({ stayId: "7" });
  for (const stayId of ["07", "0", "-1", "1.5", "abc", "", " 7", 7, true, {}, "1".repeat(19)]) {
    expect(poiInput({ ...museum, stayId })).toEqual(refused("stayId", "invalid"));
  }
});

test("what is wrong is reported in the order category, place, url, notes, stay, source", () => {
  const allWrong = { category: "winery", place: { lat: 91 }, url: "x", notes: 1, stayId: "x", source: "x" };
  expect(poiInput(allWrong)).toEqual(refused("category", "invalid"));
  expect(poiInput({ ...allWrong, category: "shop" })).toEqual({ code: "invalid_coordinates" });
  expect(poiInput({ ...allWrong, category: "shop", place: museum.place })).toEqual(refused("url", "invalid"));
  expect(poiInput({ ...allWrong, category: "shop", place: museum.place, url: "" })).toEqual(refused("notes", "invalid"));
  expect(poiInput({ ...allWrong, category: "shop", place: museum.place, url: "", notes: "" })).toEqual(refused("stayId", "invalid"));
  expect(poiInput({ ...allWrong, category: "shop", place: museum.place, url: "", notes: "", stayId: null })).toEqual(refused("source", "invalid"));
});

test("POIs to assign are a list of ids with the stay they go to, or null for no stay; what else the body holds is left out", () => {
  expect(assignInput({ poiIds: ["3", "12"], stayId: "7", day: "2026-07-05" })).toEqual({ poiIds: ["3", "12"], stayId: "7" });
  expect(assignInput({ poiIds: ["3"], stayId: null })).toEqual({ poiIds: ["3"], stayId: null });
});

test("a list of POIs to assign that is left out, empty, not a list of ids, or has one twice is refused", () => {
  expect(assignInput({ stayId: "7" })).toEqual(refused("poiIds", "required"));
  expect(assignInput({ poiIds: [], stayId: "7" })).toEqual(refused("poiIds", "required"));
  for (const poiIds of [null, "3", { 0: "3" }, [3], ["03"], ["3", null], ["-1"], ["3 or 1=1"], ["1".repeat(19)], [["3"]], ["3", "4", "3"]]) {
    expect(assignInput({ poiIds, stayId: "7" }), JSON.stringify(poiIds)).toEqual(refused("poiIds", "invalid"));
  }
});

test("at most 1,000 POIs are assigned in one request", () => {
  expect(MAX_POIS_AT_ONCE).toBe(1000);
  const ids = Array.from({ length: 1001 }, (_, index) => String(index + 1));
  expect(assignInput({ poiIds: ids.slice(1), stayId: null })).toEqual({ poiIds: ids.slice(1), stayId: null });
  expect(assignInput({ poiIds: ids, stayId: null })).toEqual(refused("poiIds", "too_many"));
});

test("the stay to assign to must be said: left out is not 'no stay'; anything but an id or null is refused", () => {
  expect(assignInput({ poiIds: ["3"] })).toEqual(refused("stayId", "required"));
  for (const stayId of ["", 7, "07", "x", ["7"], {}, false]) expect(assignInput({ poiIds: ["3"], stayId }), JSON.stringify(stayId)).toEqual(refused("stayId", "invalid"));
});
