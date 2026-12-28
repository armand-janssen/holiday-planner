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
// guard of the chosen one, and a second option put straight into the database, as the API adds none yet.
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
// Every id is a photo.
const photoSearch: PhotoSearchGateway = {
  available: true,
  search: async () => [],
  download: async (_scope, id) => ({ bytes: jpeg, type: "image/jpeg", credit: { photographer: `Fotograaf ${id}`, page: null }, pixabayId: id }),
};

beforeEach(async () => {
  vi.spyOn(console, "log").mockImplementation(() => {});
  asked = [];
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
/** A stay as the API answers it: with its chosen option, which has its type and place, and `facts` or none. */
const withOption = <S extends { type: string; place: object }>(stay: S, facts: object = {}, id: unknown = expect.any(String)) => ({
  ...stay,
  options: [{ id, chosen: true, type: stay.type, place: stay.place, priceCents: null, notes: null, url: null, availability: null, ...facts }],
});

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
  const other = await db.query<{ id: string }>(
    `insert into stay_options (stay_id, type, name, lat, lon, osm_type, osm_id, address, maps_query)
     values ($1, 'hotel', 'Hotel Maas', 51, 4.9, 'N', 43, 'Hotel Maasstraat 1', 'Hotel Maas, Hotel Maasstraat 1') returning id::text`,
    [stayId],
  );
  return { owner, path, stay: `${path}/stays/${stayId}`, stayId, otherId: other.rows[0]!.id };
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

test("everything that reads a stay gives its chosen option, and a change of the stay changes only that one", async () => {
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
    list: [withOption({ id: stayId, ...berk, picture: "example" }, {}, chosen)],
    legs: ["Thuis - De Berk", "De Berk - Thuis"],
    asked: ["50 to 52", "52 to 50", "matrix from 52", "matrix from 52", "matrix from 52"],
    details: "the campsite", picture: 404, photo: "Fotograaf 1", words: "campsite", trips,
  };
  expect(await read()).toEqual(first);
  const choose = (id: string) => db.query("update stays set chosen_option_id = $2 where id = $1", [stayId, id]);
  await choose(otherId);
  expect(await read()).toEqual({
    list: [withOption({ id: stayId, ...berk, type: "hotel", place: place("Hotel Maas", 51, 43), picture: "place" }, {}, otherId)],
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
  expect(await owner("PUT", stay, { ...changed, ...facts })).toEqual({ status: 200, body: withOption({ id: stayId, ...changed }, facts, chosen) });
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
