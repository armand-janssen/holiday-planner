import { randomBytes } from "node:crypto";
import { mkdtempSync, readdirSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Pool } from "pg";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { createApp } from "./app.ts";
import { migrate } from "./migrate.ts";
import { createDetailsCache, createDetailsGateway, type DetailsCache, type StoredPicture } from "./place-details.ts";
import { createPictureStore, type PictureStore } from "./pictures.ts";
import { createUser } from "./users.ts";

// The place pictures on a real database: the cache's bookkeeping, the picture endpoint and the
// clean-up after a stay, a POI or a trip is removed. No service is asked: the pictures are put in
// the cache and the store by the test, as a lookup would.
const connection = { host: "127.0.0.1", port: Number(process.env.TEST_DB_PORT ?? 3723), user: "test", password: "test" };

let server: Pool;
let db: Pool;
let name: string;
let http: Server;
let url: string;
let dir: string;
let store: PictureStore;
let cache: DetailsCache;

beforeEach(async () => {
  vi.spyOn(console, "log").mockImplementation(() => {});
  name = `t_${randomBytes(8).toString("hex")}`;
  server = new Pool({ ...connection, database: "test" });
  await server.query(`create database ${name}`);
  db = new Pool({ ...connection, database: name });
  await migrate(db);
  dir = mkdtempSync(join(tmpdir(), "place-pictures-db-"));
  store = createPictureStore(dir);
  cache = createDetailsCache(db);
  // An address nothing answers at: nothing is asked of a service here.
  const gateway = createDetailsGateway({ nominatimUrl: "http://127.0.0.1:9", wikidataUrl: "http://127.0.0.1:9", pictures: store }, cache);
  http = createServer(createApp(db, { placeDetails: gateway })).listen(0);
  url = `http://localhost:${(http.address() as AddressInfo).port}`;
});

afterEach(async () => {
  http.close();
  await db.end();
  await server.query(`drop database ${name}`);
  await server.end();
  vi.restoreAllMocks();
});

const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1]);
const credit = { author: "Marco Almbauer", licence: "CC BY-SA 3.0", licenceUrl: null, page: null };
const rijksmuseum = { type: "W", id: 29989787 } as const;
const museum = { place: { name: "Rijksmuseum", lat: 52.36, lon: 4.8852, osm: rijksmuseum, address: null, mapsQuery: null }, category: "museum", source: "search" };
const berk = { type: "camping", place: { name: "De Berk", lat: 52.36, lon: 4.8852, osm: { type: "N", id: 42 }, address: null, mapsQuery: null }, arrivalDate: "2026-07-05", departureDate: "2026-07-08" };

/** A picture for `osm` as a lookup leaves it: the file stored, the cache's entry with it. */
async function pictureOf(osm: { type: "N" | "W" | "R"; id: number }): Promise<StoredPicture> {
  const picture: StoredPicture = { ...credit, file: await store.save(jpeg, "image/jpeg"), type: "image/jpeg" };
  await cache.put(osm, { descriptions: {}, website: null, openingHours: null, picture }, Date.now());
  return picture;
}

