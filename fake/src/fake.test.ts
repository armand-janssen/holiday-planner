import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, expect, test } from "vitest";
import { createFake } from "./fake.ts";

let server: Server;
let base: string;
beforeEach(() => {
  server = createServer(createFake()).listen(0);
  base = `http://localhost:${(server.address() as AddressInfo).port}`;
});
afterEach(() => {
  server.closeAllConnections();
  server.close();
});

const status = async (path: string) => (await fetch(base + path)).status;
const counts = async () => (await fetch(`${base}/control/requests`)).json();
const setBehaviour = (service: string, body: unknown) =>
  fetch(`${base}/control/behaviour/${service}`, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });

test("the tile URL answers with a PNG image", async () => {
  const response = await fetch(`${base}/tiles/5/16/10.png`);
  expect(response.status).toBe(200);
  expect(response.headers.get("content-type")).toBe("image/png");
  const bytes = new Uint8Array(await response.arrayBuffer());
  expect([...bytes.slice(0, 8)]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
});

test("every tile gets the same image", async () => {
  const one = await (await fetch(`${base}/tiles/5/16/10.png`)).arrayBuffer();
  const other = await (await fetch(`${base}/tiles/9/1/2.png`)).arrayBuffer();
  expect(Buffer.from(one).equals(Buffer.from(other))).toBe(true);
});

const directions = (coordinates: unknown, headers: Record<string, string> = { authorization: "a-key" }) =>
  fetch(`${base}/ors/v2/directions/driving-car/geojson`, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify({ coordinates, instructions: false }),
  });

test("OpenRouteService's directions answer a route between the two points as GeoJSON: metres, seconds and [lon, lat]", async () => {
  const response = await directions([[4.8852, 52.36], [5.691, 50.8514]]);
  expect(response.status).toBe(200);
  // A straight line through its middle; 100 km for every degree, at 90 km/h.
  expect(await response.json()).toEqual({
    type: "FeatureCollection",
    bbox: [4.8852, 50.8514, 5.691, 52.36],
    features: [
      {
        type: "Feature",
        bbox: [4.8852, 50.8514, 5.691, 52.36],
        properties: { way_points: [0, 2], summary: { distance: 171032, duration: 6841.28 } },
        geometry: { type: "LineString", coordinates: [[4.8852, 52.36], [5.2881, 51.6057], [5.691, 50.8514]] },
      },
    ],
    metadata: { attribution: "openrouteservice.org | OpenStreetMap contributors", service: "routing" },
  });
  expect(await counts()).toMatchObject({ ors: 1 });
});

test("OpenRouteService's directions refuse a request without a key, and one without two points", async () => {
  expect((await directions([[4.8852, 52.36], [5.691, 50.8514]], {})).status).toBe(403);
  for (const coordinates of [undefined, [[4.8852, 52.36]], [[4.8852, 52.36], [5.691, "x"]], [[4.8852, 52.36], [5.691, 50.8514], [6, 51]]]) {
    const refused = await directions(coordinates);
    expect(refused.status).toBe(400);
    expect(await refused.json()).toMatchObject({ error: { code: 2003 } });
  }
});

test("other OpenRouteService paths answer that no fixed answer exists yet", async () => {
  const response = await fetch(`${base}/ors/v2/directions/driving-car`);
  expect(response.status).toBe(501);
  expect(await response.json()).toEqual({ code: "no_fixed_answer" });
});

const names = async (path: string) => {
  const response = await fetch(base + path);
  expect(response.status).toBe(200);
  const body = (await response.json()) as { type: string; features: { properties: { name: string } }[] };
  expect(body.type).toBe("FeatureCollection");
  return body.features.map((feature) => feature.properties.name);
};

