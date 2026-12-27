import { randomBytes } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { Pool } from "pg";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { createApp } from "./app.ts";
import { migrate } from "./migrate.ts";
import { createDetailsCache, createDetailsGateway, type DetailsGateway } from "./place-details.ts";
import { createUser } from "./users.ts";

// As in auth.dbtest.ts: every test gets its own empty database on the test stack's server.
const connection = { host: "127.0.0.1", port: Number(process.env.TEST_DB_PORT ?? 3723), user: "test", password: "test" };

let server: Pool;
let db: Pool;
let name: string;
let http: Server;
let url: string;
let details: ReturnType<typeof vi.fn<DetailsGateway["details"]>>;

beforeEach(async () => {
  vi.spyOn(console, "log").mockImplementation(() => {});
  name = `t_${randomBytes(8).toString("hex")}`;
  server = new Pool({ ...connection, database: "test" });
  await server.query(`create database ${name}`);
  db = new Pool({ ...connection, database: name });
  await migrate(db);
  details = vi.fn(async () => ({ description: "a museum", website: "https://museum.example", openingHours: "Mo-Su 09:00-17:00", picture: null }));
  http = createServer(createApp(db, { placeDetails: { details, picture: async () => null, removeUnusedPictures: async () => {} } })).listen(0);
  url = `http://localhost:${(http.address() as AddressInfo).port}`;
});

afterEach(async () => {
  http.close();
  await db.end();
  await server.query(`drop database ${name}`);
  await server.end();
  vi.restoreAllMocks();
});

