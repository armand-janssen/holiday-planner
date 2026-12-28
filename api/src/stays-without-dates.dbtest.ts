import { randomBytes } from "node:crypto";
import { cpSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { Pool } from "pg";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { createApp } from "./app.ts";
import { migrate } from "./migrate.ts";
import type { Router } from "./routing.ts";
import { createUser } from "./users.ts";

// Stays without dates on a real database: the migration that allows them, their order, and giving and taking dates.
// As in stays.dbtest.ts: every test gets its own empty database on the test stack's server.
const connection = { host: "127.0.0.1", port: Number(process.env.TEST_DB_PORT ?? 3723), user: "test", password: "test" };

let server: Pool;
let db: Pool;
let name: string;
let http: Server | undefined;
let url: string;
// What the routing service was asked.
let asked: string[];
const travel = { distanceMeters: 1000, durationSeconds: 60 };
const router: Router = {
  route: async (from, to) => (asked.push(`${from.lat} to ${to.lat}`), { ...travel, geometry: [] }),
  matrix: async (from, to) => (asked.push(`matrix from ${from.lat}`), to.map(() => travel)),
  isochrone: async () => "unavailable",
};

beforeEach(async () => {
  vi.spyOn(console, "log").mockImplementation(() => {});
  asked = [];
  name = `t_${randomBytes(8).toString("hex")}`;
  server = new Pool({ ...connection, database: "test" });
  await server.query(`create database ${name}`);
  db = new Pool({ ...connection, database: name });
});

afterEach(async () => {
  http?.close();
  http = undefined;
  await db.end();
  await server.query(`drop database ${name}`);
  await server.end();
  vi.restoreAllMocks();
});

const summer = { name: "Zomer", startDate: "2026-07-04", endDate: "2026-07-18", travelMode: "car" };
const place = (name: string, lat = 52) => ({ name, lat, lon: 4.9, osm: null, address: null, mapsQuery: null });
const none = { arrivalDate: null, departureDate: null };
const nights = (arrivalDate: string, departureDate: string) => ({ arrivalDate, departureDate });
const stay = (name: string, dates: object = none, lat?: number) => ({ type: "camping", place: place(name, lat), ...dates });
const refused = (code: string) => ({ status: 409, body: { code } });

/** Migrates the database, serves the API on it and logs a new user in: sends requests with that session. `path` is a new trip of theirs. */
async function start() {
  await migrate(db);
  http = createServer(createApp(db, { router })).listen(0);
  url = `http://localhost:${(http.address() as AddressInfo).port}`;
  await createUser(db, "owner", "owner", "a-test-password");
  const login = await fetch(`${url}/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ username: "owner", password: "a-test-password" }),
  });
  const cookie = (login.headers.get("set-cookie") ?? "").split(";")[0]!;
  const owner = async (method: string, path: string, body?: unknown) => {
    const response = await fetch(url + path, { method, headers: { cookie, "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: response.status, body: response.status === 204 ? null : await response.json() };
  };
  const path = `/trips/${(await owner("POST", "/trips", summer)).body.id}`;
  /** Adds a stay and answers it. */
  const add = async (...args: Parameters<typeof stay>) => {
    const added = await owner("POST", `${path}/stays`, stay(...args));
    expect(added.status).toBe(201);
    return added.body;
  };
  const names = async () => (await owner("GET", `${path}/stays`)).body.map((each: { place: { name: string } }) => each.place.name);
  return { owner, path, add, names };
}

test("the migration keeps every stay, its dates, option and planned POIs, and still guards their nights", async () => {
  // The database as the version before left it.
  const migrations = fileURLToPath(new URL("../migrations/", import.meta.url));
  const before = mkdtempSync(join(tmpdir(), "migrations-"));
  for (const file of readdirSync(migrations)) if (file < "025") cpSync(join(migrations, file), join(before, file));
  await migrate(db, pathToFileURL(`${before}/`));
  rmSync(before, { recursive: true });
  await db.query(`
    insert into users (username, name, password_hash) values ('someone', 'Someone', 'x');
    insert into trips (owner_id, name, start_date, end_date, travel_mode)
      select id, trip, '2026-07-04', '2026-07-18', 'car' from users, unnest(array['Zomer', 'Herfst']) as trip;
    with stay as (insert into stays (trip_id, arrival_date, departure_date) values
      (1, '2026-07-10', '2026-07-12'), (1, '2026-07-05', '2026-07-08'), (1, '2026-07-08', '2026-07-10'), (2, '2026-07-05', '2026-07-08') returning id, chosen_option_id)
      insert into stay_options (id, stay_id, type, name, lat, lon) select chosen_option_id, id, 'camping', 'Stay ' || id, 52, 5 from stay;
    insert into pois (trip_id, stay_id, name, lat, lon, category, source, day, day_order) values
      (1, 2, 'Planned', 52, 5, 'museum', 'search', '2026-07-06', 1), (1, 2, 'No day', 52, 5, 'museum', 'search', null, null)`);
  const tables = ["select id, trip_id, arrival_date::text, departure_date::text, chosen_option_id from stays order by id", "select * from stay_options order by id", "select * from pois order by id"];
  const read = () => Promise.all(tables.map(async (query) => (await db.query(query)).rows));
  const old = await read();
  expect(old.map((rows) => rows.length)).toEqual([4, 4, 2]);

  await migrate(db);
  expect(await read()).toEqual(old);
  await expect(db.query("insert into stays (trip_id, arrival_date, departure_date) values (1, '2026-07-11', '2026-07-13')")).rejects.toMatchObject({ constraint: "stays_no_overlap" });
  await expect(db.query("update stays set departure_date = '2026-07-09' where id = 2")).rejects.toMatchObject({ constraint: "stays_no_overlap" });
});

test("the database keeps both dates of a stay or neither, and stays without dates overlap nothing", async () => {
  const { path, owner, add } = await start();
  await add("Berk", nights("2026-07-05", "2026-07-08"));
  await add("Los");
  await add("Los");
  expect((await owner("GET", `${path}/stays`)).body.map(({ arrivalDate, departureDate }: { arrivalDate: string | null; departureDate: string | null }) => [arrivalDate, departureDate])).toEqual([
    ["2026-07-05", "2026-07-08"],
    [null, null],
    [null, null],
  ]);
  for (const column of ["arrival_date", "departure_date"])
    await expect(db.query(`update stays set ${column} = null where arrival_date is not null`)).rejects.toMatchObject({ constraint: "stays_both_dates_or_neither" });
  await expect(db.query("update stays set arrival_date = '2026-07-10' where arrival_date is null")).rejects.toMatchObject({ constraint: "stays_both_dates_or_neither" });
});

test("stays without dates come after those with dates in the order they were added, also after a change, another choice and removing the first option", async () => {
  const { owner, path, add, names } = await start();
  const one = await add("One");
  await add("Two");
  await add("Later", nights("2026-07-10", "2026-07-12"));
  await add("Three");
  await add("Earlier", nights("2026-07-05", "2026-07-08"));
  expect(await names()).toEqual(["Earlier", "Later", "One", "Two", "Three"]);

  expect((await owner("PUT", `${path}/stays/${one.id}`, stay("One again"))).status).toBe(200);
  // Its new option was added after those of the others.
  const other = (await owner("POST", `${path}/stays/${one.id}/options`, { type: "hotel", place: place("One, other option") })).body;
  expect((await owner("POST", `${path}/stays/${one.id}/options/${other.id}/choose`, {})).status).toBe(200);
  expect((await owner("DELETE", `${path}/stays/${one.id}/options/${one.options[0].id}`)).status).toBe(204);
  expect(await names()).toEqual(["Earlier", "Later", "One, other option", "Two", "Three"]);
});

test("a stay gets dates by the rules of every stay, and a refusal changes nothing", async () => {
  const { owner, path, add } = await start();
  await add("Berk", nights("2026-07-05", "2026-07-08"));
  const loose = await add("Los");
  await owner("POST", `${path}/crossings`, { from: place("Kiel"), to: place("Oslo"), departureDate: "2026-07-14", arrivalDate: "2026-07-15" });
  const address = `${path}/stays/${loose.id}`;
  const list = async () => (await owner("GET", `${path}/stays`)).body;
  const before = await list();
  expect(await owner("PUT", address, stay("Moved", nights("2026-07-07", "2026-07-09")))).toEqual(refused("stay_overlaps"));
  expect(await owner("PUT", address, stay("Moved", nights("2026-07-17", "2026-07-19")))).toEqual(refused("stay_outside_trip"));
  expect(await owner("PUT", address, stay("Moved", nights("2026-07-14", "2026-07-16")))).toEqual(refused("stay_overlaps_crossing"));
  expect(await list()).toEqual(before);
  const planned = await owner("PUT", address, stay("Los", nights("2026-07-08", "2026-07-10")));
  expect(planned).toEqual({ status: 200, body: { ...loose, ...nights("2026-07-08", "2026-07-10") } });
  // Now it is in the way like any other, until its dates are taken away.
  expect(await owner("POST", `${path}/stays`, stay("Maas", nights("2026-07-09", "2026-07-11")))).toEqual(refused("stay_overlaps"));
  expect(await owner("PUT", address, stay("Los"))).toEqual({ status: 200, body: loose });
  await add("Maas", nights("2026-07-09", "2026-07-11"));
});

test("a stay whose dates are taken away keeps its POIs, which lose their day and order; those of another stay keep theirs, and the same dates do not bring the days back", async () => {
  const { owner, path, add } = await start();
  const berk = await add("Berk", nights("2026-07-05", "2026-07-08"));
  const maas = await add("Maas", nights("2026-07-10", "2026-07-12"));
  const poi = async (name: string, stayId: string, day: string | null) => {
    const { id } = (await owner("POST", `${path}/pois`, { place: place(name), category: "museum", source: "map-click", stayId })).body;
    if (day) expect((await owner("PUT", `${path}/pois/${id}/day`, { day })).status).toBe(200);
    return id;
  };
  await poi("first", berk.id, "2026-07-05");
  const second = await poi("second", berk.id, "2026-07-08");
  await poi("no day", berk.id, null);
  await poi("other", maas.id, "2026-07-11");
  const pois = async () =>
    (await owner("GET", `${path}/pois`)).body.map((each: { place: { name: string }; stayId: string; day: string | null; dayOrder: number | null }) => [each.place.name, each.stayId, each.day, each.dayOrder]).sort();
  const cleared = [
    ["first", berk.id, null, null],
    ["no day", berk.id, null, null],
    ["other", maas.id, "2026-07-11", 1],
    ["second", berk.id, null, null],
  ];
  expect((await owner("PUT", `${path}/stays/${berk.id}`, stay("Berk"))).status).toBe(200);
  expect(await pois()).toEqual(cleared);
  // Without dates it has no day to plan on.
  const outside = { status: 400, body: { code: "validation_failed", field: "day", reason: "outside_stay" } };
  expect(await owner("PUT", `${path}/pois/${second}/day`, { day: "2026-07-06" })).toEqual(outside);
  expect(await owner("PUT", `${path}/stays/${berk.id}/days/2026-07-06`, { poiIds: [] })).toEqual(outside);
  expect((await owner("PUT", `${path}/stays/${berk.id}`, stay("Berk", nights("2026-07-05", "2026-07-08")))).status).toBe(200);
  expect(await pois()).toEqual(cleared);
});

test("of two editors who give two stays the same dates at the same moment, one is refused", async () => {
  const { owner, path, add } = await start();
  const stays = [await add("One"), await add("Two")];
  for (let round = 0; round < 10; round++) {
    const answers = await Promise.all(stays.map(({ id }) => owner("PUT", `${path}/stays/${id}`, stay("Now", nights("2026-07-05", "2026-07-08")))));
    expect(answers.map(({ status }) => status).sort()).toEqual([200, 409]);
    expect(answers.find(({ status }) => status === 409)).toEqual(refused("stay_overlaps"));
    for (const { id } of stays) expect((await owner("PUT", `${path}/stays/${id}`, stay("Back"))).status).toBe(200);
  }
}, 20_000);

test("the plan does not notice a stay without dates, and nothing is asked of the routing service for it", async () => {
  const { owner, path, add } = await start();
  await owner("PUT", `${path}/home`, { name: "Thuis", lat: 50, lon: 5 });
  await add("Berk", nights("2026-07-05", "2026-07-08"), 51);
  await add("Maas", nights("2026-07-08", "2026-07-10"), 52);
  const plan = async () => [(await owner("GET", `${path}/legs`)).body, (await owner("GET", "/trips")).body];
  const before = await plan();
  expect(before[0].legs).toHaveLength(3);
  const loose = await add("Los", none, 60);
  await owner("POST", `${path}/stays/${loose.id}/options`, { type: "hotel", place: place("Other", 61) });
  await owner("POST", `${path}/pois`, { place: place("Museum", 62), category: "museum", source: "map-click", stayId: loose.id });
  asked = [];
  expect(await owner("GET", `${path}/stays/${loose.id}/travel-times`)).toEqual({ status: 200, body: [] });
  const drives = await owner("GET", `${path}/stays/${loose.id}/options/drives`);
  expect(drives).toEqual({ status: 200, body: [{ optionId: loose.options[0].id, before: null, after: null }, { optionId: expect.any(String), before: null, after: null }] });
  expect(asked).toEqual([]);
  expect(await plan()).toEqual(before);
  // Exactly the three legs there were.
  expect(asked.sort()).toEqual(["50 to 51", "51 to 52", "52 to 50"]);

  // The dates of the trip and of a crossing change as if it were not there.
  expect((await owner("PUT", path, { ...summer, startDate: "2026-07-05", endDate: "2026-07-12" })).status).toBe(200);
  expect((await owner("POST", `${path}/crossings`, { from: place("Kiel"), to: place("Oslo"), departureDate: "2026-07-10", arrivalDate: "2026-07-11" })).status).toBe(201);
  expect(await owner("PUT", path, { ...summer, startDate: "2026-07-06" })).toEqual(refused("stays_outside_trip"));
});

test("a trip with only stays without dates and no crossings has no legs, also with a home", async () => {
  const { owner, path, add } = await start();
  await owner("PUT", `${path}/home`, { name: "Thuis", lat: 50, lon: 5 });
  await add("Los");
  expect(await owner("GET", `${path}/legs`)).toEqual({ status: 200, body: { legs: [], totalDistanceMeters: 0, totalIncomplete: false } });
  expect((await owner("GET", "/trips")).body[0].stays).toEqual([]);
  expect(asked).toEqual([]);
});