test("Photon's search answers the fixed places whose name has the search term, as GeoJSON with [lon, lat]", async () => {
  const response = await fetch(`${base}/photon/api?q=museumstr&limit=5`);
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({
    type: "FeatureCollection",
    features: [
      {
        type: "Feature",
        properties: {
          osm_type: "W", osm_id: 219327099, osm_key: "highway", osm_value: "cycleway", type: "street",
          name: "Museumstraat", locality: "Museumkwartier", district: "Zuid", city: "Amsterdam",
          state: "Noord-Holland", country: "Nederland", postcode: "1071 XX", countrycode: "NL",
          extent: [4.8848593, 52.3602767, 4.885619, 52.3597146],
        },
        geometry: { type: "Point", coordinates: [4.8852392, 52.3599957] },
      },
    ],
  });
  expect(await names("/photon/api?q=MUSEUM")).toEqual(["Museumstraat", "Museumsinsel"]);
  expect(await names("/photon/api?q=museum&limit=1")).toEqual(["Museumstraat"]);
  expect(await names("/photon/api?q=zzzz")).toEqual([]);
  // A word of the name starts with the term, as in Photon: "museum" is not the end of "Rijksmuseum".
  expect(await names("/photon/api?q=rijks")).toEqual(["Rijksmuseum"]);
  expect(await names("/photon/api?q=straat")).toEqual([]);
});

test("Photon gives the Rijksmuseum as the OpenStreetMap way it is", async () => {
  const body = (await (await fetch(`${base}/photon/api?q=rijksmuseum`)).json()) as { features: { properties: Record<string, unknown> }[] };
  expect(body.features[0]!.properties).toMatchObject({ osm_type: "W", osm_id: 29989787, osm_key: "tourism", osm_value: "museum" });
});

const lookup = async (ids: string, extratags = "&extratags=1") => {
  const response = await fetch(`${base}/nominatim/lookup?osm_ids=${ids}${extratags}&format=json`);
  return { status: response.status, body: (await response.json()) as { extratags?: Record<string, string> }[] };
};

test("Nominatim's lookup answers the Rijksmuseum with all its tags, the campsite without a Wikidata item, and nothing for any other object", async () => {
  const museum = await lookup("W29989787");
  expect(museum.status).toBe(200);
  expect(museum.body).toMatchObject([
    { osm_type: "way", osm_id: 29989787, extratags: { website: "https://www.rijksmuseum.nl/nl", opening_hours: "Mo-Su 09:00-17:00", wikidata: "Q190804" } },
  ]);
  const camping = await lookup("N1000000001");
  expect(camping.body[0]!.extratags).toEqual({ website: "https://camping-de-berk.example", opening_hours: "Apr-Oct: Mo-Su 08:00-22:00" });
  expect(await lookup("N42")).toEqual({ status: 200, body: [] });
  expect((await lookup("W29989787", "")).body[0]).not.toHaveProperty("extratags");
  expect(await status("/nominatim/search?q=x")).toBe(404);
});

test("Nominatim's lookup fails for R500 with an error and never answers for R504", async () => {
  expect(await status("/nominatim/lookup?osm_ids=R500&extratags=1&format=json")).toBe(500);
  await expect(fetch(`${base}/nominatim/lookup?osm_ids=R504`, { signal: AbortSignal.timeout(300) })).rejects.toThrow();
  expect(await counts()).toMatchObject({ nominatim: 2 });
});

