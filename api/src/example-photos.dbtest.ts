import { randomBytes } from "node:crypto";
import { mkdtempSync, readdirSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Pool } from "pg";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { createApp } from "./app.ts";
import type { PhotoSearchGateway } from "./example-photos.ts";
import { migrate } from "./migrate.ts";
import { createPictureStore, type PictureStore } from "./pictures.ts";
import { createUser } from "./users.ts";

// Example photos on a real database: who may see, search, choose and remove them, how a chosen one
// is kept and served, and that it goes with its place or trip. Pixabay is a fake gateway here: its
// own rules are tested in example-photos.test.ts.
const connection = { host: "127.0.0.1", port: Number(process.env.TEST_DB_PORT ?? 3723), user: "test", password: "test" };

let server: Pool;
let db: Pool;
let name: string;
let http: Server;
let url: string;
let dir: string;
let store: PictureStore;

const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1]);
const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
const credit = (id: number) => ({ photographer: `Fotograaf ${id}`, page: `https://pixabay.com/photos/beach-${id}/` });
// What happens while a photo is being downloaded, when a test says so.
let duringDownload: () => Promise<unknown> = async () => {};
// Every id is known and is a photo: photo 2 is a PNG.
const photoSearch: PhotoSearchGateway = {
  available: true,
  search: async () => [{ id: 1, photographer: "Fotograaf 1", preview: "data:image/jpeg;base64,AA==" }],
  download: async (_scope, id) => (
    await duringDownload(),
    { bytes: id === 2 ? png : jpeg, type: id === 2 ? "image/png" : "image/jpeg", credit: credit(id), pixabayId: id }
  ),
};

beforeEach(async () => {
  duringDownload = async () => {};
  vi.spyOn(console, "log").mockImplementation(() => {});
  name = `t_${randomBytes(8).toString("hex")}`;
  server = new Pool({ ...connection, database: "test" });
  await server.query(`create database ${name}`);
  db = new Pool({ ...connection, database: name });
  await migrate(db);
  dir = mkdtempSync(join(tmpdir(), "example-photos-db-"));
  store = createPictureStore(dir);
  http = createServer(createApp(db, { photoSearch, pictures: store })).listen(0);
  url = `http://localhost:${(http.address() as AddressInfo).port}`;
});

afterEach(async () => {
  http.close();
  await db.end();
  await server.query(`drop database ${name}`);
  await server.end();
  vi.restoreAllMocks();
});

