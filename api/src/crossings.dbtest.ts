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

const summer = { name: "Zomer", startDate: "2026-07-04", endDate: "2026-07-18", travelMode: "car" };
const place = (name: string, lat: number, lon: number) => ({ name, lat, lon, osm: null, address: null, mapsQuery: null });
const kiel = place("Kiel", 54.3233, 10.1394);
const goteborg = place("Göteborg", 57.7089, 11.9746);
const crossing = (departureDate: string, arrivalDate: string, departureTime: string | null = null, arrivalTime: string | null = null) => ({
  from: kiel,
  to: goteborg,
  departureDate,
  arrivalDate,
  departureTime,
  arrivalTime,
});
const stay = (arrivalDate: string, departureDate: string) => ({ type: "camping", place: place("De Berk", 58, 12), arrivalDate, departureDate });
const refused = (code: string) => ({ status: 409, body: { code } });
const notFound = { status: 404, body: { code: "not_found" } };

/** The owner's session and the address of a new trip of theirs. */
async function ownerWithTrip() {
  const owner = await userWithSession("owner");
  return { owner, path: `/trips/${(await owner("POST", "/trips", summer)).body.id}` };
}

test("a crossing is saved with both harbours, its dates and its times as typed, and removed", async () => {
  const { owner, path } = await ownerWithTrip();
  expect(await owner("GET", `${path}/crossings`)).toEqual({ status: 200, body: [] });
  const boat = {
    ...crossing("2026-07-04", "2026-07-05", "18:45", "00:00"),
    from: { ...kiel, osm: { type: "W", id: 1000000001 }, address: "Kai 1, 't Zand", mapsQuery: `Terminal "Kiel" & zo` },
  };
  const added = await owner("POST", `${path}/crossings`, boat);
  expect(added).toEqual({ status: 201, body: { id: added.body.id, ...boat } });
  expect((await owner("GET", `${path}/crossings`)).body).toEqual([added.body]);
  expect(await owner("DELETE", `${path}/crossings/${added.body.id}`)).toEqual({ status: 204, body: null });
  expect((await owner("GET", `${path}/crossings`)).body).toEqual([]);
  expect(await owner("DELETE", `${path}/crossings/${added.body.id}`)).toEqual(notFound);
});

test("a change saves everything of a crossing, a time and an address emptied too, and leaves the other crossings alone", async () => {
  const { owner, path } = await ownerWithTrip();
  const found = { ...kiel, osm: { type: "W", id: 1000000001 }, address: "Kai 1, Kiel", mapsQuery: "Kiel, Kai 1" };
  const { id } = (await owner("POST", `${path}/crossings`, { ...crossing("2026-07-04", "2026-07-05", "18:45", "09:15"), from: found })).body;
  const other = (await owner("POST", `${path}/crossings`, crossing("2026-07-10", "2026-07-11", "20:00"))).body;
  // The dates and one harbour changed, the times emptied; the harbour that is sent as it was stays as it was.
  const moved = { ...crossing("2026-07-06", "2026-07-08"), from: found, to: { ...place("Oslo", 59.9, 10.7), osm: { type: "N", id: 5 }, address: "Kade 2", mapsQuery: "Oslo, Kade 2" } };
  expect(await owner("PUT", `${path}/crossings/${id}`, moved)).toEqual({ status: 200, body: { id, ...moved } });
  expect((await owner("GET", `${path}/crossings`)).body).toEqual([{ id, ...moved }, other]);
  // The other way round, with the harbour's address, OpenStreetMap object and text for Google Maps gone.
  const back = { ...crossing("2026-07-04", "2026-07-04", "00:00", "23:59"), from: moved.to, to: kiel };
  expect(await owner("PUT", `${path}/crossings/${id}`, back)).toEqual({ status: 200, body: { id, ...back } });
  expect((await owner("GET", `${path}/crossings`)).body).toEqual([{ id, ...back }, other]);
});