test("Wikidata answers the Rijksmuseum's descriptions in the languages asked and its official website; any other item is missing", async () => {
  const response = await fetch(`${base}/wikidata/w/api.php?action=wbgetentities&ids=Q190804&props=descriptions&languages=nl|en&format=json`);
  const { entities } = (await response.json()) as { entities: Record<string, { descriptions?: Record<string, unknown>; missing?: string }> };
  expect(Object.keys(entities.Q190804!.descriptions!)).toEqual(["nl", "en"]);
  expect(entities.Q190804!.descriptions!.en).toEqual({ language: "en", value: "national museum of art and history in Amsterdam, Netherlands" });
  const claims = (await (await fetch(`${base}/wikidata/w/api.php?action=wbgetclaims&entity=Q190804&property=P856&format=json`)).json()) as { claims: unknown };
  expect(claims.claims).toMatchObject({ P856: [{ mainsnak: { datavalue: { value: "https://www.rijksmuseum.nl/" } } }] });
  expect(await status("/wikidata/w/api.php?action=wbgetentities&ids=Q500")).toBe(500);
  expect(await status("/wikidata/w/api.php?action=wbgetclaims&entity=Q500")).toBe(500);
  expect((await lookup("N1000000002")).body[0]!.extratags).toEqual({ opening_hours: "Tu-Sa 12:00-22:00", wikidata: "Q500" });
  const other = (await (await fetch(`${base}/wikidata/w/api.php?action=wbgetentities&ids=Q1`)).json()) as { entities: Record<string, unknown> };
  expect(other.entities).toEqual({ Q1: { id: "Q1", missing: "" } });
  expect(await status("/wikidata/w/index.php")).toBe(404);
});

test("Photon's reverse lookup answers the fixed place near the spot, and nothing where none is near", async () => {
  expect(await names("/photon/reverse?lat=52.37&lon=4.89")).toEqual(["Museumstraat", "Rijksmuseum"]);
  expect(await names("/photon/reverse?lat=52.37&lon=4.89&limit=1")).toEqual(["Museumstraat"]);
  expect(await names("/photon/reverse?lat=52.52&lon=13.4&lang=en")).toEqual(["Museumsinsel"]);
  expect(await names("/photon/reverse?lat=50&lon=2.8")).toEqual([]);
});

test("Photon refuses a language it does not have, a search without a term and an unknown path", async () => {
  const refused = await fetch(`${base}/photon/api?q=museum&lang=nl`);
  expect(refused.status).toBe(400);
  expect(await refused.json()).toEqual({
    lang: [{ message: "Language is not supported. Supported are: default, de, en, fr", args: {}, value: "nl" }],
  });
  expect(await status("/photon/api?q=museum&lang=en")).toBe(200);
  expect(await status("/photon/api")).toBe(400);
  expect(await status("/photon/reverse?lat=52.37")).toBe(400);
  expect(await status("/photon/other")).toBe(404);
});

test("requests are counted per service", async () => {
  expect(await counts()).toEqual({ ors: 0, photon: 0, tiles: 0, nominatim: 0, wikidata: 0, commons: 0, media: 0, elsewhere: 0, pixabay: 0, "pixabay-cdn": 0 });
  await status("/tiles/1/1/1.png");
  await status("/tiles/1/1/2.png");
  await status("/photon/api?q=paris");
  expect(await counts()).toEqual({ ors: 0, photon: 1, tiles: 2, nominatim: 0, wikidata: 0, commons: 0, media: 0, elsewhere: 0, pixabay: 0, "pixabay-cdn": 0 });
});

test("a service set to HTTP 429 keeps answering 429, the others stay normal", async () => {
  expect((await setBehaviour("ors", { behaviour: "http_429" })).status).toBe(204);
  expect(await status("/ors/v2/directions/driving-car")).toBe(429);
  expect(await status("/ors/v2/directions/driving-car")).toBe(429);
  expect(await status("/tiles/1/1/1.png")).toBe(200);
});

test("HTTP 429 for the next N requests is followed by the normal answer", async () => {
  await setBehaviour("tiles", { behaviour: "http_429", requests: 2 });
  expect(await status("/tiles/1/1/1.png")).toBe(429);
  expect(await status("/tiles/1/1/1.png")).toBe(429);
  expect(await status("/tiles/1/1/1.png")).toBe(200);
  expect(await status("/tiles/1/1/1.png")).toBe(200);
});

test("a service can be set to HTTP 403 and to an error", async () => {
  await setBehaviour("ors", { behaviour: "http_403" });
  expect(await status("/ors/v2/matrix/driving-car")).toBe(403);
  await setBehaviour("ors", { behaviour: "error" });
  expect(await status("/ors/v2/matrix/driving-car")).toBe(500);
});

