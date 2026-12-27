import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { FoundPlace } from "@holiday-planner/shared";
import { createGeocoder } from "./geocoding.ts";

// A Photon of the test's own: it answers what the test tells it to and keeps what it was asked.
let photon: Server;
let base: string;
let asked: string[];
let answer: (request: IncomingMessage, response: ServerResponse) => void;
const answerJson = (body: unknown, status = 200) => {
  answer = (_request, response) => response.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
};
beforeEach(() => {
  asked = [];
  photon = createServer((request, response) => {
    asked.push(request.url ?? "");
    answer(request, response);
  }).listen(0);
  base = `http://localhost:${(photon.address() as AddressInfo).port}/photon`;
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  photon.closeAllConnections();
  photon.close();
  vi.restoreAllMocks();
});

// As Photon answers, taken from its documentation and its public instance.
const museumstraat = {
  type: "Feature",
  properties: {
    osm_type: "W", osm_id: 219327099, osm_key: "highway", osm_value: "cycleway", type: "street",
    name: "Museumstraat", locality: "Museumkwartier", district: "Zuid", city: "Amsterdam",
    state: "Noord-Holland", country: "Nederland", postcode: "1071 XX", countrycode: "NL",
    extent: [4.8848593, 52.3602767, 4.885619, 52.3597146],
  },
  geometry: { type: "Point", coordinates: [4.8852392, 52.3599957] },
};
const house = {
  type: "Feature",
  properties: { street: "Olympischer Platz", housenumber: "3", postcode: "14053", city: "Berlin", country: "Germany" },
  geometry: { type: "Point", coordinates: [13.2395, 52.5146] },
};
const collection = (...features: unknown[]) => ({ type: "FeatureCollection", features });

test("search gives places in the app's own shape, with latitude and longitude the right way round", async () => {
  answerJson(collection(museumstraat, house));
  expect(await createGeocoder(base).search("museum")).toEqual([
    { name: "Museumstraat", description: "1071 XX Amsterdam, Noord-Holland, Nederland", lat: 52.3599957, lon: 4.8852392, osm: { type: "W", id: 219327099 }, address: "Museumstraat, 1071 XX Amsterdam, Nederland", mapsQuery: "Museumstraat, 1071 XX Amsterdam, Nederland" },
    // Without a name of its own, a place is named by its address. Without an OpenStreetMap object it has none.
    { name: "Olympischer Platz 3", description: "14053 Berlin, Germany", lat: 52.5146, lon: 13.2395, osm: null, address: "Olympischer Platz 3, 14053 Berlin, Germany", mapsQuery: null },
  ]);
});

/** The address and the text for Google Maps of the one place found with these properties. */
async function textsOf(properties: Record<string, unknown>) {
  answerJson(collection({ ...museumstraat, properties: { osm_type: "W", osm_id: 1, ...properties } }));
  const [place] = (await createGeocoder(base).search("x")) as FoundPlace[];
  return [place!.address, place!.mapsQuery];
}
const inAmsterdam = { postcode: "1071 XX", city: "Amsterdam", country: "Netherlands" };

test("a place found has its address, and the text to look it up by: its name and that address, saying nothing twice", async () => {
  expect(await textsOf({ name: "Rijksmuseum", street: "Museumstraat", housenumber: "1", ...inAmsterdam })).toEqual([
    "Museumstraat 1, 1071 XX Amsterdam, Netherlands",
    "Rijksmuseum, Museumstraat 1, 1071 XX Amsterdam, Netherlands",
  ]);
  // An address found by itself is its own name.
  expect(await textsOf({ street: "Museumstraat", housenumber: "1", ...inAmsterdam })).toEqual([
    "Museumstraat 1, 1071 XX Amsterdam, Netherlands",
    "Museumstraat 1, 1071 XX Amsterdam, Netherlands",
  ]);
  expect(await textsOf({ name: `Café "Zon" & 'Zee' #1`, city: "Köln" })).toEqual(["Köln", `Café "Zon" & 'Zee' #1, Köln`]);
});

test("without a known city there is an address as far as known, and no text to look the place up by", async () => {
  expect(await textsOf({ name: "Strandhuis", street: "Duinweg", country: "Netherlands" })).toEqual(["Duinweg, Netherlands", null]);
  expect(await textsOf({ name: "Strandhuis" })).toEqual([null, null]);
  // A village found as such is the town of its own address.
  expect(await textsOf({ name: "Bergen", type: "village", country: "Netherlands" })).toEqual(["Bergen, Netherlands", null]);
});