test("a changed crossing does not conflict with itself; one the date rule refuses stays as it was", async () => {
  const { owner, path } = await ownerWithTrip();
  await owner("POST", `${path}/stays`, stay("2026-07-08", "2026-07-10"));
  await owner("POST", `${path}/crossings`, crossing("2026-07-12", "2026-07-13"));
  const { id } = (await owner("POST", `${path}/crossings`, crossing("2026-07-04", "2026-07-06", "18:45"))).body;
  const change = (from: string, to: string) => owner("PUT", `${path}/crossings/${id}`, crossing(from, to));
  // In its own nights, and up to the stay.
  expect((await change("2026-07-05", "2026-07-06")).status).toBe(200);
  expect((await change("2026-07-05", "2026-07-08")).status).toBe(200);
  const before = (await owner("GET", `${path}/crossings`)).body;
  expect(await change("2026-07-03", "2026-07-05")).toEqual(refused("crossing_outside_trip"));
  expect(await change("2026-07-18", "2026-07-19")).toEqual(refused("crossing_outside_trip"));
  expect(await change("2026-07-07", "2026-07-09")).toEqual(refused("crossing_overlaps"));
  expect(await change("2026-07-09", "2026-07-09")).toEqual(refused("crossing_overlaps"));
  expect(await change("2026-07-11", "2026-07-13")).toEqual(refused("crossing_overlaps"));
  expect((await owner("GET", `${path}/crossings`)).body).toEqual(before);
});

test("crossings are listed in the order of the journey, those of one day by departure time, without a time last, then as added", async () => {
  const { owner, path } = await ownerWithTrip();
  const ids: string[] = [];
  const ferries = [["2026-07-17", "2026-07-18", null], ["2026-07-09", "2026-07-09", null], ["2026-07-09", "2026-07-09", null], ["2026-07-09", "2026-07-09", "18:30"], ["2026-07-09", "2026-07-09", "09:05"], ["2026-07-04", "2026-07-05", "20:00"]] as const;
  for (const [from, to, time] of ferries) ids.push((await owner("POST", `${path}/crossings`, crossing(from, to, time))).body.id);
  const listed = (await owner("GET", `${path}/crossings`)).body.map(({ id }: { id: string }) => ids.indexOf(id));
  expect(listed).toEqual([5, 4, 3, 1, 2, 0]);
});

test.each(["Asia/Tokyo", "America/New_York"])("a crossing's dates and times come back as they were sent, with the API in %s", async (timeZone) => {
  vi.stubEnv("TZ", timeZone);
  const { owner, path } = await ownerWithTrip();
  const boat = crossing("2026-07-04", "2026-07-05", "23:59", "00:01");
  await owner("POST", `${path}/crossings`, boat);
  expect((await owner("GET", `${path}/crossings`)).body).toMatchObject([boat]);
});

test("a crossing outside the trip or in a night of a stay or another crossing is refused, and nothing is saved", async () => {
  const { owner, path } = await ownerWithTrip();
  await owner("POST", `${path}/stays`, stay("2026-07-05", "2026-07-09"));
  const boat = await owner("POST", `${path}/crossings`, crossing("2026-07-10", "2026-07-12"));
  expect(boat.status).toBe(201);
  const add = (from: string, to: string) => owner("POST", `${path}/crossings`, crossing(from, to));
  expect(await add("2026-07-03", "2026-07-04")).toEqual(refused("crossing_outside_trip"));
  expect(await add("2026-07-18", "2026-07-19")).toEqual(refused("crossing_outside_trip"));
  expect(await add("2026-07-04", "2026-07-06")).toEqual(refused("crossing_overlaps"));
  expect(await add("2026-07-07", "2026-07-07")).toEqual(refused("crossing_overlaps"));
  expect(await add("2026-07-11", "2026-07-11")).toEqual(refused("crossing_overlaps"));
  expect(await add("2026-07-11", "2026-07-13")).toEqual(refused("crossing_overlaps"));
  expect((await owner("GET", `${path}/crossings`)).body).toEqual([boat.body]);
  // Within one day on the day the stay starts, the day it ends and twice between two steps; at night up to the stay.
  for (const [from, to] of [["2026-07-05", "2026-07-05"], ["2026-07-09", "2026-07-09"], ["2026-07-13", "2026-07-13"], ["2026-07-13", "2026-07-13"], ["2026-07-04", "2026-07-05"]]) {
    expect((await add(from!, to!)).status, `${from} ${to}`).toBe(201);
  }
});