test("a service set to no answer receives the request but never answers", async () => {
  await setBehaviour("photon", { behaviour: "no_answer" });
  await expect(
    fetch(`${base}/photon/api?q=paris`, { signal: AbortSignal.timeout(300) }),
  ).rejects.toThrow();
  expect(await counts()).toMatchObject({ photon: 1 });
});

test("a service set to no route answers like OpenRouteService when no route exists", async () => {
  await setBehaviour("ors", { behaviour: "no_route" });
  const response = await fetch(`${base}/ors/v2/directions/driving-car`);
  expect(response.status).toBe(404);
  expect(await response.json()).toMatchObject({ error: { code: 2009 } });
});

test("setting a service back to normal restores its answer", async () => {
  await setBehaviour("tiles", { behaviour: "error" });
  await setBehaviour("tiles", { behaviour: "normal" });
  expect(await status("/tiles/1/1/1.png")).toBe(200);
});

test("reset restores normal behaviour and sets the request counts to zero", async () => {
  await setBehaviour("tiles", { behaviour: "http_403" });
  await status("/tiles/1/1/1.png");
  expect((await fetch(`${base}/control/reset`, { method: "POST" })).status).toBe(204);
  expect(await counts()).toEqual({ ors: 0, photon: 0, tiles: 0, nominatim: 0, wikidata: 0, commons: 0, media: 0, elsewhere: 0, pixabay: 0, "pixabay-cdn": 0 });
  expect(await status("/tiles/1/1/1.png")).toBe(200);
});

test("an unknown behaviour, request number or service is refused", async () => {
  expect((await setBehaviour("ors", { behaviour: "explode" })).status).toBe(400);
  expect((await setBehaviour("ors", { behaviour: "http_429", requests: 0 })).status).toBe(400);
  expect((await setBehaviour("ors", { behaviour: "error", requests: 2 })).status).toBe(400);
  expect((await setBehaviour("ors", "not an object")).status).toBe(400);
  expect((await setBehaviour("maps", { behaviour: "normal" })).status).toBe(404);
  expect(await status("/ors/v2/directions/driving-car")).toBe(501);
});

test("an unknown path answers 404 and is not counted", async () => {
  expect(await status("/nope")).toBe(404);
  expect(await counts()).toEqual({ ors: 0, photon: 0, tiles: 0, nominatim: 0, wikidata: 0, commons: 0, media: 0, elsewhere: 0, pixabay: 0, "pixabay-cdn": 0 });
});

test("setting a behaviour with a body that is not JSON is refused", async () => {
  const response = await fetch(`${base}/control/behaviour/ors`, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: "{",
  });
  expect(response.status).toBe(400);
  expect(await response.json()).toEqual({ code: "invalid_request" });
  expect(await status("/ors/v2/directions/driving-car")).toBe(501);
});

const matrix = (body: unknown, profile = "driving-car", headers: Record<string, string> = { authorization: "a-key" }) =>
  fetch(`${base}/ors/v2/matrix/${profile}`, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });
const fromAmsterdam = { locations: [[4.8852, 52.36], [4.8852, 52.37], [4.8852, 52.34]], sources: [0], destinations: [1, 2], metrics: ["distance", "duration"] };

test("OpenRouteService's matrix answers a row per source with the distance and duration to every destination", async () => {
  const response = await matrix(fromAmsterdam);
  expect(response.status).toBe(200);
  // 100 km for every degree at 90 km/h, as the directions; a destination south of its source takes twice as long.
  expect(await response.json()).toEqual({
    durations: [[40, 160]],
    distances: [[1000, 2000]],
    destinations: [{ location: [4.8852, 52.37], snapped_distance: 0 }, { location: [4.8852, 52.34], snapped_distance: 0 }],
    sources: [{ location: [4.8852, 52.36], snapped_distance: 0 }],
    metadata: { attribution: "openrouteservice.org | OpenStreetMap contributors", service: "matrix" },
  });
  expect(await counts()).toMatchObject({ ors: 1 });
});