test("the address and the text to look a place up by are cut to 200 characters, without control characters", async () => {
  const [address, mapsQuery] = await textsOf({ name: "Mu\nseum", street: `A\u0000${"x".repeat(300)}`, ...inAmsterdam });
  expect(address).toBe(`A ${"x".repeat(198)}`);
  expect(mapsQuery).toBe(`Mu seum, A ${"x".repeat(189)}`);
});

test("a place found keeps its OpenStreetMap object only when Photon gives a node, way or relation with a positive whole id", async () => {
  const withObject = (osm_type: unknown, osm_id: unknown) => ({ ...museumstraat, properties: { ...museumstraat.properties, osm_type, osm_id } });
  answerJson(collection(withObject("N", 1), withObject("R", 2198573), withObject("X", 1), withObject("W", "29989787"), withObject("W", 0)));
  const found = (await createGeocoder(base).search("museum")) as { osm: unknown }[];
  expect(found.map((place) => place.osm)).toEqual([{ type: "N", id: 1 }, { type: "R", id: 2198573 }, null, null, null]);
});

test("search asks Photon under the configured address, with the query as one encoded parameter", async () => {
  answerJson(collection());
  const query = "../reverse?lat=1&lon=2#x @evil.test/é";
  expect(await createGeocoder(`${base}/`).search(query)).toEqual([]);
  expect(asked).toHaveLength(1);
  const url = new URL(asked[0]!, "http://photon");
  expect(url.pathname).toBe("/photon/api");
  expect(Object.fromEntries(url.searchParams)).toEqual({ q: query, limit: "5" });
});

test("the language is passed on only when Photon has it", async () => {
  answerJson(collection());
  const geocoder = createGeocoder(base);
  await geocoder.search("paris", "en");
  await geocoder.search("paris", "nl");
  await geocoder.reverse({ lat: 52.36, lon: 4.8852 }, "en");
  expect(asked.map((url) => new URL(url, "http://photon").searchParams.get("lang"))).toEqual(["en", null, "en"]);
});

test("search gives at most 5 places and leaves out what has no name or no location on earth", async () => {
  const nameless = { ...museumstraat, properties: { country: "Nederland" } };
  const nowhere = { ...museumstraat, geometry: { type: "Point", coordinates: [4.88, 152.36] } };
  const broken = { ...museumstraat, geometry: null };
  answerJson(collection(nameless, nowhere, broken, null, "x", ...Array.from({ length: 8 }, () => museumstraat)));
  const found = await createGeocoder(base).search("museum");
  expect(found).toHaveLength(5);
  expect(new Set((found as { name: string }[]).map((place) => place.name))).toEqual(new Set(["Museumstraat"]));
});

test("a name is cut to the 100 characters a place's name may have, without control characters", async () => {
  answerJson(collection({ ...museumstraat, properties: { name: `Mu\nseum${"x".repeat(200)}` } }));
  const [place] = (await createGeocoder(base).search("museum")) as { name: string }[];
  expect(place!.name).toBe(`Mu seum${"x".repeat(93)}`);
});

test.each([
  ["an error status", () => answerJson({ message: "secret detail" }, 500)],
  ["a refusal", () => answerJson({ lang: [{ message: "Language is not supported" }] }, 400)],
  ["an answer that is not JSON", () => (answer = (_request, response) => response.end("<html>"))],
  ["JSON without features", () => answerJson({ type: "FeatureCollection" })],
  ["JSON null", () => answerJson(null)],
  ["a dropped connection", () => (answer = (request) => request.socket.destroy())],
])("search is unavailable on %s, and a reverse lookup then finds nothing", async (_what, arrange) => {
  arrange();
  const geocoder = createGeocoder(base);
  expect(await geocoder.search("museum")).toBe("unavailable");
  expect(await geocoder.reverse({ lat: 52.36, lon: 4.8852 })).toBeNull();
});

test("search is unavailable when Photon does not answer in time", async () => {
  answer = () => {};
  const geocoder = createGeocoder(base, 100);
  const started = Date.now();
  expect(await geocoder.search("museum")).toBe("unavailable");
  expect(await geocoder.reverse({ lat: 52.36, lon: 4.8852 })).toBeNull();
  expect(Date.now() - started).toBeLessThan(2000);
});

test("search is unavailable when Photon stops halfway its answer", async () => {
  answer = (_request, response) => void response.writeHead(200, { "content-type": "application/json" }).write('{"features":[');
  expect(await createGeocoder(base, 100).search("museum")).toBe("unavailable");
});