test("a stay in a night on board or around a crossing is refused, when it is added and when it is changed", async () => {
  const { owner, path } = await ownerWithTrip();
  await owner("POST", `${path}/crossings`, crossing("2026-07-04", "2026-07-05"));
  await owner("POST", `${path}/crossings`, crossing("2026-07-10", "2026-07-10"));
  const overlaps = refused("stay_overlaps_crossing");
  expect(await owner("POST", `${path}/stays`, stay("2026-07-04", "2026-07-06"))).toEqual(overlaps);
  expect(await owner("POST", `${path}/stays`, stay("2026-07-08", "2026-07-12"))).toEqual(overlaps);
  const added = await owner("POST", `${path}/stays`, stay("2026-07-05", "2026-07-10"));
  expect(added.status).toBe(201);
  expect(await owner("PUT", `${path}/stays/${added.body.id}`, stay("2026-07-05", "2026-07-11"))).toEqual(overlaps);
  expect((await owner("GET", `${path}/stays`)).body).toMatchObject([stay("2026-07-05", "2026-07-10")]);
});

test("the trip dates cannot be changed so that a crossing falls outside them; a stay outside is said first", async () => {
  const { owner, path } = await ownerWithTrip();
  await owner("POST", `${path}/crossings`, crossing("2026-07-05", "2026-07-06"));
  await owner("POST", `${path}/crossings`, crossing("2026-07-16", "2026-07-16"));
  expect(await owner("PUT", path, { ...summer, startDate: "2026-07-06" })).toEqual(refused("crossings_outside_trip"));
  expect(await owner("PUT", path, { ...summer, endDate: "2026-07-15" })).toEqual(refused("crossings_outside_trip"));
  expect((await owner("GET", path)).body).toMatchObject(summer);
  await owner("POST", `${path}/stays`, stay("2026-07-14", "2026-07-16"));
  expect(await owner("PUT", path, { ...summer, endDate: "2026-07-15" })).toEqual(refused("stays_outside_trip"));
  const tight = { ...summer, startDate: "2026-07-05", endDate: "2026-07-16" };
  expect(await owner("PUT", path, tight)).toMatchObject({ status: 200, body: tight });
});

test("a crossing belongs to the trip in the address, and goes with that trip only", async () => {
  const { owner, path } = await ownerWithTrip();
  const otherPath = `/trips/${(await owner("POST", "/trips", summer)).body.id}`;
  const { id } = (await owner("POST", `${path}/crossings`, crossing("2026-07-04", "2026-07-05"))).body;
  const kept = (await owner("POST", `${otherPath}/crossings`, crossing("2026-07-04", "2026-07-05"))).body;
  expect(await owner("DELETE", `${otherPath}/crossings/${id}`)).toEqual(notFound);
  // Not found, whatever the new dates would be.
  for (const wrong of [`${otherPath}/crossings/${id}`, `${path}/crossings/0${id}`, `${path}/crossings/999999999`, `${path}/crossings`])
    for (const dates of [crossing("2026-07-08", "2026-07-09"), crossing("2026-07-01", "2026-07-02")]) expect(await owner("PUT", wrong, dates), wrong).toEqual(notFound);
  expect(await owner("DELETE", `${path}/crossings/0${id}`)).toEqual(notFound);
  expect(await owner("DELETE", `${path}/crossings`)).toEqual(notFound);
  expect((await owner("GET", `${path}/crossings`)).body).toMatchObject([crossing("2026-07-04", "2026-07-05")]);
  expect((await owner("GET", `${otherPath}/crossings`)).body).toEqual([kept]);
  expect(await owner("DELETE", path)).toEqual({ status: 204, body: null });
  expect((await db.query("select id::text from crossings")).rows).toEqual([{ id: kept.id }]);
  expect(await owner("GET", `${path}/crossings`)).toEqual(notFound);
  expect(await owner("POST", `${path}/crossings`, crossing("2026-07-04", "2026-07-05"))).toEqual(notFound);
});