/** A new user, logged in: sends requests with that user's session. */
async function userWithSession(username: string) {
  const { id } = (await createUser(db, username, username, "a-test-password"))!;
  const login = await fetch(`${url}/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ username, password: "a-test-password" }),
  });
  const cookie = (login.headers.get("set-cookie") ?? "").split(";")[0];
  const ask = async (method: string, path: string, body?: unknown) => {
    const response = await fetch(url + path, {
      method,
      headers: { cookie, "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: response.status, body: await response.json() };
  };
  return Object.assign(ask, { id });
}

const rijksmuseum = { type: "W", id: 29989787 };
const museum = { place: { name: "Rijksmuseum", lat: 52.36, lon: 4.8852, osm: rijksmuseum, address: null, mapsQuery: null }, category: "museum", source: "search" };
const berk = { type: "camping", place: { name: "De Berk", lat: 52.36, lon: 4.8852, osm: { type: "N", id: 42 }, address: null, mapsQuery: null }, arrivalDate: "2026-07-05", departureDate: "2026-07-08" };
const noDetails = { description: null, website: null, openingHours: null, picture: null };

async function tripWithPlaces() {
  const owner = await userWithSession("owner");
  const path = `/trips/${(await owner("POST", "/trips", { name: "Zomer", startDate: "2026-07-04", endDate: "2026-07-18", travelMode: "car" })).body.id}`;
  const poi = (await owner("POST", `${path}/pois`, museum)).body;
  const stay = (await owner("POST", `${path}/stays`, berk)).body;
  return { owner, path, poi, stay };
}

test("a stay and a POI found by search keep their OpenStreetMap object; a place changed by click or coordinates loses it", async () => {
  const { owner, path, poi, stay } = await tripWithPlaces();
  expect(poi.place.osm).toEqual(rijksmuseum);
  expect(stay.place.osm).toEqual({ type: "N", id: 42 });
  const clicked = await owner("PUT", `${path}/pois/${poi.id}`, { ...museum, place: { name: "Rijksmuseum", lat: 52.3601, lon: 4.8852 }, source: "map-click" });
  expect(clicked.body.place).toEqual({ name: "Rijksmuseum", lat: 52.3601, lon: 4.8852, osm: null, address: null, mapsQuery: null });
  expect((await owner("GET", `${path}/stays`)).body[0].place.osm).toEqual({ type: "N", id: 42 });
});

test("the details of a POI or stay are asked of the gateway in the UI language; a place without an object has none, without asking", async () => {
  const { owner, path, poi, stay } = await tripWithPlaces();
  expect(await owner("GET", `${path}/pois/${poi.id}/details?lang=nl`)).toEqual({
    status: 200,
    body: { description: "a museum", website: "https://museum.example", openingHours: "Mo-Su 09:00-17:00", picture: null },
  });
  await owner("GET", `${path}/stays/${stay.id}/details?lang=xx`);
  // Who asks goes along, so one user cannot hold all the turns waiting for the services.
  expect(details.mock.calls).toEqual([[rijksmuseum, "nl", false, owner.id], [{ type: "N", id: 42 }, "en", false, owner.id]]);
  const clicked = (await owner("POST", `${path}/pois`, { ...museum, place: { name: "P", lat: 52, lon: 4 }, source: "map-click" })).body;
  expect(await owner("GET", `${path}/pois/${clicked.id}/details`)).toEqual({ status: 200, body: noDetails });
  expect(details).toHaveBeenCalledTimes(2);
  expect(await owner("POST", `${path}/pois/${poi.id}/details/refresh?lang=nl`, {})).toMatchObject({ status: 200 });
  expect(details.mock.calls.at(-1)).toEqual([rijksmuseum, "nl", true, owner.id]);
});

test("a reader sees the details but may not refresh them; someone outside the trip finds nothing", async () => {
  const { path, poi } = await tripWithPlaces();
  const tripId = path.split("/")[2]!;
  const reader = await userWithSession("reader");
  const readerId = (await db.query<{ id: string }>("select id::text from users where username = 'reader'")).rows[0]!.id;
  await db.query("insert into trip_members (trip_id, user_id, permission) values ($1, $2, 'reader')", [tripId, readerId]);
  expect(await reader("GET", `${path}/pois/${poi.id}/details`)).toMatchObject({ status: 200 });
  expect(await reader("POST", `${path}/pois/${poi.id}/details/refresh`, {})).toEqual({ status: 403, body: { code: "forbidden" } });
  const other = await userWithSession("other");
  expect(await other("GET", `${path}/pois/${poi.id}/details`)).toEqual({ status: 404, body: { code: "not_found" } });
  expect(await other("POST", `${path}/pois/${poi.id}/details/refresh`, {})).toEqual({ status: 404, body: { code: "not_found" } });
  expect(details).toHaveBeenCalledTimes(1);
});

test("a stay or POI the trip does not have has no details: not found", async () => {
  const { owner, path, poi, stay } = await tripWithPlaces();
  expect(await owner("GET", `${path}/pois/${stay.id}9/details`)).toEqual({ status: 404, body: { code: "not_found" } });
  expect(await owner("GET", `${path}/stays/${poi.id}9/details`)).toEqual({ status: 404, body: { code: "not_found" } });
  expect(await owner("GET", `${path}/pois/${poi.id}/details/refresh`)).toEqual({ status: 404, body: { code: "not_found" } });
});

test("the cache keeps one entry per object, also one that knows nothing, with when it was fetched, and a new fetch replaces it", async () => {
  const cache = createDetailsCache(db);
  const at = Date.UTC(2026, 6, 4, 10, 30, 15, 250);
  expect(await cache.get({ type: "W", id: 29989787 })).toBeNull();
  await cache.put({ type: "W", id: 29989787 }, { descriptions: { nl: "museum", en: "museum" }, website: "https://www.rijksmuseum.nl/nl", openingHours: "Mo-Su 09:00-17:00", picture: null }, at);
  await cache.put({ type: "N", id: 29989787 }, { descriptions: {}, website: null, openingHours: null, picture: null }, at);
  expect(await cache.get({ type: "W", id: 29989787 })).toEqual({ descriptions: { nl: "museum", en: "museum" }, website: "https://www.rijksmuseum.nl/nl", openingHours: "Mo-Su 09:00-17:00", picture: null, fetchedAt: at });
  expect(await cache.get({ type: "N", id: 29989787 })).toEqual({ descriptions: {}, website: null, openingHours: null, picture: null, fetchedAt: at });
  await cache.put({ type: "W", id: 29989787 }, { descriptions: { en: "new" }, website: null, openingHours: null, picture: null }, at + 1000);
  expect(await cache.get({ type: "W", id: 29989787 })).toEqual({ descriptions: { en: "new" }, website: null, openingHours: null, picture: null, fetchedAt: at + 1000 });
});

test("a cached place is answered from the database without asking the services", async () => {
  const cache = createDetailsCache(db);
  await cache.put({ type: "W", id: 1 }, { descriptions: { en: "cached" }, website: null, openingHours: null, picture: null }, Date.now());
  // An address nothing answers at: asking would give no details.
  const gateway = createDetailsGateway({ nominatimUrl: "http://127.0.0.1:9", wikidataUrl: "http://127.0.0.1:9" }, cache);
  expect(await gateway.details({ type: "W", id: 1 }, "nl", false, "robin")).toEqual({ description: "cached", website: null, openingHours: null, picture: null });
});

test("the database keeps the object whole: both type and id, or neither, and only a node, way or relation", async () => {
  const { path, poi } = await tripWithPlaces();
  const tripId = path.split("/")[2];
  for (const [type, id] of [["W", null], [null, 5], ["X", 5], ["W", 0]]) {
    await expect(db.query("update pois set osm_type = $1, osm_id = $2 where trip_id = $3 and id = $4", [type, id, tripId, poi.id]), `${type} ${id}`).rejects.toThrow(/pois_osm/);
  }
  await expect(db.query("update stays set osm_type = 'W', osm_id = null where trip_id = $1", [tripId])).rejects.toThrow(/stays_osm/);
});