test("OpenRouteService's matrix is slower by bike and slowest on foot, over the same distance", async () => {
  const bike = (await (await matrix(fromAmsterdam, "cycling-regular")).json()) as { durations: number[][]; distances: number[][] };
  expect(bike).toMatchObject({ durations: [[200, 800]], distances: [[1000, 2000]] });
  expect(await (await matrix(fromAmsterdam, "foot-walking")).json()).toMatchObject({ durations: [[800, 3200]], distances: [[1000, 2000]] });
});

test("OpenRouteService's matrix takes the indices as text too, and all locations when none are named", async () => {
  expect(await (await matrix({ ...fromAmsterdam, sources: ["0"], destinations: ["2"] })).json()).toMatchObject({ distances: [[2000]] });
  const all = (await (await matrix({ locations: fromAmsterdam.locations, metrics: ["distance"] })).json()) as Record<string, unknown>;
  expect(all.distances).toEqual([[0, 1000, 2000], [1000, 0, 3000], [2000, 3000, 0]]);
  // Only the metrics asked for; the duration alone when none is.
  expect(all).not.toHaveProperty("durations");
  const neither = (await (await matrix({ locations: fromAmsterdam.locations })).json()) as Record<string, unknown>;
  expect(neither).toHaveProperty("durations");
  expect(neither).not.toHaveProperty("distances");
});

test("OpenRouteService's matrix refuses a request without a key, without usable locations, or with an index it does not have", async () => {
  expect((await matrix(fromAmsterdam, "driving-car", {})).status).toBe(403);
  for (const body of [{}, { locations: [[4.8852, 52.36]] }, { locations: [[4.8852, 52.36], [4.8852, "x"]] }, { ...fromAmsterdam, destinations: [3] }, { ...fromAmsterdam, sources: ["x"] }]) {
    const refused = await matrix(body);
    expect(refused.status).toBe(400);
    expect(await refused.json()).toMatchObject({ error: { code: 6003 } });
  }
});

test("a service set to no route answers a matrix as OpenRouteService does: a success in which every pair is null", async () => {
  await setBehaviour("ors", { behaviour: "no_route" });
  const response = await matrix(fromAmsterdam);
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({ durations: [[null, null]], distances: [[null, null]] });
});

const isochrone = (body: unknown, profile = "driving-car", headers: Record<string, string> = { authorization: "a-key" }) =>
  fetch(`${base}/ors/v2/isochrones/${profile}`, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });

test("OpenRouteService's isochrone answers a diamond around the location as a GeoJSON polygon of [lon, lat]: 100 km a degree, at the matrix's speed", async () => {
  const response = await isochrone({ locations: [[7, 52]], range: [600] }, "cycling-regular");
  expect(response.status).toBe(200);
  // 10 minutes at 18 km/h: 3 km, 0.03 degrees.
  expect(await response.json()).toEqual({
    type: "FeatureCollection",
    bbox: [6.97, 51.97, 7.03, 52.03],
    features: [
      {
        type: "Feature",
        properties: { group_index: 0, value: 600, center: [7, 52] },
        geometry: { type: "Polygon", coordinates: [[[7.03, 52], [7, 52.03], [6.97, 52], [7, 51.97], [7.03, 52]]] },
      },
    ],
    metadata: { attribution: "openrouteservice.org | OpenStreetMap contributors", service: "isochrones" },
  });
});

test("OpenRouteService's isochrone is larger for more minutes and a faster profile", async () => {
  const reach = async (profile: string, seconds: number) =>
    ((await (await isochrone({ locations: [[7, 52]], range: [seconds] }, profile)).json()) as { features: { geometry: { coordinates: number[][][] } }[] }).features[0]!.geometry.coordinates[0]![0]![0]! - 7;
  expect(await reach("foot-walking", 1200)).toBeCloseTo(0.015);
  expect(await reach("foot-walking", 2400)).toBeCloseTo(0.03);
  expect(await reach("driving-car", 1200)).toBeCloseTo(0.3);
});