test("the database itself refuses a crossing that arrives before it departs, a harbour that is not on earth and half an OpenStreetMap object", async () => {
  const { owner, path } = await ownerWithTrip();
  await owner("POST", `${path}/crossings`, crossing("2026-07-04", "2026-07-05"));
  for (const [change, constraint] of [
    ["arrival_date = '2026-07-03'", "crossings_not_before_departure"],
    ["from_lat = 91", "crossings_on_earth"],
    ["to_lon = 181", "crossings_on_earth"],
    ["from_osm_type = 'W'", "crossings_osm_complete"],
    ["to_osm_type = 'X', to_osm_id = 1", "crossings_osm_valid"],
    ["to_maps_query = 'x'", "crossings_maps_query_found"],
  ])
    await expect(db.query(`update crossings set ${change}`), change).rejects.toMatchObject({ constraint });
});

test("a stay and a crossing, or two crossings, in the same night sent at the same moment: one is saved", async () => {
  const { owner, path } = await ownerWithTrip();
  for (let round = 0; round < 10; round++) {
    const answers = await Promise.all([
      owner("POST", `${path}/stays`, stay("2026-07-06", "2026-07-08")),
      owner("POST", `${path}/crossings`, crossing("2026-07-07", "2026-07-08")),
      owner("POST", `${path}/crossings`, crossing("2026-07-07", "2026-07-09")),
    ]);
    expect(answers.map(({ status }) => status).sort()).toEqual([201, 409, 409]);
    // The first is a stay, the others crossings: each is refused with its own code.
    if (answers[0].status === 409) expect(answers[0].body.code).toBe("stay_overlaps_crossing");
    for (const { status, body } of answers.slice(1)) if (status === 409) expect(body.code).toBe("crossing_overlaps");
    const saved = answers.findIndex(({ status }) => status === 201);
    await owner("DELETE", `${path}/${saved === 0 ? "stays" : "crossings"}/${answers[saved]!.body.id}`);
  }
}, 20_000);

test("a crossing and a stay moved into the same night at the same moment: one of the two is refused", async () => {
  const { owner, path } = await ownerWithTrip();
  const boat = (await owner("POST", `${path}/crossings`, crossing("2026-07-04", "2026-07-05"))).body;
  const night = (await owner("POST", `${path}/stays`, stay("2026-07-10", "2026-07-11"))).body;
  for (let round = 0; round < 10; round++) {
    const [moved, stayed] = await Promise.all([
      owner("PUT", `${path}/crossings/${boat.id}`, crossing("2026-07-07", "2026-07-08")),
      owner("PUT", `${path}/stays/${night.id}`, stay("2026-07-07", "2026-07-08")),
    ]);
    expect([[200, 409], [409, 200]]).toContainEqual([moved.status, stayed.status]);
    expect((moved.status === 200 ? stayed : moved).body.code).toBe(moved.status === 200 ? "stay_overlaps_crossing" : "crossing_overlaps");
    expect((await owner("PUT", `${path}/crossings/${boat.id}`, crossing("2026-07-04", "2026-07-05"))).status).toBe(200);
    expect((await owner("PUT", `${path}/stays/${night.id}`, stay("2026-07-10", "2026-07-11"))).status).toBe(200);
  }
}, 20_000);

test("a crossing and a change of the trip dates that excludes it, sent at the same moment: one of the two is refused", async () => {
  const { owner, path } = await ownerWithTrip();
  for (let round = 0; round < 10; round++) {
    const [added, shortened] = await Promise.all([
      owner("POST", `${path}/crossings`, crossing("2026-07-17", "2026-07-18")),
      owner("PUT", path, { ...summer, endDate: "2026-07-12" }),
    ]);
    expect([[201, 409], [409, 200]]).toContainEqual([added.status, shortened.status]);
    expect((added.status === 201 ? shortened : added).body.code).toBe(added.status === 201 ? "crossings_outside_trip" : "crossing_outside_trip");
    if (added.status === 201) await owner("DELETE", `${path}/crossings/${added.body.id}`);
    else await owner("PUT", path, summer);
  }
}, 20_000);
