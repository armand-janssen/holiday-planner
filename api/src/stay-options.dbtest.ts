import { randomBytes } from "node:crypto";
import { cpSync, mkdtempSync, readdirSync, utimesSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { Pool } from "pg";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { createApp } from "./app.ts";
import type { PhotoSearchGateway } from "./example-photos.ts";
import { migrate } from "./migrate.ts";
import { sweepPictures } from "./picture-sweep.ts";
import { createPictureStore, type PictureStore } from "./pictures.ts";
import { createDetailsCache, createDetailsGateway } from "./place-details.ts";
import type { Router } from "./routing.ts";
import { createUser } from "./users.ts";

// The options of a stay (FR-09) on a real database: the migration that gives every stay its option, the
// guard of the chosen one, choosing another, and adding, changing and removing the others, also at the same moment.
const connection = { host: "127.0.0.1", port: Number(process.env.TEST_DB_PORT ?? 3723), user: "test", password: "test" };

let server: Pool;
let db: Pool;
let name: string;
let http: Server | undefined;
let url: string;
let store: PictureStore;
let dir: string;

const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1]);
const travel = { distanceMeters: 1000, durationSeconds: 60 };
// Where the router was asked to go from and to.
let asked: string[];
const router: Router = {
  route: async (from, to) => (asked.push(`${from.lat} to ${to.lat}`), { ...travel, geometry: [] }),
  matrix: async (from, to) => (asked.push(`matrix from ${from.lat}`), to.map(() => travel)),
  isochrone: async () => "unavailable",
};
// The photos that were downloaded, and what happens while one is, when a test says so.
let downloaded: number[];
let duringDownload: () => Promise<unknown>;
// Every id is a photo.
const photoSearch: PhotoSearchGateway = {
  available: true,
  search: async () => [],
  download: async (_scope, id) => {
    downloaded.push(id);
    await duringDownload();
    return { bytes: jpeg, type: "image/jpeg", credit: { photographer: `Fotograaf ${id}`, page: null }, pixabayId: id };
  },
};

beforeEach(async () => {
  vi.spyOn(console, "log").mockImplementation(() => {});
  asked = [];
  downloaded = [];
  duringDownload = async () => {};
  name = `t_${randomBytes(8).toString("hex")}`;
  server = new Pool({ ...connection, database: "test" });
  await server.query(`create database ${name}`);
  db = new Pool({ ...connection, database: name });
  dir = mkdtempSync(join(tmpdir(), "stay-options-db-"));
  store = createPictureStore(dir);
});

afterEach(async () => {
  http?.close();
  http = undefined;
  await db.end();
  await server.query(`drop database ${name}`);
  await server.end();
  vi.restoreAllMocks();
});