test("a configured address that is no address makes search unavailable, not the API fail", async () => {
  expect(await createGeocoder("not a url").search("museum")).toBe("unavailable");
});

test("Photon is given 5 seconds unless told otherwise", async () => {
  const timeout = vi.spyOn(AbortSignal, "timeout");
  answerJson(collection());
  await createGeocoder(base).search("museum");
  expect(timeout).toHaveBeenCalledExactlyOnceWith(5000);
});

test("a reverse lookup gives the address at the spot: the nearest place's name and its city", async () => {
  answerJson(collection(museumstraat, house));
  expect(await createGeocoder(base).reverse({ lat: 52.36, lon: 4.8852 })).toEqual({ name: "Museumstraat, Amsterdam", address: "Museumstraat, 1071 XX Amsterdam, Nederland" });
  const url = new URL(asked[0]!, "http://photon");
  expect(url.pathname).toBe("/photon/reverse");
  expect(Object.fromEntries(url.searchParams)).toEqual({ lat: "52.36", lon: "4.8852", limit: "1" });
});

test("a suggested name is cut to the 100 characters a place's name may have", async () => {
  answerJson(collection({ ...museumstraat, properties: { name: "x".repeat(95), city: "Amsterdam" } }));
  expect(await createGeocoder(base).reverse({ lat: 52.36, lon: 4.8852 })).toEqual({ name: `${"x".repeat(95)}, Ams`, address: "Amsterdam" });
});

test("a reverse lookup of a city itself does not name the city twice, and finds nothing where nothing is", async () => {
  answerJson(collection({ ...museumstraat, properties: { name: "Amsterdam", city: "Amsterdam" } }));
  expect(await createGeocoder(base).reverse({ lat: 52.37, lon: 4.89 })).toEqual({ name: "Amsterdam", address: "Amsterdam" });
  answerJson(collection());
  expect(await createGeocoder(base).reverse({ lat: 0, lon: 0 })).toBeNull();
});

test("the town at a spot is the nearest place's city, asked in English within its own time limit", async () => {
  answerJson(collection(museumstraat));
  const timeout = vi.spyOn(AbortSignal, "timeout");
  expect(await createGeocoder(base).town({ lat: 52.36, lon: 4.8852 }, 1500)).toBe("Amsterdam");
  expect(timeout).toHaveBeenCalledExactlyOnceWith(1500);
  const url = new URL(asked[0]!, "http://photon");
  expect(url.pathname).toBe("/photon/reverse");
  expect(Object.fromEntries(url.searchParams)).toEqual({ lat: "52.36", lon: "4.8852", limit: "1", lang: "en" });
});

test("no town where the place has no city, nothing is, or Photon fails or is slow", async () => {
  answerJson(collection({ ...museumstraat, properties: { name: "Duinweg" } }));
  expect(await createGeocoder(base).town({ lat: 52.37, lon: 4.53 }, 1000)).toBeNull();
  answerJson(collection());
  expect(await createGeocoder(base).town({ lat: 0, lon: 0 }, 1000)).toBeNull();
  answerJson({ error: "oops" }, 500);
  expect(await createGeocoder(base).town({ lat: 52.36, lon: 4.8852 }, 1000)).toBeNull();
  answer = () => {};
  const started = Date.now();
  expect(await createGeocoder(base).town({ lat: 52.36, lon: 4.8852 }, 100)).toBeNull();
  expect(Date.now() - started).toBeLessThan(2000);
});

test("a spot whose nearest place is itself a town without a city of its own has that town", async () => {
  const village = (type: string, extra: Record<string, unknown> = {}) =>
    collection({ ...museumstraat, properties: { osm_type: "N", osm_id: 1, osm_key: "place", osm_value: type, type, name: "Bergen", country: "Nederland", ...extra } });
  for (const kind of ["city", "town", "village"]) {
    answerJson(village(kind));
    expect(await createGeocoder(base).town({ lat: 52.67, lon: 4.7 }, 1000), kind).toBe("Bergen");
  }
  // A street or a hamlet is no town.
  answerJson(village("street", { osm_key: "highway" }));
  expect(await createGeocoder(base).town({ lat: 52.67, lon: 4.7 }, 1000)).toBeNull();
  answerJson(village("hamlet"));
  expect(await createGeocoder(base).town({ lat: 52.67, lon: 4.7 }, 1000)).toBeNull();
});