test("OpenRouteService's isochrone refuses a request without a key, or without one location and one range", async () => {
  expect((await isochrone({ locations: [[7, 52]], range: [600] }, "driving-car", {})).status).toBe(403);
  for (const body of [{ range: [600] }, { locations: [[7, 52]] }, { locations: [[7, 52], [8, 52]], range: [600] }, { locations: [[7, 52]], range: ["600"] }]) {
    const refused = await isochrone(body);
    expect(refused.status).toBe(400);
    expect(await refused.json()).toMatchObject({ error: { code: 3002 } });
  }
});

test("a service set to no route answers an isochrone as OpenRouteService does for a location with no road near it, and counts it", async () => {
  await setBehaviour("ors", { behaviour: "no_route" });
  const response = await isochrone({ locations: [[7, 52]], range: [600] });
  expect(response.status).toBe(500);
  expect(await response.json()).toEqual({ error: { code: 3099, message: "The closest node is null." } });
  expect(await counts()).toMatchObject({ ors: 1 });
});

test("Wikidata gives the picture (P18) of the Rijksmuseum and of the items whose picture the API must not store", async () => {
  const claims = async (entity: string) =>
    ((await (await fetch(`${base}/wikidata/w/api.php?action=wbgetclaims&entity=${entity}&property=P18&format=json`)).json()) as { claims: Record<string, { mainsnak: { datavalue: { value: string } } }[]> }).claims;
  expect((await claims("Q190804")).P18![0]!.mainsnak.datavalue.value).toBe("Rijksmuseum in Amsterdam.jpg");
  expect((await claims("Q502")).P18![0]!.mainsnak.datavalue.value).toBe("Magere Brug elders.jpg");
  expect(await claims("Q1")).toEqual({});
  const lookup = (await (await fetch(`${base}/nominatim/lookup?osm_ids=N1000000003&extratags=1&format=json`)).json()) as { extratags: unknown }[];
  expect(lookup[0]!.extratags).toEqual({ wikidata: "Q501" });
  const entities = (await (await fetch(`${base}/wikidata/w/api.php?action=wbgetentities&ids=Q501&languages=en`)).json()) as { entities: Record<string, unknown> };
  expect(entities.entities.Q501).toEqual({ type: "item", id: "Q501", descriptions: {} });
});

const imageinfo = async (file: string) =>
  ((await (await fetch(`${base}/commons/w/api.php?action=query&prop=imageinfo&titles=${encodeURIComponent(`File:${file}`)}&format=json&formatversion=2`)).json()) as {
    query: { pages: { missing?: boolean; imageinfo?: { thumburl: string; descriptionurl: string; extmetadata: Record<string, { value: string }> }[] }[] };
  }).query.pages[0]!;

test("Commons describes the Rijksmuseum's picture with its bytes on this fake, an HTML author and a licence; the bytes are a real JPEG", async () => {
  const info = (await imageinfo("Rijksmuseum in Amsterdam.jpg")).imageinfo![0]!;
  expect(info.thumburl).toBe(`${base}/media/thumb/960px-Rijksmuseum_in_Amsterdam.jpg`);
  expect(info.descriptionurl).toBe("https://commons.wikimedia.org/wiki/File:Rijksmuseum_in_Amsterdam.jpg");
  expect(info.extmetadata.Artist!.value).toContain("Jan &amp; Fotograaf</a>");
  expect(info.extmetadata.LicenseShortName!.value).toBe("CC BY-SA 4.0");
  const bytes = await fetch(info.thumburl);
  expect(bytes.headers.get("content-type")).toBe("image/jpeg");
  expect([...new Uint8Array(await bytes.arrayBuffer()).slice(0, 3)]).toEqual([0xff, 0xd8, 0xff]);
  expect((await imageinfo("Nothing.jpg")).missing).toBe(true);
});