/** Migrates the database, serves the API on it, and logs `username` in, a new user unless there is one: sends requests with that session. */
async function start(username = "owner") {
  await migrate(db);
  // An address nothing answers at: only what the database has is shown.
  const placeDetails = createDetailsGateway({ nominatimUrl: "http://127.0.0.1:9", wikidataUrl: "http://127.0.0.1:9", pictures: store }, createDetailsCache(db));
  http = createServer(createApp(db, { router, photoSearch, placeDetails, pictures: store })).listen(0);
  url = `http://localhost:${(http.address() as AddressInfo).port}`;
  await createUser(db, username, username, "a-test-password");
  const login = await fetch(`${url}/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ username, password: "a-test-password" }),
  });
  const cookie = (login.headers.get("set-cookie") ?? "").split(";")[0]!;
  return async (method: string, path: string, body?: unknown) => {
    const response = await fetch(url + path, { method, headers: { cookie, "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
    const json = response.headers.get("content-type") === "application/json";
    return { status: response.status, body: json ? await response.json() : Buffer.from(await response.arrayBuffer()) };
  };
}

const picture = (file: string) => JSON.stringify({ file, type: "image/jpeg", author: "A", licence: "CC0", licenceUrl: null, page: null });
const summer = { name: "Zomer", startDate: "2026-07-04", endDate: "2026-07-18", travelMode: "car" };
const place = (name: string, lat: number, osmId: number) => ({ name, lat, lon: 4.9, osm: { type: "N", id: osmId }, address: `${name}straat 1`, mapsQuery: `${name}, ${name}straat 1` });
const berk = { type: "camping", place: place("De Berk", 52, 42), arrivalDate: "2026-07-05", departureDate: "2026-07-08" };
const noFacts = { priceCents: null, notes: null, url: null, availability: null };
/** A stay as the API answers it: with its chosen option, which has its type and place, and `facts` or none; and `others`, added after it. */
const withOption = <S extends { type: string; place: object }>(stay: S, facts: object = {}, id: unknown = expect.any(String), others: object[] = []) => ({
  ...stay,
  options: [{ id, chosen: true, type: stay.type, place: stay.place, ...noFacts, ...facts }, ...others],
});
const maas = { type: "hotel", place: place("Hotel Maas", 51, 43) };
const notFound = { status: 404, body: { code: "not_found" } };

test("the migration gives every stay one option, the chosen one, with its type, place and photo; ids, dates, POIs and days stay", async () => {
  // The database as the version before left it.
  const migrations = fileURLToPath(new URL("../migrations/", import.meta.url));
  const before = mkdtempSync(join(tmpdir(), "migrations-"));
  for (const file of readdirSync(migrations)) if (file < "023") cpSync(join(migrations, file), join(before, file));
  await migrate(db, pathToFileURL(`${before}/`));
  const [ofStay, ofPoi, ofTrip, ofNothing] = await Promise.all([1, 2, 3, 4].map(() => store.save(jpeg, "image/jpeg")));
  await createUser(db, "owner", "owner", "a-test-password");
  await db.query(`
    insert into trips (owner_id, name, start_date, end_date, travel_mode)
      select id, trip, '2026-07-04', '2026-07-18', 'car' from users, unnest(array['Zomer', 'Herfst']) as trip;
    insert into stays (trip_id, type, name, lat, lon, arrival_date, departure_date, osm_type, osm_id, address, maps_query) values
      (1, 'other', 'Gone', 1, 1, '2026-07-04', '2026-07-05', null, null, null, null),
      (1, 'hotel', 'Later', -33.123456789, -70.987654321, '2026-07-10', '2026-07-12', null, null, null, null),
      (1, 'camping', 'De Berk', 52.36, 4.8852, '2026-07-05', '2026-07-08', 'W', 9007199254, 'Dorpsstraat 1, ''t Zand', 'De Berk & zo, ''t Zand'),
      (2, 'bnb', 'Herfst', 50, 6, '2026-07-05', '2026-07-08', 'R', 7, 'Alleen een adres', null);
    -- So a stay's id is not that of its option by chance.
    delete from stays where name = 'Gone';
    insert into pois (trip_id, stay_id, name, lat, lon, category, source, day, day_order) values
      (1, 3, 'Second', 52, 5, 'museum', 'search', '2026-07-06', 2),
      (1, 3, 'First', 52, 5, 'museum', 'search', '2026-07-06', 1),
      (1, 3, 'No day', 52, 5, 'museum', 'search', null, null),
      (1, null, 'No stay', 52, 5, 'museum', 'search', null, null)`);
  await db.query(
    `insert into example_photos (stay_id, poi_id, trip_id, file, type, photographer, page, pixabay_id) values
       (3, null, null, $1, 'image/jpeg', 'Sanne', 'https://pixabay.com/photos/1/', 11), (null, 1, null, $2, 'image/jpeg', 'Robin', null, 12),
       (null, null, 2, $3, 'image/jpeg', 'Kim', null, 13), (null, null, null, $4, 'image/jpeg', 'Gone', null, 14)`,
    [ofStay, ofPoi, ofTrip, ofNothing],
  );
  const stays = `select s.id, s.trip_id, s.arrival_date::text, s.departure_date::text, o.type, o.name, o.lat, o.lon, o.osm_type, o.osm_id, o.address, o.maps_query`;
  const pois = "select * from pois order by id";
  const photos = (stay: string) => `select ${stay} as stay, poi_id, trip_id, file, type, photographer, page, pixabay_id from example_photos order by pixabay_id`;
  const [oldStays, oldPois, oldPhotos] = [await db.query(`${stays} from stays s join stays o using (id) order by s.id`), await db.query(pois), await db.query(photos("stay_id"))];

  const owner = await start();
  expect((await db.query(`${stays} from stays s join stay_options o on o.id = s.chosen_option_id order by s.id`)).rows).toEqual(oldStays.rows);
  expect(oldStays.rows).toHaveLength(3);
  expect((await db.query("select count(*)::int as count from stay_options")).rows).toEqual([{ count: 3 }]);
  expect((await db.query(pois)).rows).toEqual(oldPois.rows);
  expect((await db.query(photos("(select stay_id from stay_options o where o.id = option_id)"))).rows).toEqual(oldPhotos.rows);
  // The type and place are in one spot only.
  const columns = await db.query("select column_name from information_schema.columns where table_name = 'stays' order by ordinal_position");
  expect(columns.rows.map((column) => column.column_name)).toEqual(["id", "trip_id", "arrival_date", "departure_date", "chosen_option_id"]);

  // And the API answers them, photo file included, each with its option and nothing written down about it.
  const answered = await owner("GET", "/trips/1/stays");
  expect(answered.body).toEqual([
    withOption({
      id: "3", type: "camping", arrivalDate: "2026-07-05", departureDate: "2026-07-08", picture: "example",
      place: { name: "De Berk", lat: 52.36, lon: 4.8852, osm: { type: "W", id: 9007199254 }, address: "Dorpsstraat 1, 't Zand", mapsQuery: "De Berk & zo, 't Zand" },
    }),
    withOption({
      id: "2", type: "hotel", arrivalDate: "2026-07-10", departureDate: "2026-07-12", picture: null,
      place: { name: "Later", lat: -33.123456789, lon: -70.987654321, osm: null, address: null, mapsQuery: null },
    }),
  ]);
  expect((await owner("GET", "/trips/1/stays/3/example-photo")).body).toEqual({ available: true, photo: { photographer: "Sanne", page: "https://pixabay.com/photos/1/" } });
  expect(await owner("GET", "/trips/1/stays/3/example-photo/file")).toEqual({ status: 200, body: jpeg });
  // A stay added after it gets an option of its own.
  expect((await owner("POST", "/trips/2/stays", { ...berk, arrivalDate: "2026-07-10", departureDate: "2026-07-12" })).status).toBe(201);
  // Removing a stay from before still removes its photo and file, and keeps its POIs, without a day.
  expect((await owner("DELETE", "/trips/1/stays/3")).status).toBe(204);
  expect(readdirSync(dir).sort()).toEqual([ofPoi, ofTrip].sort());
  expect((await owner("GET", "/trips/1/pois")).body.map((poi: { stayId: null; day: null }) => [poi.stayId, poi.day])).toEqual(Array(4).fill([null, null]));
});

/** The owner with a trip that has the stay De Berk, with a second option that is not chosen: Hotel Maas. */
async function stayWithTwoOptions() {
  const owner = await start();
  const path = `/trips/${(await owner("POST", "/trips", summer)).body.id}`;
  const stayId: string = (await owner("POST", `${path}/stays`, berk)).body.id;
  const otherId: string = (await owner("POST", `${path}/stays/${stayId}/options`, maas)).body.id;
  return { owner, path, stay: `${path}/stays/${stayId}`, stayId, otherId };
}

test("the database itself refuses a stay without a chosen option or with another stay's, and an option whose place is not right", async () => {
  const { owner, path, stayId, otherId } = await stayWithTwoOptions();
  const secondStay = (await owner("POST", `${path}/stays`, { ...berk, arrivalDate: "2026-07-10", departureDate: "2026-07-12" })).body.id;
  const refusedBy = (constraint: string) => expect.objectContaining({ constraint });
  const guard = refusedBy("stays_chosen_option");
  await expect(db.query("insert into stays (trip_id, arrival_date, departure_date) values ($1, '2026-07-14', '2026-07-15')", [path.split("/")[2]])).rejects.toEqual(guard);
  await expect(db.query("update stays set chosen_option_id = null where id = $1", [stayId])).rejects.toMatchObject({ column: "chosen_option_id", code: "23502" });
  await expect(db.query("delete from stay_options where id = (select chosen_option_id from stays where id = $1)", [stayId])).rejects.toEqual(guard);
  await expect(db.query("update stays set chosen_option_id = $2 where id = $1", [secondStay, otherId])).rejects.toEqual(guard);
  await expect(db.query("update stay_options set stay_id = $2 where stay_id = $1", [stayId, secondStay])).rejects.toEqual(guard);
  // A stay names one option, so choosing the other leaves the first not chosen: two is not possible.
  await db.query("update stays set chosen_option_id = $2 where id = $1", [stayId, otherId]);
  expect((await owner("GET", `${path}/stays`)).body.map((each: { id: string; place: { name: string } }) => [each.id, each.place.name])).toEqual([[stayId, "Hotel Maas"], [secondStay, "De Berk"]]);

  for (const [change, constraint] of [
    ["lat = 91", "stay_options_on_earth"],
    ["lon = -181", "stay_options_on_earth"],
    ["osm_id = null, maps_query = null", "stay_options_osm_complete"],
    ["osm_type = 'X'", "stay_options_osm_valid"],
    ["osm_id = 0", "stay_options_osm_valid"],
    ["osm_type = null, osm_id = null", "stay_options_maps_query_found"],
  ] as const) {
    await expect(db.query(`update stay_options set ${change} where id = $1`, [otherId]), change).rejects.toEqual(refusedBy(constraint));
  }
});

test("everything that reads a stay follows a choice, back again too; and a change of the stay changes only that one", async () => {
  const { owner, path, stay, stayId, otherId } = await stayWithTwoOptions();
  await owner("PUT", `${path}/home`, { name: "Thuis", lat: 50, lon: 4.9 });
  await owner("POST", `${path}/pois`, { place: { name: "Museum", lat: 53, lon: 4.9 }, category: "museum", source: "map-click", stayId });
  // Both have an example photo and an object with details; only the other's object has a picture of its own.
  await owner("PUT", `${stay}/example-photo`, { id: 1 });
  await db.query("insert into example_photos (option_id, file, type, photographer, pixabay_id) values ($1, $2, 'image/jpeg', 'Fotograaf 2', 2)", [otherId, await store.save(jpeg, "image/jpeg")]);
  await db.query("insert into place_details (osm_type, osm_id, descriptions, picture) values ('N', 42, $1, null), ('N', 43, $2, $3)", [
    { en: "the campsite" },
    { en: "the hotel" },
    picture(await store.save(jpeg, "image/jpeg")),
  ]);
  /** What the API says of the stay, wherever it says something. */
  const read = async () => {
    asked = [];
    const list = (await owner("GET", `${path}/stays`)).body;
    const legs = (await owner("GET", `${path}/legs`)).body.legs as { from: { name: string }; to: { name: string } }[];
    await owner("GET", `${stay}/travel-times`);
    return {
      list,
      legs: legs.map(({ from, to }) => `${from.name} - ${to.name}`),
      asked,
      details: (await owner("GET", `${stay}/details`)).body.description,
      picture: (await owner("GET", `${stay}/picture`)).status,
      photo: (await owner("GET", `${stay}/example-photo`)).body.photo?.photographer,
      words: (await owner("POST", `${stay}/example-photo/search`, {})).body.words,
      trips: (await owner("GET", "/trips")).body.map((trip: { stays: unknown }) => trip.stays),
    };
  };
  const trips = [[{ arrivalDate: berk.arrivalDate, departureDate: berk.departureDate }]];
  const chosen = (await db.query<{ id: string }>("select chosen_option_id::text as id from stays")).rows[0]!.id;
  const first = {
    list: [withOption({ id: stayId, ...berk, picture: "example" }, {}, chosen, [{ ...maas, ...noFacts, id: otherId, chosen: false }])],
    legs: ["Thuis - De Berk", "De Berk - Thuis"],
    asked: ["50 to 52", "52 to 50", "matrix from 52", "matrix from 52", "matrix from 52"],
    details: "the campsite", picture: 404, photo: "Fotograaf 1", words: "campsite", trips,
  };
  expect(await read()).toEqual(first);
  const choose = async (id: string) => {
    asked = [];
    expect((await owner("POST", `${stay}/options/${id}/choose`)).status).toBe(200);
    // Choosing itself asks nothing: what reads the stay does.
    expect(asked).toEqual([]);
  };
  await choose(otherId);
  expect(await read()).toEqual({
    // In the order they were added, whichever is chosen.
    list: [{ ...berk, ...maas, id: stayId, picture: "place", options: [{ type: berk.type, place: berk.place, ...noFacts, id: chosen, chosen: false }, { ...maas, ...noFacts, id: otherId, chosen: true }] }],
    legs: ["Thuis - Hotel Maas", "Hotel Maas - Thuis"],
    asked: ["50 to 51", "51 to 50", "matrix from 51", "matrix from 51", "matrix from 51"],
    details: "the hotel", picture: 200, photo: "Fotograaf 2", words: "hotel", trips,
  });
  await choose(chosen);
  expect(await read()).toEqual(first);

  const others = "select * from stay_options where id = $1";
  const before = (await db.query(others, [otherId])).rows;
  const changed = { ...berk, type: "bnb", place: place("De Eik", 54, 44), departureDate: "2026-07-09" };
  const facts = { priceCents: 5000, notes: "Pitch 12", url: "https://example.com", availability: "asked" };
  expect(await owner("PUT", stay, { ...changed, ...facts })).toEqual({ status: 200, body: withOption({ id: stayId, ...changed }, facts, chosen, [{ ...maas, ...noFacts, id: otherId, chosen: false }]) });
  expect((await owner("DELETE", `${stay}/example-photo`)).status).toBe(204);
  expect((await db.query(others, [otherId])).rows).toEqual(before);
  expect((await db.query("select photographer from example_photos")).rows).toEqual([{ photographer: "Fotograaf 2" }]);
});

test.each(["stay", "trip"])("the clean-ups keep the picture and photo of an option that is not chosen, until its %s goes", async (gone) => {
  const { owner, path, stay, otherId } = await stayWithTwoOptions();
  const [own, photo, stray] = await Promise.all([1, 2, 3].map(() => store.save(jpeg, "image/jpeg")));
  await db.query("insert into place_details (osm_type, osm_id, picture) values ('N', 43, $1)", [picture(own!)]);
  await db.query("insert into example_photos (option_id, file, type, photographer, pixabay_id) values ($1, $2, 'image/jpeg', 'Sanne', 1)", [otherId, photo]);
  const poi = (await owner("POST", `${path}/pois`, { place: { name: "Museum", lat: 53, lon: 4.9 }, category: "museum", source: "map-click" })).body.id;
  // The clean-up after a change and after a removal, and the daily one over files older than an hour.
  expect((await owner("PUT", stay, { ...berk, place: place("De Eik", 54, 44) })).status).toBe(200);
  expect((await owner("DELETE", `${path}/pois/${poi}`)).status).toBe(204);
  const old = new Date(Date.now() - 2 * 60 * 60 * 1000);
  for (const file of [own, photo, stray]) utimesSync(join(dir, file!), old, old);
  expect(await sweepPictures(db, store)).toEqual([stray]);
  expect(readdirSync(dir).sort()).toEqual([own, photo].sort());

  expect((await owner("DELETE", gone === "stay" ? stay : path)).status).toBe(204);
  expect(readdirSync(dir)).toEqual([]);
  for (const table of ["stay_options", "example_photos", "place_details"]) expect((await db.query(`select from ${table}`)).rowCount, table).toBe(0);
});

/** Waits until `count` requests wait for a lock. */
const waiting = (count: number) =>
  vi.waitFor(async () => expect((await db.query("select 1 from pg_stat_activity where datname = $1 and wait_event_type = 'Lock'", [name])).rowCount).toBe(count));

/** Does `held` in a transaction of its own, starts `requests`, and lets go once all of them wait for it: they then come one after the other. */
async function atTheSameMoment<T>(held: [string, unknown[]], requests: () => Promise<T>[]): Promise<T[]> {
  const other = await db.connect();
  try {
    await other.query("begin");
    await other.query(...held);
    const started = requests();
    await waiting(started.length);
    await other.query("commit");
    return await Promise.all(started);
  } finally {
    other.release();
  }
}

/** The names of the options of the trip's stays, the chosen one of each marked. */
const names = (stays: { options: { chosen: boolean; place: { name: string } }[] }[]) => stays.map(({ options }) => options.map(({ chosen, place }) => (chosen ? `${place.name}*` : place.name)));

test("options are added last and not chosen, changed, the chosen one too, and removed; the stay, its dates and POIs stay as they are", async () => {
  const { owner, path, stay, stayId, otherId } = await stayWithTwoOptions();
  const poi = (await owner("POST", `${path}/pois`, { place: { name: "Museum", lat: 53, lon: 4.9 }, category: "museum", source: "map-click", stayId })).body;
  await owner("PUT", `${path}/pois/${poi.id}/day`, { day: "2026-07-06" });
  const pois = (await owner("GET", `${path}/pois`)).body;
  const facts = { priceCents: 0, notes: "Pitch 12\nCall", url: "https://example.com", availability: "booked" };
  const eik = { type: "bnb", place: place("De Eik", 54, 44) };
  const added = await owner("POST", `${stay}/options`, { ...eik, ...facts });
  expect(added).toEqual({ status: 201, body: { id: expect.any(String), chosen: false, ...eik, ...facts } });
  // Changing one keeps its id and its spot; what is left out is emptied.
  const changed = { type: "other", place: { name: "Bij oma", lat: 49.123456789, lon: 4.9, osm: null, address: null, mapsQuery: null } };
  expect(await owner("PUT", `${stay}/options/${otherId}`, { ...changed, ...facts })).toEqual({ status: 200, body: { id: otherId, chosen: false, ...changed, ...facts } });
  expect(await owner("PUT", `${stay}/options/${otherId}`, changed)).toEqual({ status: 200, body: { id: otherId, chosen: false, ...changed, ...noFacts } });
  const list = async () => (await owner("GET", `${path}/stays`)).body;
  const before = await list();
  expect(before).toEqual([withOption({ id: stayId, ...berk, picture: null }, {}, expect.any(String), [{ id: otherId, chosen: false, ...changed, ...noFacts }, added.body])]);
  // The chosen one through its own address: the stay's type and place are its, the dates stay.
  const chosen = before[0].options[0].id;
  expect(await owner("PUT", `${stay}/options/${chosen}`, { ...eik, ...facts })).toEqual({ status: 200, body: { id: chosen, chosen: true, ...eik, ...facts } });
  expect((await list())[0]).toMatchObject({ ...berk, ...eik });
  // And it cannot be removed, the others can.
  expect(await owner("DELETE", `${stay}/options/${chosen}`)).toEqual({ status: 409, body: { code: "option_chosen" } });
  expect((await owner("DELETE", `${stay}/options/${otherId}`)).status).toBe(204);
  expect(await owner("DELETE", `${stay}/options/${otherId}`)).toEqual(notFound);
  expect((await owner("DELETE", `${stay}/options/${added.body.id}`)).status).toBe(204);
  expect(await owner("DELETE", `${stay}/options/${chosen}`)).toEqual({ status: 409, body: { code: "option_chosen" } });
  expect(await list()).toEqual([withOption({ id: stayId, ...berk, ...eik, picture: null }, facts, chosen)]);
  expect((await owner("GET", `${path}/pois`)).body).toEqual(pois);
  expect(pois[0]).toMatchObject({ stayId, day: "2026-07-06" });
});

test("the id of a stay is not taken for that of an option, nor the other way round, nor an option for another stay's or trip's", async () => {
  const { owner, path, stay, stayId, otherId } = await stayWithTwoOptions();
  // The second stay has the number of the first one's second option, and an option with another number.
  const second = (await owner("POST", `${path}/stays`, { ...berk, place: place("De Eik", 54, 44), arrivalDate: "2026-07-10", departureDate: "2026-07-12" })).body;
  expect([stayId, otherId, second.id, second.options[0].id]).toEqual(["1", "2", "2", "3"]);
  const otherTrip = `/trips/${(await owner("POST", "/trips", summer)).body.id}`;
  const before = (await owner("GET", `${path}/stays`)).body;
  for (const address of [
    `${path}/stays/${second.id}/options/${otherId}`,
    `${stay}/options/${second.options[0].id}`,
    `${path}/stays/${second.options[0].id}/options/${second.options[0].id}`,
    `${stay}/options/999`,
    `${stay}/options/0${otherId}`,
    `${otherTrip}/stays/${stayId}/options/${otherId}`,
  ]) {
    expect(await owner("PUT", address, maas), address).toEqual(notFound);
    expect(await owner("DELETE", address), address).toEqual(notFound);
    expect(await owner("POST", `${address}/choose`), address).toEqual(notFound);
    expect(await owner("PUT", `${address}/url`, { url: "https://example.com" }), address).toEqual(notFound);
  }
  // Nor in a body: another stay's option, the stay's own number, one that is not there, and what is no id. Nothing is downloaded for them.
  for (const [of, optionId] of [[second.id, otherId], [stayId, second.options[0].id], ...["999", "0", "03", "", null, 1, [stayId], { id: stayId }].map((each) => [stayId, each])]) {
    const address = `${path}/stays/${of}`;
    const what = JSON.stringify([of, optionId]);
    // Not found, whatever is wrong with the dates.
    for (const departureDate of ["2026-07-07", "2026-07-30"]) expect(await owner("PUT", address, { ...maas, arrivalDate: "2026-07-05", departureDate, optionId }), what).toEqual(notFound);
    expect(await owner("PUT", `${address}/example-photo`, { id: 7, optionId }), what).toEqual(notFound);
    expect(await owner("DELETE", `${address}/example-photo`, { optionId }), what).toEqual(notFound);
    expect(await owner("POST", `${address}/details/refresh`, { optionId }), what).toEqual(notFound);
  }
  expect(downloaded).toEqual([]);
  for (const address of [`${path}/stays/${second.options[0].id}/options`, `${otherTrip}/stays/${stayId}/options`, "/trips/999/stays/1/options"]) {
    expect(await owner("POST", address, maas), address).toEqual(notFound);
  }
  // Reading goes through the stays.
  for (const address of [`${stay}/options`, `${stay}/options/${otherId}`]) expect(await owner("GET", address)).toEqual(notFound);
  expect((await owner("GET", `${path}/stays`)).body).toEqual(before);

  // An example photo goes to the option of the stay it was chosen for, not to the option with the stay's number.
  expect((await owner("PUT", `${path}/stays/${second.id}/example-photo`, { id: 7 })).status).toBe(200);
  expect((await db.query("select option_id::text as option from example_photos")).rows).toEqual([{ option: second.options[0].id }]);
  expect((await owner("GET", `${stay}/example-photo`)).body.photo).toBeNull();
  expect((await owner("DELETE", `${path}/stays/${second.id}/example-photo`)).status).toBe(204);
  expect(readdirSync(dir)).toEqual([]);
});

test("of two options added at the same moment to a stay with nine, one is added: ten is the most", async () => {
  const { owner, path, stay, stayId } = await stayWithTwoOptions();
  for (let index = 3; index <= 9; index++) expect((await owner("POST", `${stay}/options`, maas)).status).toBe(201);
  const trip = path.split("/")[2];
  const answers = await atTheSameMoment(["select from trips where id = $1 for update", [trip]], () => [1, 2].map(() => owner("POST", `${stay}/options`, maas)));
  expect(answers.map(({ status }) => status).sort()).toEqual([201, 409]);
  expect(answers.find(({ status }) => status === 409)!.body).toEqual({ code: "too_many_options" });
  const options = async () => (await owner("GET", `${path}/stays`)).body[0].options;
  expect(await options()).toHaveLength(10);
  // Everything else that is wrong is said first; the ten can still be changed; and another stay has room of its own.
  expect((await owner("POST", `${stay}/options`, { ...maas, availability: "maybe" })).body).toEqual({ code: "validation_failed", field: "availability", reason: "invalid" });
  const last = (await options()).at(-1).id;
  expect((await owner("PUT", `${stay}/options/${last}`, maas)).status).toBe(200);
  const second = (await owner("POST", `${path}/stays`, { ...berk, arrivalDate: "2026-07-10", departureDate: "2026-07-12" })).body.id;
  expect((await owner("POST", `${path}/stays/${second}/options`, maas)).status).toBe(201);
  // A spot that came free can be used again.
  expect((await owner("DELETE", `${stay}/options/${last}`)).status).toBe(204);
  expect((await owner("POST", `${stay}/options`, maas)).status).toBe(201);
  expect(await options()).toHaveLength(10);
  expect(stayId).toBe("1");
});

test("an option that is being chosen at the moment it is removed stays: the removal waits, and exactly one is chosen", async () => {
  const { owner, path, stay, stayId, otherId } = await stayWithTwoOptions();
  // As choosing does it: the trip, then the stay.
  const [removed] = await atTheSameMoment(
    ["with trip as materialized (select id from trips where id = $1 for update) update stays set chosen_option_id = $3 from trip where stays.id = $2", [path.split("/")[2], stayId, otherId]],
    () => [owner("DELETE", `${stay}/options/${otherId}`)],
  );
  expect(removed).toEqual({ status: 409, body: { code: "option_chosen" } });
  expect(names((await owner("GET", `${path}/stays`)).body)).toEqual([["De Berk", "Hotel Maas*"]]);
});

test.each([
  ["POST", ""],
  ["PUT", "/:id"],
  ["DELETE", "/:id"],
  ["POST", "/:id/choose"],
  ["PUT", "/:id/url"],
])("%s of an option%s waits for its stay that is being removed, and is then not found", async (method, option) => {
  const { owner, path, stay, stayId, otherId } = await stayWithTwoOptions();
  const address = `${stay}/options${option.replace(":id", otherId)}`;
  const [answer] = await atTheSameMoment(["delete from stays where id = $1", [stayId]], () => [owner(method, address, method === "DELETE" ? undefined : maas)]);
  expect(answer).toEqual(notFound);
  expect((await owner("GET", `${path}/stays`)).body).toEqual([]);
  expect((await db.query("select from stay_options")).rowCount).toBe(0);
});

test("options added, changed, chosen, given a photo and removed while the stay is saved and removed at the same moment: no deadlock, and nothing is left", async () => {
  const { owner, path } = await stayWithTwoOptions();
  for (let round = 0; round < 10; round++) {
    const { id } = (await owner("POST", `${path}/stays`, { ...berk, arrivalDate: "2026-07-10", departureDate: "2026-07-12" })).body;
    const stay = `${path}/stays/${id}`;
    const [change, remove] = [(await owner("POST", `${stay}/options`, maas)).body.id, (await owner("POST", `${stay}/options`, maas)).body.id];
    const answers = await Promise.all([
      owner("POST", `${stay}/options`, maas),
      owner("PUT", `${stay}/options/${change}`, maas),
      owner("PUT", stay, { ...berk, arrivalDate: "2026-07-10", departureDate: "2026-07-13" }),
      owner("DELETE", `${stay}/options/${remove}`),
      owner("POST", `${stay}/options/${change}/choose`),
      owner("PUT", `${stay}/example-photo`, { id: 1, optionId: change }),
      owner("PUT", `${stay}/options/${change}/url`, { url: "https://example.com" }),
      owner("DELETE", stay),
    ]);
    answers.forEach(({ status }, index) => expect([[201, 200, 200, 204, 200, 200, 200, 204][index], index === 7 ? 204 : 404]).toContain(status));
    expect(names((await owner("GET", `${path}/stays`)).body)).toEqual([["De Berk*", "Hotel Maas"]]);
  }
}, 20_000);

test("moving or removing an option removes its place's picture and its example photo when nothing else uses them, not earlier", async () => {
  const { owner, path, stay, otherId } = await stayWithTwoOptions();
  const [ofBerk, ofMaas, ofEik, photo] = await Promise.all([1, 2, 3, 4].map(() => store.save(jpeg, "image/jpeg")));
  await db.query("insert into place_details (osm_type, osm_id, picture) values ('N', 42, $1), ('N', 43, $2), ('N', 44, $3)", [picture(ofBerk!), picture(ofMaas!), picture(ofEik!)]);
  await db.query("insert into example_photos (option_id, file, type, photographer, pixabay_id) values ($1, $2, 'image/jpeg', 'Sanne', 1)", [otherId, photo]);
  const files = () => readdirSync(dir).sort();
  const eik = { type: "camping", place: place("De Eik", 54, 44) };
  // The hotel is an option twice more: of this stay and of another, and De Eik is a POI.
  const twin = (await owner("POST", `${stay}/options`, maas)).body.id;
  const second = `${path}/stays/${(await owner("POST", `${path}/stays`, { ...berk, arrivalDate: "2026-07-10", departureDate: "2026-07-12" })).body.id}`;
  const third = (await owner("POST", `${second}/options`, maas)).body.id;
  const poi = (await owner("POST", `${path}/pois`, { place: eik.place, category: "museum", source: "search" })).body.id;
  const all = [ofBerk, ofMaas, ofEik, photo].sort();

  // Moved away: the others still have the picture, and the example photo goes along with the option.
  expect((await owner("PUT", `${stay}/options/${otherId}`, eik)).status).toBe(200);
  expect((await owner("DELETE", `${stay}/options/${twin}`)).status).toBe(204);
  expect(files()).toEqual(all);
  // The last one that had it is moved: its picture goes.
  expect((await owner("PUT", `${second}/options/${third}`, eik)).status).toBe(200);
  expect(files()).toEqual(all.filter((file) => file !== ofMaas));
  // Removed: its example photo goes with it, the picture stays as long as an option or POI has the place.
  expect((await owner("DELETE", `${stay}/options/${otherId}`)).status).toBe(204);
  expect(files()).toEqual([ofBerk, ofEik].sort());
  expect((await owner("DELETE", `${second}/options/${third}`)).status).toBe(204);
  expect(files()).toEqual([ofBerk, ofEik].sort());
  expect((await owner("DELETE", `${path}/pois/${poi}`)).status).toBe(204);
  expect(files()).toEqual([ofBerk]);
});

/** The stay with two POIs on one day, the last added one first, and one without a day. */
async function stayWithPlannedPois() {
  const made = await stayWithTwoOptions();
  const { owner, path, stay, stayId } = made;
  const ids: string[] = [];
  for (const name of ["Museum", "Strand", "Markt"]) ids.push((await owner("POST", `${path}/pois`, { place: { name, lat: 53, lon: 4.9 }, category: "museum", source: "map-click", stayId })).body.id);
  for (const id of ids.slice(0, 2)) await owner("PUT", `${path}/pois/${id}/day`, { day: "2026-07-07" });
  await owner("PUT", `${stay}/days/2026-07-07`, { poiIds: [ids[1], ids[0]] });
  return { ...made, chosenId: (await owner("GET", `${path}/stays`)).body[0].options[0].id as string };
}

test("choosing another option answers the stay with its place and leaves its POIs, their days and order, its dates and its options as they are; choosing the chosen one changes nothing", async () => {
  const { owner, path, stay, stayId, otherId, chosenId } = await stayWithPlannedPois();
  const pois = (await owner("GET", `${path}/pois`)).body;
  expect(pois.map((poi: { stayId: string; day: string | null; dayOrder: number | null }) => [poi.stayId, poi.day, poi.dayOrder])).toEqual([[stayId, "2026-07-07", 2], [stayId, "2026-07-07", 1], [stayId, null, null]]);
  const before = (await owner("GET", `${path}/stays`)).body;
  const [first, second] = before[0].options;
  const after = { ...berk, ...maas, id: stayId, options: [{ ...first, chosen: false }, { ...second, chosen: true }] };
  // Twice: the second time it is the chosen one already.
  for (let time = 0; time < 2; time++) {
    expect(await owner("POST", `${stay}/options/${otherId}/choose`)).toEqual({ status: 200, body: after });
    expect((await owner("GET", `${path}/stays`)).body).toEqual([{ ...after, picture: null }]);
    expect((await owner("GET", `${path}/pois`)).body).toEqual(pois);
  }
  expect((await owner("POST", `${stay}/options/${chosenId}/choose`)).status).toBe(200);
  expect((await owner("GET", `${path}/stays`)).body).toEqual(before);
});

test("of two options chosen at the same moment the last one wins: each waits for the one before, and exactly one is chosen", async () => {
  const { owner, path, stay, otherId } = await stayWithTwoOptions();
  const thirdId = (await owner("POST", `${stay}/options`, { type: "bnb", place: place("De Eik", 54, 44) })).body.id;
  for (const [first, last, expected] of [[otherId, thirdId, ["De Berk", "Hotel Maas", "De Eik*"]], [thirdId, otherId, ["De Berk", "Hotel Maas*", "De Eik"]]] as const) {
    const answers = await atTheSameMoment(["select from trips where id = $1 for update", [path.split("/")[2]]], () => [
      owner("POST", `${stay}/options/${first}/choose`),
      waiting(1).then(() => owner("POST", `${stay}/options/${last}/choose`)),
    ]);
    expect(answers.map(({ status, body }) => [status, body.options.find((option: { chosen: boolean }) => option.chosen).id])).toEqual([[200, first], [200, last]]);
    expect(names((await owner("GET", `${path}/stays`)).body)).toEqual([expected]);
  }
});

test("an option that is being removed at the moment it is chosen is not found, and the one that was chosen stays", async () => {
  const { owner, path, stay, otherId } = await stayWithTwoOptions();
  // As removing an option does it: the trip, then the option.
  const [chosen] = await atTheSameMoment(
    ["with trip as materialized (select id from trips where id = $1 for update) delete from stay_options using trip where stay_options.id = $2", [path.split("/")[2], otherId]],
    () => [owner("POST", `${stay}/options/${otherId}/choose`)],
  );
  expect(chosen).toEqual(notFound);
  expect(names((await owner("GET", `${path}/stays`)).body)).toEqual([["De Berk*"]]);
});

test("a stay is saved for the option its form was opened for, its dates for the stay, also while another is being chosen; without one for the chosen option", async () => {
  const { owner, path, stay, stayId, otherId, chosenId } = await stayWithPlannedPois();
  const facts = { priceCents: 5000, notes: "Pitch 12", url: "https://example.com", availability: "asked" };
  const eik = { type: "bnb", place: place("De Eik", 54, 44) };
  // Someone chooses the hotel at the moment the campsite's form is saved, with a night less.
  const [saved] = await atTheSameMoment(
    ["with trip as materialized (select id from trips where id = $1 for update) update stays set chosen_option_id = $3 from trip where stays.id = $2", [path.split("/")[2], stayId, otherId]],
    () => [owner("PUT", stay, { ...eik, ...facts, arrivalDate: "2026-07-05", departureDate: "2026-07-06", optionId: chosenId })],
  );
  const expected = {
    ...maas, id: stayId, arrivalDate: "2026-07-05", departureDate: "2026-07-06",
    options: [{ ...eik, ...facts, id: chosenId, chosen: false }, { ...maas, ...noFacts, id: otherId, chosen: true }],
  };
  expect(saved).toEqual({ status: 200, body: expected });
  // The day the stay no longer has goes from its POIs, whichever option was saved.
  expect((await owner("GET", `${path}/pois`)).body.map((poi: { stayId: string; day: null }) => [poi.stayId, poi.day])).toEqual(Array(3).fill([stayId, null]));
  // Without an option it is the chosen one, as before there were options.
  expect(await owner("PUT", stay, berk)).toEqual({
    status: 200,
    body: { ...berk, id: stayId, options: [expected.options[0], { type: berk.type, place: berk.place, ...noFacts, id: otherId, chosen: true }] },
  });
  // Gone: nothing changes, the dates neither.
  await owner("DELETE", `${stay}/options/${chosenId}`);
  const before = (await owner("GET", `${path}/stays`)).body;
  expect(await owner("PUT", stay, { ...eik, arrivalDate: "2026-07-05", departureDate: "2026-07-06", optionId: chosenId })).toEqual(notFound);
  expect((await owner("GET", `${path}/stays`)).body).toEqual(before);
});

test("an example photo is chosen and removed for the option it was started for, also when another is chosen meanwhile, and is back with that option", async () => {
  const { owner, stay, otherId, chosenId } = await stayWithPlannedPois();
  const photo = async () => (await owner("GET", `${stay}/example-photo`)).body.photo?.photographer;
  const kept = async () => (await db.query("select option_id::text as option, photographer from example_photos order by option_id")).rows.map(({ option, photographer }) => [option, photographer]);
  const choose = (id: string) => owner("POST", `${stay}/options/${id}/choose`);
  duringDownload = () => choose(otherId);
  // With the option said, and without it: then the one that was chosen when it started.
  for (const [id, body] of [[1, { optionId: chosenId }], [2, {}]] as const) {
    await choose(chosenId);
    expect(await owner("PUT", `${stay}/example-photo`, { id, ...body })).toEqual({ status: 200, body: { photographer: `Fotograaf ${id}`, page: null } });
    expect(await photo()).toBeUndefined();
    expect(await kept()).toEqual([[chosenId, `Fotograaf ${id}`]]);
  }
  duringDownload = async () => {};
  expect((await owner("PUT", `${stay}/example-photo`, { id: 3 })).status).toBe(200);
  expect(await kept()).toEqual([[chosenId, "Fotograaf 2"], [otherId, "Fotograaf 3"]]);
  expect(await photo()).toBe("Fotograaf 3");
  await choose(chosenId);
  expect(await photo()).toBe("Fotograaf 2");
  expect(await owner("GET", `${stay}/example-photo/file`)).toEqual({ status: 200, body: jpeg });
  // Removed for the hotel, which is not chosen; then, without a body, for the chosen one.
  expect((await owner("DELETE", `${stay}/example-photo`, { optionId: otherId })).status).toBe(204);
  expect(await kept()).toEqual([[chosenId, "Fotograaf 2"]]);
  expect((await owner("DELETE", `${stay}/example-photo`)).status).toBe(204);
  expect(await kept()).toEqual([]);
  expect(readdirSync(dir)).toEqual([]);
});

test("a photo is not removed by a body that cannot be read, is too large or is no object: only without one it is the chosen option's", async () => {
  const { owner, stay } = await stayWithTwoOptions();
  await owner("PUT", `${stay}/example-photo`, { id: 1 });
  for (const body of ["text", 5, null, [], { optionId: "2", more: "x".repeat(100_001) }]) {
    expect(await owner("DELETE", `${stay}/example-photo`, body), JSON.stringify(body).slice(0, 20)).toEqual({ status: 400, body: { code: "invalid_request" } });
  }
  expect((await owner("GET", `${stay}/example-photo`)).body.photo.photographer).toBe("Fotograaf 1");
  expect((await owner("DELETE", `${stay}/example-photo`)).status).toBe(204);
});

test("a photo for an option that is removed while it downloads is not found, and leaves no file", async () => {
  const { owner, stay, otherId } = await stayWithTwoOptions();
  duringDownload = () => owner("DELETE", `${stay}/options/${otherId}`);
  expect(await owner("PUT", `${stay}/example-photo`, { id: 1, optionId: otherId })).toEqual(notFound);
  expect(downloaded).toEqual([1]);
  expect(readdirSync(dir)).toEqual([]);
  expect((await db.query("select from example_photos")).rowCount).toBe(0);
});

test("the website of an option is saved on its own: what someone else changed about it, its stay and the choice in the meantime stays", async () => {
  const { owner, path, stay, stayId, otherId, chosenId } = await stayWithPlannedPois();
  await owner("PUT", stay, { ...berk, priceCents: 5000, notes: "Pitch 12", url: "https://example.com/old", availability: "asked" });
  // Someone holds the trip and changes everything about the campsite, and the stay, and chooses the hotel, while the website is on its way.
  const [saved] = await atTheSameMoment(
    [
      `with trip as materialized (select id from trips where id = $1 for update),
         stay as (update stays set chosen_option_id = $3, departure_date = '2026-07-09' from trip where stays.id = $2)
       update stay_options set type = 'bnb', name = 'De Eik', lat = 54, lon = 5, osm_type = null, osm_id = null, address = 'Eikstraat 2', maps_query = null,
         price_cents = 7500, notes = 'Pitch 14', availability = 'booked' from trip where stay_options.id = $4`,
      [path.split("/")[2], stayId, otherId, chosenId],
    ],
    () => [owner("PUT", `${stay}/options/${chosenId}/url`, { url: "https://example.com/new" })],
  );
  const eik = { type: "bnb", place: { name: "De Eik", lat: 54, lon: 5, osm: null, address: "Eikstraat 2", mapsQuery: null } };
  const option = { id: chosenId, chosen: false, ...eik, priceCents: 7500, notes: "Pitch 14", url: "https://example.com/new", availability: "booked" };
  expect(saved).toEqual({ status: 200, body: option });
  const hotel = { id: otherId, chosen: true, ...maas, ...noFacts };
  const stays = async () => (await owner("GET", `${path}/stays`)).body;
  const expected = { id: stayId, ...maas, arrivalDate: "2026-07-05", departureDate: "2026-07-09", picture: null };
  expect(await stays()).toEqual([{ ...expected, options: [option, hotel] }]);
  // Nothing but a website is read from the body, and the chosen option's is saved the same way.
  expect(await owner("PUT", `${stay}/options/${otherId}/url`, { url: "https://example.com/hotel", priceCents: 1, notes: "x", type: "bnb" })).toEqual({ status: 200, body: { ...hotel, url: "https://example.com/hotel" } });
  // Null, empty and left out all mean none.
  for (const body of [{ url: null }, { url: " " }, {}]) {
    await owner("PUT", `${stay}/options/${chosenId}/url`, { url: "https://example.com/new" });
    expect(await owner("PUT", `${stay}/options/${chosenId}/url`, body)).toEqual({ status: 200, body: { ...option, url: null } });
  }
  expect(await stays()).toEqual([{ ...expected, options: [{ ...option, url: null }, { ...hotel, url: "https://example.com/hotel" }] }]);
});

test("the website of an option that is being removed is not found, and that of the other stays", async () => {
  const { owner, path, stay, otherId } = await stayWithTwoOptions();
  const [saved] = await atTheSameMoment(
    ["with trip as materialized (select id from trips where id = $1 for update) delete from stay_options using trip where stay_options.id = $2", [path.split("/")[2], otherId]],
    () => [owner("PUT", `${stay}/options/${otherId}/url`, { url: "https://example.com" })],
  );
  expect(saved).toEqual(notFound);
  expect((await owner("GET", `${path}/stays`)).body[0].options).toMatchObject([{ place: berk.place, url: null }]);
});

test("the details are read and refreshed for the option the card was shown for, also when another was chosen; without one, or without a body, for the chosen option", async () => {
  const { owner, stay, otherId, chosenId } = await stayWithPlannedPois();
  // Fetched just now: a refresh gives them as they are.
  await db.query(`insert into place_details (osm_type, osm_id, descriptions, website, opening_hours, fetched_at)
    values ('N', 42, '{}', 'https://berk.example', null, now()), ('N', 43, '{}', 'https://maas.example', null, now())`);
  const website = async (method: string, address: string, body?: unknown) => (await owner(method, `${stay}/details${address}`, body)).body.website;
  const berkId = chosenId;
  await owner("POST", `${stay}/options/${otherId}/choose`);
  expect(await website("POST", "/refresh", { optionId: berkId })).toBe("https://berk.example");
  expect(await website("POST", "/refresh", { optionId: otherId })).toBe("https://maas.example");
  expect(await website("POST", "/refresh", {})).toBe("https://maas.example");
  expect(await website("POST", "/refresh")).toBe("https://maas.example");
  expect(await website("GET", `?optionId=${berkId}`)).toBe("https://berk.example");
  expect(await website("GET", "")).toBe("https://maas.example");
  // What cannot be read may have named another option.
  for (const body of ["text", 5, null, [], { optionId: berkId, more: "x".repeat(100_001) }]) {
    expect(await owner("POST", `${stay}/details/refresh`, body), JSON.stringify(body).slice(0, 20)).toEqual({ status: 400, body: { code: "invalid_request" } });
  }
  await owner("DELETE", `${stay}/options/${berkId}`);
  expect(await owner("POST", `${stay}/details/refresh`, { optionId: berkId })).toEqual(notFound);
  for (const gone of [berkId, "", "0", "x"]) expect(await owner("GET", `${stay}/details?optionId=${gone}`), gone).toEqual(notFound);
});

test("the picture is that of the option asked for, with a name of its own for the browser's cache; without one, that of the chosen option", async () => {
  const { owner, path, stay, stayId, otherId, chosenId } = await stayWithPlannedPois();
  const hotelJpeg = Buffer.concat([jpeg, Buffer.from([2])]);
  const [ofBerk, ofMaas] = [await store.save(jpeg, "image/jpeg"), await store.save(hotelJpeg, "image/jpeg")];
  await db.query("insert into place_details (osm_type, osm_id, descriptions, picture, fetched_at) values ('N', 42, '{}', $1, now()), ('N', 43, '{}', $2, now())", [picture(ofBerk), picture(ofMaas)]);
  // The first stay's second option has the number of this stay, whose own option has another.
  const second = (await owner("POST", `${path}/stays`, { ...berk, arrivalDate: "2026-07-10", departureDate: "2026-07-12" })).body;
  expect([stayId, otherId, second.id, second.options[0].id]).toEqual(["1", "2", "2", "3"]);
  await owner("POST", `${stay}/options/${otherId}/choose`);
  expect(await owner("GET", `${stay}/picture?optionId=${chosenId}&v=0`)).toEqual({ status: 200, body: jpeg });
  expect(await owner("GET", `${stay}/picture?optionId=${otherId}&v=0`)).toEqual({ status: 200, body: hotelJpeg });
  expect(await owner("GET", `${stay}/picture`)).toEqual({ status: 200, body: hotelJpeg });
  for (const optionId of [second.options[0].id, "999", "0", "", "x"]) expect(await owner("GET", `${stay}/picture?optionId=${optionId}`), optionId).toEqual(notFound);
});
