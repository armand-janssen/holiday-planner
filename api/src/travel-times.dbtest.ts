import { randomBytes } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { Pool } from "pg";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { createApp } from "./app.ts";
import { migrate } from "./migrate.ts";
import { createRouteCache, createRouter } from "./routing.ts";
import type { TravelLimits } from "./travel-times.ts";
import { createUser } from "./users.ts";

// As in auth.dbtest.ts: every test gets its own empty database on the test stack's server.
const connection = { host: "127.0.0.1", port: Number(process.env.TEST_DB_PORT ?? 3723), user: "test", password: "test" };

let server: Pool;
let db: Pool;
let name: string;
let http: Server;
let url: string;
// An OpenRouteService of the test's own: in a matrix every pair is 2 km, in 100 s by car, 400 by
// bike and 1600 on foot. It keeps the profile and the number of destinations of what it is asked.
let ors: Server;
let asked: string[];
// The profile whose matrix fails, and the latitude of a destination no route leads to.
let failing: string | null;
let noRouteTo: number | null;

beforeEach(async () => {
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
  name = `t_${randomBytes(8).toString("hex")}`;
  server = new Pool({ ...connection, database: "test" });
  await server.query(`create database ${name}`);
  db = new Pool({ ...connection, database: name });
  await migrate(db);
  asked = [];
  failing = null;
  noRouteTo = null;
  ors = createServer(async (request, response) => {
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk as Buffer);
    const profile = request.url!.split("/").at(-1)!;
    const { locations } = JSON.parse(Buffer.concat(chunks).toString()) as { locations: [number, number][] };
    asked.push(`${profile} ${locations.length - 1}`);
    const row = (value: number) => [locations.slice(1).map(([, lat]) => (lat === noRouteTo ? null : value))];
    response.writeHead(profile === failing ? 500 : 200, { "content-type": "application/json" }).end(
      JSON.stringify({ distances: row(2000), durations: row({ "driving-car": 100, "cycling-regular": 400, "foot-walking": 1600 }[profile]!) }),
    );
  }).listen(0);
  startApp();
});

/** (Re)starts the app on the test's database and OpenRouteService, with `travelLimits` when given. */
function startApp(travelLimits?: TravelLimits) {
  if (http?.listening) http.close();
  const router = createRouter({ baseUrl: `http://localhost:${(ors.address() as AddressInfo).port}`, apiKey: "the-secret-key" }, createRouteCache(db));
  http = createServer(createApp(db, { router, travelSpeeds: { caravan: 40, camper: 40 }, travelLimits })).listen(0);
  url = `http://localhost:${(http.address() as AddressInfo).port}`;
}

