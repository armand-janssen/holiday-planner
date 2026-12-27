import { randomBytes } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { Pool } from "pg";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { createApp } from "./app.ts";
import { migrate } from "./migrate.ts";
import { createUser } from "./users.ts";

// As in auth.dbtest.ts: every test gets its own empty database on the test stack's server.
const connection = { host: "127.0.0.1", port: Number(process.env.TEST_DB_PORT ?? 3723), user: "test", password: "test" };

let server: Pool;
let db: Pool;
let name: string;
let http: Server;
let url: string;

beforeEach(async () => {
  vi.spyOn(console, "log").mockImplementation(() => {});
  name = `t_${randomBytes(8).toString("hex")}`;
  server = new Pool({ ...connection, database: "test" });
  await server.query(`create database ${name}`);
  db = new Pool({ ...connection, database: name });
  await migrate(db);
  http = createServer(createApp(db)).listen(0);
  url = `http://localhost:${(http.address() as AddressInfo).port}`;
});

afterEach(async () => {
  http.close();
  await db.end();
  await server.query(`drop database ${name}`);
  await server.end();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

/** A new user, logged in: sends requests with that user's session. */
async function userWithSession(username: string) {
  await createUser(db, username, username, "a-test-password");
  const login = await fetch(`${url}/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ username, password: "a-test-password" }),
  });
  const cookie = (login.headers.get("set-cookie") ?? "").split(";")[0];
  return async (method: string, path: string, body?: unknown) => {
    const response = await fetch(url + path, {
      method,
      headers: { cookie, "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: response.status, body: response.status === 204 ? null : await response.json() };
  };
}

test.each(["Asia/Tokyo", "America/New_York", "UTC"])(
  "a trip's dates come back as the calendar dates that were sent, with the API in %s",
  async (timeZone) => {
    vi.stubEnv("TZ", timeZone);
    const send = await userWithSession("owner");
    const dates = { startDate: "2026-07-04", endDate: "2026-12-31" };
    const created = await send("POST", "/trips", { name: "Zomer", travelMode: "car", ...dates });
    expect(created).toMatchObject({ status: 201, body: dates });
    expect(await send("GET", `/trips/${created.body.id}`)).toMatchObject({ status: 200, body: dates });
    expect((await send("GET", "/trips")).body).toMatchObject([dates]);
    const moved = { startDate: "2027-01-01", endDate: "2027-01-01" };
    expect(await send("PUT", `/trips/${created.body.id}`, { name: "Zomer", travelMode: "car", ...moved })).toMatchObject({
      status: 200,
      body: moved,
    });
    const stored = await db.query("select pg_typeof(start_date)::text as type, start_date::text as day from trips");
    expect(stored.rows).toEqual([{ type: "date", day: "2027-01-01" }]);
  },
);

test("the trip list gives each trip the dates of its stays, in date order and as they were sent, and an empty list for a trip without stays", async () => {
  const owner = await userWithSession("owner");
  const trip = (await owner("POST", "/trips", { name: "Zomer", travelMode: "car", startDate: "2026-07-04", endDate: "2026-07-18" })).body;
  await owner("POST", "/trips", { name: "Herfst", travelMode: "car", startDate: "2026-10-01", endDate: "2026-10-08" });
  const stay = (arrivalDate: string, departureDate: string) => ({ type: "camping", place: { name: "Camping", lat: 50.7, lon: 1.6 }, arrivalDate, departureDate });
  expect((await owner("POST", `/trips/${trip.id}/stays`, stay("2026-07-09", "2026-07-12"))).status).toBe(201);
  expect((await owner("POST", `/trips/${trip.id}/stays`, stay("2026-07-04", "2026-07-07"))).status).toBe(201);
  expect((await owner("GET", "/trips")).body.map((listed: { stays: unknown }) => listed.stays)).toEqual([
    [
      { arrivalDate: "2026-07-04", departureDate: "2026-07-07" },
      { arrivalDate: "2026-07-09", departureDate: "2026-07-12" },
    ],
    [],
  ]);
});

test("the trip list gives each trip the dates of its crossings and nothing else of them, in date order, to whoever sees the trip only", async () => {
  const owner = await userWithSession("owner");
  const other = await userWithSession("other");
  const dates = { startDate: "2026-07-04", endDate: "2026-07-18" };
  const trip = (await owner("POST", "/trips", { name: "Zomer", travelMode: "car", ...dates })).body;
  await owner("POST", "/trips", { name: "Herfst", travelMode: "car", startDate: "2026-10-01", endDate: "2026-10-08" });
  // The same days: the other's list has the other's own trip, without a crossing of someone else.
  await other("POST", "/trips", { name: "Zomer", travelMode: "car", ...dates });
  const harbour = (name: string) => ({ name, lat: 54.3, lon: 10.1 });
  for (const [departureDate, arrivalDate] of [["2026-07-17", "2026-07-18"], ["2026-07-10", "2026-07-10"], ["2026-07-04", "2026-07-05"]])
    expect((await owner("POST", `/trips/${trip.id}/crossings`, { from: harbour("Kiel"), to: harbour("Göteborg"), departureDate, arrivalDate, departureTime: "18:45" })).status).toBe(201);
  // Two stays as well: neither multiplies the other.
  for (const [arrivalDate, departureDate] of [["2026-07-05", "2026-07-10"], ["2026-07-10", "2026-07-17"]])
    expect((await owner("POST", `/trips/${trip.id}/stays`, { type: "camping", place: harbour("Camping"), arrivalDate, departureDate })).status).toBe(201);
  const listed = (await owner("GET", "/trips")).body;
  expect(listed.map(({ crossings }: { crossings: unknown }) => crossings)).toEqual([
    [
      { departureDate: "2026-07-04", arrivalDate: "2026-07-05" },
      { departureDate: "2026-07-10", arrivalDate: "2026-07-10" },
      { departureDate: "2026-07-17", arrivalDate: "2026-07-18" },
    ],
    [],
  ]);
  expect(listed[0].stays).toHaveLength(2);
  expect((await other("GET", "/trips")).body.map(({ crossings }: { crossings: unknown }) => crossings)).toEqual([[]]);
});

test("a deleted trip is gone from the database, and someone else's delete leaves it there", async () => {
  const owner = await userWithSession("owner");
  const other = await userWithSession("other");
  const trip = { name: "Zomer", startDate: "2026-07-04", endDate: "2026-07-18", travelMode: "camper" };
  const { id } = (await owner("POST", "/trips", trip)).body;
  expect(await other("DELETE", `/trips/${id}`)).toEqual({ status: 404, body: { code: "not_found" } });
  expect((await db.query("select 1 from trips")).rows).toHaveLength(1);
  expect(await owner("DELETE", `/trips/${id}`)).toEqual({ status: 204, body: null });
  expect((await db.query("select 1 from trips")).rows).toHaveLength(0);
});

test("the database itself refuses a trip that ends before it starts", async () => {
  await createUser(db, "owner", "owner", "a-test-password");
  const insert = (startDate: string, endDate: string) =>
    db.query(
      "insert into trips (owner_id, name, start_date, end_date, travel_mode) select id, 'Zomer', $1, $2, 'car' from users",
      [startDate, endDate],
    );
  await expect(insert("2026-07-04", "2026-07-03")).rejects.toThrow("trips_end_not_before_start");
  await insert("2026-07-04", "2026-07-04");
  expect((await db.query("select 1 from trips")).rows).toHaveLength(1);
});

const summer = { name: "Zomer", startDate: "2026-07-04", endDate: "2026-07-18", travelMode: "camper" };
const home = { name: "Thuis", lat: 52.36, lon: 4.8852 };

test("a trip starts without home; home is set, changed and removed, and an edit of the trip leaves it alone", async () => {
  const owner = await userWithSession("owner");
  const created = await owner("POST", "/trips", { ...summer, home });
  // Home has its own address: a trip is created without one, whatever the body says.
  expect(created).toMatchObject({ status: 201, body: { home: null } });
  const path = `/trips/${created.body.id}`;

  expect(await owner("PUT", `${path}/home`, home)).toEqual({ status: 200, body: { id: created.body.id, ...summer, home } });
  expect((await owner("GET", path)).body.home).toEqual(home);
  expect((await owner("GET", "/trips")).body[0].home).toEqual(home);

  // Changing the trip's own fields keeps home, also when the body names another one.
  const renamed = await owner("PUT", path, { ...summer, name: "Herfst", home: null });
  expect(renamed).toMatchObject({ status: 200, body: { name: "Herfst", home } });

  const sydney = { name: "-33.85680, 151.21530", lat: -33.8568, lon: 151.2153 };
  expect(await owner("PUT", `${path}/home`, sydney)).toMatchObject({ status: 200, body: { home: sydney } });
  expect((await owner("GET", path)).body.home).toEqual(sydney);

  expect(await owner("DELETE", `${path}/home`)).toEqual({ status: 204, body: null });
  expect((await owner("GET", path)).body.home).toBeNull();
  // Removing a home that is not there is no error: the trip is as asked.
  expect(await owner("DELETE", `${path}/home`)).toEqual({ status: 204, body: null });
});

test("a refused home changes nothing", async () => {
  const owner = await userWithSession("owner");
  const path = `/trips/${(await owner("POST", "/trips", summer)).body.id}`;
  await owner("PUT", `${path}/home`, home);
  for (const refused of [{ ...home, lat: 91 }, { ...home, lon: undefined }, { ...home, lat: "52.36" }]) {
    expect(await owner("PUT", `${path}/home`, refused)).toEqual({ status: 400, body: { code: "invalid_coordinates" } });
  }
  expect(await owner("PUT", `${path}/home`, { ...home, name: "" })).toEqual({
    status: 400,
    body: { code: "validation_failed", field: "name", reason: "required" },
  });
  expect(await owner("PUT", `${path}/home`, "Thuis")).toEqual({ status: 400, body: { code: "invalid_request" } });
  expect((await owner("GET", path)).body.home).toEqual(home);
});

test("for someone else the trip does not exist, whatever home they send, and home stays as it was", async () => {
  const owner = await userWithSession("owner");
  const other = await userWithSession("other");
  const path = `/trips/${(await owner("POST", "/trips", summer)).body.id}`;
  await owner("PUT", `${path}/home`, home);
  const notFound = { status: 404, body: { code: "not_found" } };
  expect(await other("PUT", `${path}/home`, { name: "Elders", lat: 1, lon: 2 })).toEqual(notFound);
  // The same answer for a body that the owner would be refused: nothing is learnt from it.
  expect(await other("PUT", `${path}/home`, { lat: 91 })).toEqual(notFound);
  expect(await other("DELETE", `${path}/home`)).toEqual(notFound);
  expect((await owner("GET", path)).body.home).toEqual(home);
  expect(await owner("GET", `${path}/home`)).toEqual(notFound);
  expect(await owner("POST", `${path}/home`, home)).toEqual(notFound);
});

test("the database itself refuses half a home and a home that is not on earth", async () => {
  await createUser(db, "owner", "owner", "a-test-password");
  const insert = (name: string | null, lat: number | null, lon: number | null) =>
    db.query(
      `insert into trips (owner_id, name, start_date, end_date, travel_mode, home_name, home_lat, home_lon)
       select id, 'Zomer', '2026-07-04', '2026-07-04', 'car', $1, $2, $3 from users`,
      [name, lat, lon],
    );
  await expect(insert("Thuis", 52.36, null)).rejects.toThrow("trips_home_complete");
  await expect(insert(null, 52.36, 4.8852)).rejects.toThrow("trips_home_complete");
  await expect(insert("Thuis", 90.5, 4.8852)).rejects.toThrow("trips_home_on_earth");
  await expect(insert("Thuis", 52.36, -180.5)).rejects.toThrow("trips_home_on_earth");
  await insert("Thuis", -90, 180);
  await insert(null, null, null);
  expect((await db.query("select 1 from trips")).rows).toHaveLength(2);
});