const museum = { place: { name: "Rijksmuseum, Amsterdam", lat: 52.36, lon: 4.8852 }, category: "museum", source: "map-click" };
const berk = { type: "camping", place: { name: "De Berk", lat: 52.36, lon: 4.8852 }, arrivalDate: "2026-07-05", departureDate: "2026-07-08" };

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
    fetch(url + path, {
      method,
      headers: { cookie, "content-type": "application/json", ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
}

async function tripWithPlaces(username = "owner") {
  const owner = await userWithSession(username);
  const path = `/trips/${(await (await owner("POST", "/trips", { name: "Zomer", startDate: "2026-07-04", endDate: "2026-07-18", travelMode: "car" })).json()).id}`;
  const poi = await (await owner("POST", `${path}/pois`, museum)).json();
  const stay = await (await owner("POST", `${path}/stays`, berk)).json();
  return { owner, path, poi: `${path}/pois/${poi.id}`, stay: `${path}/stays/${stay.id}` };
}

async function member(path: string, username: string, permission: "reader" | "writer") {
  const user = await userWithSession(username);
  const id = (await db.query<{ id: string }>("select id::text from users where username = $1", [username])).rows[0]!.id;
  await db.query("insert into trip_members (trip_id, user_id, permission) values ($1, $2, $3)", [path.split("/")[2], id, permission]);
  return user;
}

/** Status and JSON body of a response, or its status alone when it has none. */
const answer = async (response: Response) => [response.status, response.headers.get("content-type") === "application/json" ? await response.json() : undefined];

test("a chosen photo is kept in the picture store and served with its credit; a place without an OpenStreetMap object has one too", async () => {
  const { owner, poi } = await tripWithPlaces();
  expect(await answer(await owner("GET", `${poi}/example-photo`))).toEqual([200, { available: true, photo: null }]);
  expect(await answer(await owner("PUT", `${poi}/example-photo`, { id: 1 }))).toEqual([200, credit(1)]);
  expect(await answer(await owner("GET", `${poi}/example-photo`))).toEqual([200, { available: true, photo: credit(1) }]);
  const [file] = readdirSync(dir);
  const served = await owner("GET", `${poi}/example-photo/file`);
  expect(served.status).toBe(200);
  expect(Buffer.from(await served.arrayBuffer())).toEqual(jpeg);
  expect(served.headers.get("content-type")).toBe("image/jpeg");
  expect(served.headers.get("x-content-type-options")).toBe("nosniff");
  expect(served.headers.get("cache-control")).toBe("private, no-cache");
  expect(served.headers.get("content-security-policy")).toBe("default-src 'none'");
  expect(served.headers.get("etag")).toBe(`"${file}"`);
  const reading = vi.spyOn(store, "read");
  expect((await owner("GET", `${poi}/example-photo/file`, undefined, { "if-none-match": `"${file}"` })).status).toBe(304);
  expect(reading).not.toHaveBeenCalled();
});

test("another photo replaces the first, whose file goes; removing it removes its file", async () => {
  const { owner, poi, stay } = await tripWithPlaces();
  await owner("PUT", `${poi}/example-photo`, { id: 1 });
  await owner("PUT", `${stay}/example-photo`, { id: 1 });
  const fileOf = async (column: string) => (await db.query(`select file from example_photos where ${column} is not null`)).rows[0]?.file;
  const [first, stays] = [await fileOf("poi_id"), await fileOf("option_id")];
  await owner("PUT", `${poi}/example-photo`, { id: 2 });
  expect(readdirSync(dir).sort()).toEqual([await fileOf("poi_id"), stays].sort());
  expect(readdirSync(dir)).not.toContain(first);
  const served = await owner("GET", `${poi}/example-photo/file`);
  expect(served.headers.get("content-type")).toBe("image/png");
  expect(await answer(await owner("GET", `${poi}/example-photo`))).toEqual([200, { available: true, photo: credit(2) }]);
  expect((await owner("DELETE", `${poi}/example-photo`, {})).status).toBe(204);
  expect(await answer(await owner("GET", `${poi}/example-photo`))).toEqual([200, { available: true, photo: null }]);
  expect((await owner("GET", `${poi}/example-photo/file`)).status).toBe(404);
  // Only the stay's file is left; removing what is not there is no error.
  expect(readdirSync(dir)).toEqual([stays]);
  expect((await owner("DELETE", `${poi}/example-photo`, {})).status).toBe(204);
});

test("owner, admin and writer may search, choose and remove; a reader only sees; someone outside the trip finds nothing; without a session nothing", async () => {
  const { owner, path, poi } = await tripWithPlaces();
  const writer = await member(path, "writer", "writer");
  const reader = await member(path, "reader", "reader");
  const admin = await userWithSession("admin");
  await db.query("update users set is_admin = true where username = 'admin'");
  for (const [who, as] of [
    ["owner", owner],
    ["admin", admin],
    ["writer", writer],
  ] as const) {
    expect((await as("POST", `${poi}/example-photo/search`, {})).status, who).toBe(200);
    expect((await as("PUT", `${poi}/example-photo`, { id: 1 })).status, who).toBe(200);
    expect((await as("GET", `${poi}/example-photo/file`)).status, who).toBe(200);
    expect((await as("DELETE", `${poi}/example-photo`, {})).status, who).toBe(204);
  }
  await owner("PUT", `${poi}/example-photo`, { id: 1 });
  expect(await answer(await reader("GET", `${poi}/example-photo`))).toEqual([200, { available: true, photo: credit(1) }]);
  expect((await reader("GET", `${poi}/example-photo/file`)).status).toBe(200);
  const forbidden = [403, { code: "forbidden" }];
  expect(await answer(await reader("POST", `${poi}/example-photo/search`, {}))).toEqual(forbidden);
  expect(await answer(await reader("PUT", `${poi}/example-photo`, { id: 1 }))).toEqual(forbidden);
  expect(await answer(await reader("DELETE", `${poi}/example-photo`, {}))).toEqual(forbidden);
  const other = await userWithSession("other");
  const anonymous = (method: string, path: string, body?: unknown) =>
    fetch(url + path, { method, headers: { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  for (const [as, refusal] of [
    [other, [404, { code: "not_found" }]],
    [anonymous, [401, { code: "not_authenticated" }]],
  ] as const) {
    expect(await answer(await as("GET", `${poi}/example-photo`))).toEqual(refusal);
    expect(await answer(await as("GET", `${poi}/example-photo/file`))).toEqual(refusal);
    expect(await answer(await as("POST", `${poi}/example-photo/search`, {}))).toEqual(refusal);
    expect(await answer(await as("PUT", `${poi}/example-photo`, { id: 1 }))).toEqual(refusal);
    expect(await answer(await as("DELETE", `${poi}/example-photo`, {}))).toEqual(refusal);
  }
  // Still there: nobody outside could remove it.
  expect(readdirSync(dir)).toHaveLength(1);
});

test("another trip's place by its id, through this trip, has no example photo", async () => {
  const mine = await tripWithPlaces();
  const theirs = await tripWithPlaces("other");
  await theirs.owner("PUT", `${theirs.poi}/example-photo`, { id: 1 });
  const through = `${mine.path}/pois/${theirs.poi.split("/").at(-1)}`;
  expect((await mine.owner("GET", `${through}/example-photo`)).status).toBe(404);
  expect((await mine.owner("GET", `${through}/example-photo/file`)).status).toBe(404);
  expect((await mine.owner("DELETE", `${through}/example-photo`, {})).status).toBe(404);
  expect(readdirSync(dir)).toHaveLength(1);
});

test("removing the POI or the stay removes its example photo and file", async () => {
  const { owner, poi, stay } = await tripWithPlaces();
  await owner("PUT", `${poi}/example-photo`, { id: 1 });
  await owner("PUT", `${stay}/example-photo`, { id: 1 });
  expect(readdirSync(dir)).toHaveLength(2);
  expect((await owner("DELETE", poi, {})).status).toBe(204);
  expect(readdirSync(dir)).toHaveLength(1);
  expect((await owner("DELETE", stay, {})).status).toBe(204);
  expect(readdirSync(dir)).toEqual([]);
  expect((await db.query("select count(*)::int as count from example_photos")).rows[0].count).toBe(0);
});

test("removing the trip removes its example photos; another trip's stays", async () => {
  const { owner, path, poi, stay } = await tripWithPlaces();
  const other = await tripWithPlaces("other");
  await owner("PUT", `${poi}/example-photo`, { id: 1 });
  await owner("PUT", `${stay}/example-photo`, { id: 1 });
  await other.owner("PUT", `${other.poi}/example-photo`, { id: 1 });
  const kept = (await db.query("select file from example_photos where poi_id = $1", [other.poi.split("/").at(-1)])).rows[0].file;
  expect((await owner("DELETE", path, {})).status).toBe(204);
  expect(readdirSync(dir)).toEqual([kept]);
  expect((await db.query("select count(*)::int as count from example_photos")).rows[0].count).toBe(1);
});

test("a photo that cannot be stored is refused, and the place keeps the one it had", async () => {
  const { owner, poi } = await tripWithPlaces();
  await owner("PUT", `${poi}/example-photo`, { id: 1 });
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(store, "save").mockRejectedValueOnce(new Error("disk full"));
  expect(await answer(await owner("PUT", `${poi}/example-photo`, { id: 2 }))).toEqual([503, { code: "example_photo_not_stored" }]);
  expect(await answer(await owner("GET", `${poi}/example-photo`))).toEqual([200, { available: true, photo: credit(1) }]);
  expect(readdirSync(dir)).toHaveLength(1);
});

test("a photo whose file is gone is not found, and its credit is still told", async () => {
  const { owner, poi } = await tripWithPlaces();
  await owner("PUT", `${poi}/example-photo`, { id: 1 });
  await store.remove(readdirSync(dir)[0]!);
  expect(await answer(await owner("GET", `${poi}/example-photo/file`))).toEqual([404, { code: "not_found" }]);
  expect(await answer(await owner("GET", `${poi}/example-photo`))).toEqual([200, { available: true, photo: credit(1) }]);
});

test("a place removed while its photo is downloaded is not found, and the new file does not stay behind", async () => {
  const { owner, poi } = await tripWithPlaces();
  duringDownload = () => db.query("delete from pois where id = $1", [poi.split("/").at(-1)]);
  vi.spyOn(console, "error").mockImplementation(() => {});
  expect(await answer(await owner("PUT", `${poi}/example-photo`, { id: 1 }))).toEqual([404, { code: "not_found" }]);
  expect(readdirSync(dir)).toEqual([]);
  expect((await db.query("select count(*)::int as count from example_photos")).rows[0].count).toBe(0);
});

// A trip's header photo (FR-82): the same photos, kept per trip.
test("a trip's header photo is kept and served like an example photo, the trip list says which trips have one, and it is replaced and removed with its file", async () => {
  const { owner, path } = await tripWithPlaces();
  const header = `${path}/header-photo`;
  const listed = async () => ((await (await owner("GET", "/trips")).json()) as { headerPhoto: boolean }[]).map((trip) => trip.headerPhoto);
  expect(await answer(await owner("GET", header))).toEqual([200, { available: true, photo: null }]);
  expect(await listed()).toEqual([false]);
  expect((await owner("GET", `${header}/file`)).status).toBe(404);
  expect(await answer(await owner("PUT", header, { id: 1 }))).toEqual([200, credit(1)]);
  expect(await answer(await owner("GET", header))).toEqual([200, { available: true, photo: credit(1) }]);
  expect(await listed()).toEqual([true]);
  const served = await owner("GET", `${header}/file`);
  expect(Buffer.from(await served.arrayBuffer())).toEqual(jpeg);
  expect(served.headers.get("cache-control")).toBe("private, no-cache");
  expect(served.headers.get("etag")).toBe(`"${readdirSync(dir)[0]}"`);
  await owner("PUT", header, { id: 2 });
  expect(readdirSync(dir)).toHaveLength(1);
  expect((await owner("GET", `${header}/file`)).headers.get("content-type")).toBe("image/png");
  expect((await owner("DELETE", header, {})).status).toBe(204);
  expect(readdirSync(dir)).toEqual([]);
  expect(await listed()).toEqual([false]);
});

test("owner, admin and writer may set and remove a trip's header photo; a reader only sees it; someone outside the trip finds nothing; without a session nothing", async () => {
  const { owner, path } = await tripWithPlaces();
  const header = `${path}/header-photo`;
  const writer = await member(path, "writer", "writer");
  const reader = await member(path, "reader", "reader");
  const admin = await userWithSession("admin");
  await db.query("update users set is_admin = true where username = 'admin'");
  for (const [who, as] of [
    ["owner", owner],
    ["admin", admin],
    ["writer", writer],
  ] as const) {
    expect((await as("POST", `${header}/search`, {})).status, who).toBe(200);
    expect((await as("PUT", header, { id: 1 })).status, who).toBe(200);
    expect((await as("GET", `${header}/file`)).status, who).toBe(200);
    expect((await as("DELETE", header, {})).status, who).toBe(204);
  }
  await owner("PUT", header, { id: 1 });
  expect(await answer(await reader("GET", header))).toEqual([200, { available: true, photo: credit(1) }]);
  expect((await reader("GET", `${header}/file`)).status).toBe(200);
  expect(((await (await reader("GET", "/trips")).json()) as { headerPhoto: boolean }[]).map((trip) => trip.headerPhoto)).toEqual([true]);
  const forbidden = [403, { code: "forbidden" }];
  expect(await answer(await reader("POST", `${header}/search`, {}))).toEqual(forbidden);
  expect(await answer(await reader("PUT", header, { id: 1 }))).toEqual(forbidden);
  expect(await answer(await reader("DELETE", header, {}))).toEqual(forbidden);
  const other = await userWithSession("other");
  const anonymous = (method: string, path: string, body?: unknown) =>
    fetch(url + path, { method, headers: { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  for (const [as, refusal] of [
    [other, [404, { code: "not_found" }]],
    [anonymous, [401, { code: "not_authenticated" }]],
  ] as const) {
    expect(await answer(await as("GET", header))).toEqual(refusal);
    expect(await answer(await as("GET", `${header}/file`))).toEqual(refusal);
    expect(await answer(await as("POST", `${header}/search`, {}))).toEqual(refusal);
    expect(await answer(await as("PUT", header, { id: 1 }))).toEqual(refusal);
    expect(await answer(await as("DELETE", header, {}))).toEqual(refusal);
  }
  expect(readdirSync(dir)).toHaveLength(1);
});

test("a header photo stays when a stay or POI goes, and goes with its trip, file and all", async () => {
  const { owner, path, poi, stay } = await tripWithPlaces();
  const other = await tripWithPlaces("other");
  await owner("PUT", `${path}/header-photo`, { id: 1 });
  await other.owner("PUT", `${other.path}/header-photo`, { id: 1 });
  await owner("DELETE", poi, {});
  await owner("DELETE", stay, {});
  expect(readdirSync(dir)).toHaveLength(2);
  const kept = (await db.query("select file from example_photos where trip_id = $1", [other.path.split("/").at(-1)])).rows[0].file;
  expect((await owner("DELETE", path, {})).status).toBe(204);
  expect(readdirSync(dir)).toEqual([kept]);
  expect((await db.query("select count(*)::int as count from example_photos")).rows[0].count).toBe(1);
});

test("the default search of a POI has its category's own words, and 'other' none", async () => {
  const { owner, path, poi } = await tripWithPlaces();
  const words: Record<string, string> = {};
  // Without a geocoder no town is known: the category's words alone.
  for (const { code } of (await (await owner("GET", "/poi-categories")).json()) as { code: string }[]) {
    await owner("PUT", poi, { ...museum, category: code });
    words[code] = (await (await owner("POST", `${poi}/example-photo/search`, {})).json()).words;
  }
  expect(words).toEqual({
    museum: "museum",
    sight: "landmark",
    town: "old town",
    nature: "nature",
    viewpoint: "viewpoint",
    beach: "beach",
    activity: "amusement park",
    restaurant: "restaurant",
    cafe: "cafe",
    winery: "winery",
    supermarket: "supermarket",
    shop: "shop",
    parking: "parking",
    other: "travel",
  });
  // A stay's are still its type's.
  expect((await (await owner("POST", `${path}/stays/${(await (await owner("GET", `${path}/stays`)).json())[0].id}/example-photo/search`, {})).json()).words).toBe("campsite");
});