test("Commons has a file without a licence, one elsewhere, one too large and one that is no picture", async () => {
  expect((await imageinfo("Molen zonder licentie.jpg")).imageinfo![0]!.extmetadata.LicenseShortName!.value).toBe("");
  const elsewhere = await fetch(`${base}/media/elsewhere.jpg`, { redirect: "manual" });
  expect([elsewhere.status, elsewhere.headers.get("location")]).toEqual([302, `${base}/elsewhere/stolen.jpg`]);
  expect((await fetch(`${base}/elsewhere/stolen.jpg`)).headers.get("content-type")).toBe("image/jpeg");
  expect((await (await fetch(`${base}/media/huge.jpg`)).arrayBuffer()).byteLength).toBeGreaterThan(5_000_000);
  const notAPicture = await fetch(`${base}/media/not-a-picture.jpg`);
  expect([notAPicture.headers.get("content-type"), await notAPicture.text()]).toEqual(["image/jpeg", "<!doctype html><p>Not a picture</p>"]);
  expect(await counts()).toMatchObject({ commons: 1, media: 3, elsewhere: 1 });
});

test("Pixabay's search answers its photos, at most per_page, with the photos on the fake; 'nothing' finds nothing; no key is refused", async () => {
  const search = async (query: string) => fetch(`${base}/pixabay/api/?${query}`);
  const answer = (await (await search("key=k&q=beach&per_page=9")).json()) as { hits: { id: number; user: string; previewURL: string; webformatURL: string; largeImageURL: string; pageURL: string }[] };
  expect(answer.hits).toHaveLength(9);
  expect(answer.hits[0]).toMatchObject({ id: 1001, user: "Anna de Vries", pageURL: "https://pixabay.com/photos/example-1001/", previewURL: `${base}/pixabay-cdn/photo/1001_150.jpg`, webformatURL: `${base}/pixabay-cdn/get/1001_640.jpg` });
  expect(((await (await search("key=k&q=nothing+here")).json()) as { hits: unknown[] }).hits).toEqual([]);
  expect((await search("q=beach")).status).toBe(400);
  const preview = await fetch(answer.hits[0]!.previewURL);
  expect([preview.status, preview.headers.get("content-type")]).toEqual([200, "image/jpeg"]);
  expect((await fetch(answer.hits[0]!.webformatURL)).status).toBe(200);
  // The large size is a picture of its own, twice as wide.
  const web = Buffer.from(await (await fetch(answer.hits[0]!.webformatURL)).arrayBuffer());
  const large = await fetch(answer.hits[0]!.largeImageURL);
  expect(large.status).toBe(200);
  expect(Buffer.from(await large.arrayBuffer()).equals(web)).toBe(false);
});

test("Pixabay's photos the API must not store: a redirect elsewhere, 5 MB, and no picture", async () => {
  const redirect = await fetch(`${base}/pixabay-cdn/get/elsewhere_640.jpg`, { redirect: "manual" });
  expect([redirect.status, redirect.headers.get("location")]).toEqual([302, `${base}/elsewhere/stolen.jpg`]);
  expect((await (await fetch(`${base}/pixabay-cdn/get/huge_640.jpg`)).arrayBuffer()).byteLength).toBeGreaterThan(5_000_000);
  expect(await (await fetch(`${base}/pixabay-cdn/get/not-a-picture_640.jpg`)).text()).toContain("Not a picture");
  expect(await status("/pixabay-cdn/other")).toBe(404);
});

test("Pixabay can be made to answer 429 or nothing at all", async () => {
  await setBehaviour("pixabay", { behaviour: "http_429", requests: 1 });
  expect(await status("/pixabay/api/?key=k&q=beach")).toBe(429);
  expect(await status("/pixabay/api/?key=k&q=beach")).toBe(200);
  await setBehaviour("pixabay", { behaviour: "no_answer" });
  await expect(fetch(`${base}/pixabay/api/?key=k&q=beach`, { signal: AbortSignal.timeout(300) })).rejects.toThrow();
  expect(await counts()).toMatchObject({ pixabay: 3 });
});