/** A new user, logged in: sends requests with that user's session, answering the raw response. */
async function userWithSession(username: string) {
  await createUser(db, username, username, "a-test-password");
  const login = await fetch(`${url}/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ username, password: "a-test-password" }),
  });
  const cookie = (login.headers.get("set-cookie") ?? "").split(";")[0]!;
  return (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) =>
    fetch(url + path, { method, headers: { cookie, "content-type": "application/json", ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
}

async function tripWithPlaces() {
  const owner = await userWithSession("owner");
  const path = `/trips/${(await (await owner("POST", "/trips", { name: "Zomer", startDate: "2026-07-04", endDate: "2026-07-18", travelMode: "car" })).json()).id}`;
  const poi = await (await owner("POST", `${path}/pois`, museum)).json();
  const stay = await (await owner("POST", `${path}/stays`, berk)).json();
  return { owner, path, poi, stay };
}

async function member(path: string, username: string, permission: "reader" | "writer") {
  const user = await userWithSession(username);
  const id = (await db.query<{ id: string }>("select id::text from users where username = $1", [username])).rows[0]!.id;
  await db.query("insert into trip_members (trip_id, user_id, permission) values ($1, $2, $3)", [path.split("/")[2], id, permission]);
  return user;
}

test("the cache keeps a picture with its object and answers the file it replaced", async () => {
  const first = await pictureOf(rijksmuseum);
  expect(await cache.get(rijksmuseum)).toMatchObject({ picture: first });
  const second = { ...first, file: await store.save(jpeg, "image/jpeg") };
  expect(await cache.put(rijksmuseum, { descriptions: {}, website: null, openingHours: null, picture: second }, Date.now())).toBe(first.file);
  // The same file again, or no file before: nothing to remove.
  expect(await cache.put(rijksmuseum, { descriptions: {}, website: null, openingHours: null, picture: second }, Date.now())).toBeNull();
  expect(await cache.put({ type: "N", id: 7 }, { descriptions: {}, website: null, openingHours: null, picture: null }, Date.now())).toBeNull();
});

test("the picture is served to the owner, an admin, a writer and a reader; not to someone outside the trip, nor without a session", async () => {
  const { owner, path, poi } = await tripWithPlaces();
  await pictureOf(rijksmuseum);
  const writer = await member(path, "writer", "writer");
  const reader = await member(path, "reader", "reader");
  const admin = await userWithSession("admin");
  await db.query("update users set is_admin = true where username = 'admin'");
  for (const [who, as] of [["owner", owner], ["writer", writer], ["reader", reader], ["admin", admin]] as const) {
    const response = await as("GET", `${path}/pois/${poi.id}/picture`);
    expect(response.status, who).toBe(200);
    expect(Buffer.from(await response.arrayBuffer()), who).toEqual(jpeg);
  }
  const other = await userWithSession("other");
  const refused = await other("GET", `${path}/pois/${poi.id}/picture`);
  expect([refused.status, await refused.json()]).toEqual([404, { code: "not_found" }]);
  const anonymous = await fetch(`${url}${path}/pois/${poi.id}/picture`);
  expect([anonymous.status, await anonymous.json()]).toEqual([401, { code: "not_authenticated" }]);
});

test("the picture comes with its type, without sniffing, cached privately and asked again: an unchanged one is not sent twice", async () => {
  const { owner, path, poi } = await tripWithPlaces();
  const picture = await pictureOf(rijksmuseum);
  const response = await owner("GET", `${path}/pois/${poi.id}/picture`);
  expect(response.headers.get("content-type")).toBe("image/jpeg");
  expect(response.headers.get("x-content-type-options")).toBe("nosniff");
  expect(response.headers.get("cache-control")).toBe("private, no-cache");
  expect(response.headers.get("etag")).toBe(`"${picture.file}"`);
  const reading = vi.spyOn(store, "read");
  const again = await owner("GET", `${path}/pois/${poi.id}/picture`, undefined, { "if-none-match": `"${picture.file}"` });
  expect(again.status).toBe(304);
  // Not modified: the file is not read for it.
  expect(reading).not.toHaveBeenCalled();
});

test("details whose picture file is gone are forgotten: the picture is not found, and the next view fetches the details anew", async () => {
  const { owner, path, poi } = await tripWithPlaces();
  const picture = await pictureOf(rijksmuseum);
  await store.remove(picture.file);
  expect((await owner("GET", `${path}/pois/${poi.id}/picture`)).status).toBe(404);
  expect(await cache.get(rijksmuseum)).toBeNull();
});

test("a place without a picture, without an object, whose file is gone, or that the trip does not have, has none: not found", async () => {
  const { owner, path, poi, stay } = await tripWithPlaces();
  expect((await owner("GET", `${path}/stays/${stay.id}/picture`)).status).toBe(404);
  const clicked = await (await owner("POST", `${path}/pois`, { ...museum, place: { name: "P", lat: 52, lon: 4 }, source: "map-click" })).json();
  expect((await owner("GET", `${path}/pois/${clicked.id}/picture`)).status).toBe(404);
  // Another trip's POI by its id, through this trip: the trip decides, so nothing.
  const other = await tripWithPlaces();
  await pictureOf(rijksmuseum);
  expect((await other.owner("GET", `${other.path}/pois/${poi.id}/picture`)).status).toBe(404);
  expect((await owner("GET", `${path}/pois/${poi.id}/picture/..%2F..%2Fetc%2Fpasswd`)).status).toBe(404);
  await store.remove((await cache.get(rijksmuseum))!.picture!.file);
  expect((await owner("GET", `${path}/pois/${poi.id}/picture`)).status).toBe(404);
});

test("removing the POI removes its picture file; a stay with the picture's object keeps it until it goes too", async () => {
  const { owner, path, poi } = await tripWithPlaces();
  const shared = await (await owner("POST", `${path}/stays`, { ...berk, place: museum.place, arrivalDate: "2026-07-09", departureDate: "2026-07-10" })).json();
  const picture = await pictureOf(rijksmuseum);
  expect((await owner("DELETE", `${path}/pois/${poi.id}`, {})).status).toBe(204);
  expect(readdirSync(dir)).toEqual([picture.file]);
  expect((await owner("GET", `${path}/stays/${shared.id}/picture`)).status).toBe(200);
  expect((await owner("DELETE", `${path}/stays/${shared.id}`, {})).status).toBe(204);
  expect(readdirSync(dir)).toEqual([]);
  expect(await cache.get(rijksmuseum)).toBeNull();
});

test("a POI moved to another place loses its picture file", async () => {
  const { owner, path, poi } = await tripWithPlaces();
  await pictureOf(rijksmuseum);
  const moved = await owner("PUT", `${path}/pois/${poi.id}`, { ...museum, place: { name: "Elders", lat: 52, lon: 4 }, source: "map-click" });
  expect(moved.status).toBe(200);
  expect(readdirSync(dir)).toEqual([]);
});

test("removing the trip removes its pictures; another trip's picture and an object's details without a picture stay", async () => {
  const { owner, path } = await tripWithPlaces();
  const other = await userWithSession("other");
  const otherTrip = `/trips/${(await (await other("POST", "/trips", { name: "Berlijn", startDate: "2026-08-01", endDate: "2026-08-10", travelMode: "car" })).json()).id}`;
  await other("POST", `${otherTrip}/pois`, { ...museum, place: { ...museum.place, osm: { type: "R", id: 2198573 } } });
  await pictureOf(rijksmuseum);
  const kept = await pictureOf({ type: "R", id: 2198573 });
  await cache.put({ type: "N", id: 99 }, { descriptions: { en: "nobody's" }, website: null, openingHours: null, picture: null }, Date.now());
  expect((await owner("DELETE", path, {})).status).toBe(204);
  expect(readdirSync(dir)).toEqual([kept.file]);
  expect(await cache.get({ type: "N", id: 99 })).toMatchObject({ descriptions: { en: "nobody's" } });
});

test("a picture stays while any place refers to its object, also after the place that brought it is gone", async () => {
  const { owner, path, poi } = await tripWithPlaces();
  const picture = await pictureOf(rijksmuseum);
  // A second POI with the object, then the first goes: the picture is still the second's.
  const second = await (await owner("POST", `${path}/pois`, museum)).json();
  await owner("DELETE", `${path}/pois/${poi.id}`, {});
  expect(await cache.removeUnused()).toEqual([]);
  expect((await owner("GET", `${path}/pois/${second.id}/picture`)).status).toBe(200);
  expect(readdirSync(dir)).toEqual([picture.file]);
});