afterEach(async () => {
  http.close();
  ors.closeAllConnections();
  ors.close();
  await db.end();
  await server.query(`drop database ${name}`);
  await server.end();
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

// A caravan trip: its legs go at 40 km/h at most, its travel times (72 km/h by car) do not.
const summer = { name: "Zomer", startDate: "2026-07-04", endDate: "2026-07-18", travelMode: "caravan" };
const berk = { type: "camping", place: { name: "De Berk", lat: 52.36, lon: 4.8852, osm: null, address: null, mapsQuery: null }, arrivalDate: "2026-07-05", departureDate: "2026-07-08" };
const maas = { type: "hotel", place: { name: "Hotel Maas", lat: 50.8514, lon: 5.691, osm: null, address: null, mapsQuery: null }, arrivalDate: "2026-07-10", departureDate: "2026-07-14" };
const poi = (name: string, lat: number, stayId: string | null) => ({ place: { name, lat, lon: 4.9, osm: null, address: null, mapsQuery: null }, category: "museum", source: "search", stayId });
const car = { distanceMeters: 2000, durationSeconds: 100 };
const bike = { distanceMeters: 2000, durationSeconds: 400 };
const foot = { distanceMeters: 2000, durationSeconds: 1600 };
const all = { "driving-car": car, "cycling-regular": bike, "foot-walking": foot };
const none = { status: "unavailable" };

/** The owner with a trip that has the stay De Berk: `path` is the trip's, `times` the address of the stay's travel times. */
async function tripWithStay() {
  const owner = await userWithSession("owner");
  const path = `/trips/${(await owner("POST", "/trips", summer)).body.id}`;
  const stayId: string = (await owner("POST", `${path}/stays`, berk)).body.id;
  return { owner, path, stayId, times: `${path}/stays/${stayId}/travel-times` };
}

test("the travel times of a stay: its own POIs only, by car, bike and on foot, never at the caravan's speed, from one matrix per profile asked once", async () => {
  const { owner, path, stayId, times } = await tripWithStay();
  expect(await owner("GET", times)).toEqual({ status: 200, body: [] });
  const other = (await owner("POST", `${path}/stays`, maas)).body.id;
  const museum = (await owner("POST", `${path}/pois`, poi("Museum", 52.37, stayId))).body.id;
  await owner("POST", `${path}/pois`, poi("Elders", 50.86, other));
  await owner("POST", `${path}/pois`, poi("Los", 52.4, null));
  const beach = (await owner("POST", `${path}/pois`, poi("Strand", 52.46, stayId))).body.id;
  // Nothing was asked for the stay without POIs.
  expect(asked).toEqual([]);
  const answer = { status: 200, body: [{ poiId: museum, times: all }, { poiId: beach, times: all }] };
  expect(await owner("GET", times)).toEqual(answer);
  expect(asked).toEqual(["driving-car 2", "cycling-regular 2", "foot-walking 2"]);
  expect(await owner("GET", times)).toEqual(answer);
  expect(asked).toHaveLength(3);
  // Kept without a line, as OpenRouteService gave them.
  expect((await db.query("select profile, duration_s, geometry from route_cache where to_lat = 52.37 order by duration_s")).rows).toEqual([
    { profile: "driving-car", duration_s: 100, geometry: null },
    { profile: "cycling-regular", duration_s: 400, geometry: null },
    { profile: "foot-walking", duration_s: 1600, geometry: null },
  ]);
  // The other stay has its own.
  expect((await owner("GET", `${path}/stays/${other}/travel-times`)).body).toMatchObject([{ times: all }]);
  expect(asked.slice(3)).toEqual(["driving-car 1", "cycling-regular 1", "foot-walking 1"]);
});

test("a POI or a stay that is moved, and a POI that is added, get newly calculated travel times: only those pairs are asked for", async () => {
  const { owner, path, stayId, times } = await tripWithStay();
  const museum = (await owner("POST", `${path}/pois`, poi("Museum", 52.37, stayId))).body.id;
  await owner("POST", `${path}/pois`, poi("Strand", 52.46, stayId));
  await owner("GET", times);
  await owner("PUT", `${path}/pois/${museum}`, poi("Museum", 52.38, stayId));
  expect((await owner("GET", times)).body).toHaveLength(2);
  expect(asked.slice(3)).toEqual(["driving-car 1", "cycling-regular 1", "foot-walking 1"]);
  await owner("POST", `${path}/pois`, poi("Markt", 52.35, stayId));
  expect((await owner("GET", times)).body).toHaveLength(3);
  expect(asked.slice(6)).toEqual(["driving-car 1", "cycling-regular 1", "foot-walking 1"]);
  // From another spot every pair is new.
  await owner("PUT", `${path}/stays/${stayId}`, { ...berk, place: { ...berk.place, lat: 52.3 } });
  expect((await owner("GET", times)).body).toHaveLength(3);
  expect(asked.slice(9)).toEqual(["driving-car 3", "cycling-regular 3", "foot-walking 3"]);
  // A POI at the stay's own spot is no distance, without asking.
  await owner("POST", `${path}/pois`, { ...poi("Receptie", 52.3, stayId), place: { name: "Receptie", lat: 52.300001, lon: 4.8852 } });
  const zero = { distanceMeters: 0, durationSeconds: 0 };
  expect((await owner("GET", times)).body.at(-1).times).toEqual({ "driving-car": zero, "cycling-regular": zero, "foot-walking": zero });
  expect(asked).toHaveLength(12);
});

test("only who may see the trip gets the travel times of its stays, and only with GET", async () => {
  const { owner, path, stayId, times } = await tripWithStay();
  await owner("POST", `${path}/pois`, poi("Museum", 52.37, stayId));
  const other = await userWithSession("other");
  const notFound = { status: 404, body: { code: "not_found" } };
  expect(await other("GET", times)).toEqual(notFound);
  const anonymous = await fetch(url + times);
  expect([anonymous.status, await anonymous.json()]).toEqual([401, { code: "not_authenticated" }]);
  // A stay of another trip is not a stay of this one, for its owner either.
  const othersTrip = `/trips/${(await other("POST", "/trips", summer)).body.id}`;
  const othersStay = (await other("POST", `${othersTrip}/stays`, berk)).body.id;
  expect(await owner("GET", `${path}/stays/${othersStay}/travel-times`)).toEqual(notFound);
  expect(await owner("GET", `${path}/stays/999999/travel-times`)).toEqual(notFound);
  expect(await owner("GET", `/trips/999999/stays/${stayId}/travel-times`)).toEqual(notFound);
  expect(await owner("POST", times, {})).toEqual(notFound);
  expect(await owner("GET", `${times}/1`)).toEqual(notFound);
  expect(await owner("GET", `${path}/stays/0${stayId}/travel-times`)).toEqual(notFound);
  expect(asked).toEqual([]);
});

test("when a matrix fails the answer is still 200: what is cached with its result, the rest unavailable, without another call, and nothing of the failure cached", async () => {
  const { owner, path, stayId, times } = await tripWithStay();
  const museum = (await owner("POST", `${path}/pois`, poi("Museum", 52.37, stayId))).body.id;
  failing = "driving-car";
  expect(await owner("GET", times)).toEqual({ status: 200, body: [{ poiId: museum, times: { "driving-car": none, "cycling-regular": none, "foot-walking": none } }] });
  // One failing call: the bike and the walk were not asked for.
  expect(asked).toEqual(["driving-car 1"]);
  expect((await db.query("select 1 from route_cache")).rows).toEqual([]);
  failing = null;
  expect((await owner("GET", times)).body).toEqual([{ poiId: museum, times: all }]);

  // A second POI, and the bike's matrix fails: the museum is cached, the car's new pair arrived before the failure.
  const beach = (await owner("POST", `${path}/pois`, poi("Strand", 52.46, stayId))).body.id;
  failing = "cycling-regular";
  asked.length = 0;
  expect(await owner("GET", times)).toEqual({
    status: 200,
    body: [
      { poiId: museum, times: all },
      { poiId: beach, times: { "driving-car": car, "cycling-regular": none, "foot-walking": none } },
    ],
  });
  expect(asked).toEqual(["driving-car 1", "cycling-regular 1"]);
  expect((await owner("GET", `${path}/pois`)).body).toHaveLength(2);
  failing = null;
  expect((await owner("GET", times)).body).toEqual([{ poiId: museum, times: all }, { poiId: beach, times: all }]);
  expect(asked.slice(2)).toEqual(["cycling-regular 1", "foot-walking 1"]);
});

test("a POI no route leads to says no_route per profile, is cached as that, and the others keep their times", async () => {
  const { owner, path, stayId, times } = await tripWithStay();
  const museum = (await owner("POST", `${path}/pois`, poi("Museum", 52.37, stayId))).body.id;
  const island = (await owner("POST", `${path}/pois`, poi("Eiland", 53.4, stayId))).body.id;
  noRouteTo = 53.4;
  const noRoute = { status: "no_route" };
  const answer = { status: 200, body: [{ poiId: museum, times: all }, { poiId: island, times: { "driving-car": noRoute, "cycling-regular": noRoute, "foot-walking": noRoute } }] };
  expect(await owner("GET", times)).toEqual(answer);
  noRouteTo = null;
  failing = "driving-car";
  expect(await owner("GET", times)).toEqual(answer);
  expect(asked).toHaveLength(3);
});

test("the configured limits reach the endpoint, and win over what is cached: too far is neither asked for nor taken from the cache", async () => {
  const { owner, path, stayId, times } = await tripWithStay();
  const museum = (await owner("POST", `${path}/pois`, poi("Museum", 52.37, stayId))).body.id;
  // With the default limits the 2 km of every pair has all three, and they are cached.
  expect((await owner("GET", times)).body).toEqual([{ poiId: museum, times: all }]);
  expect(asked).toEqual(["driving-car 1", "cycling-regular 1", "foot-walking 1"]);
  const tooFar = { status: "too_far" };
  // At most 1 km on foot: the walk is too far, the bike's 2 km is not, and comes from the cache.
  startApp({ walkingKm: 1, cyclingKm: 2 });
  expect((await owner("GET", times)).body).toEqual([{ poiId: museum, times: { "driving-car": car, "cycling-regular": bike, "foot-walking": tooFar } }]);
  // At most 1 km by bike too: its cached result is not given.
  startApp({ walkingKm: 1, cyclingKm: 1 });
  expect((await owner("GET", times)).body).toEqual([{ poiId: museum, times: { "driving-car": car, "cycling-regular": tooFar, "foot-walking": tooFar } }]);
  expect(asked).toHaveLength(3);
});
