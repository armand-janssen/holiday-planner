import { randomBytes } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import type { TravelSpeeds } from "@holiday-planner/shared";
import { Pool } from "pg";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { createApp } from "./app.ts";
import { migrate } from "./migrate.ts";
import { createRouteCache, createRouter } from "./routing.ts";
import { createUser } from "./users.ts";

// As in auth.dbtest.ts: every test gets its own empty database on the test stack's server.
const connection = { host: "127.0.0.1", port: Number(process.env.TEST_DB_PORT ?? 3723), user: "test", password: "test" };

let server: Pool;
let db: Pool;
let name: string;
let http: Server;
let url: string;
// An OpenRouteService of the test's own: every route is 100 km and an hour, and it counts what it is asked.
let ors: Server;
let asked: number;
let routes: string[];
let orsStatus: number;
// The latitude of a starting point that OpenRouteService finds no route from.
let noRouteFrom: number | null;

beforeEach(async () => {
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
  name = `t_${randomBytes(8).toString("hex")}`;
  server = new Pool({ ...connection, database: "test" });
  await server.query(`create database ${name}`);
  db = new Pool({ ...connection, database: name });
  await migrate(db);
  asked = 0;
  routes = [];
  orsStatus = 200;
  noRouteFrom = null;
  ors = createServer(async (request, response) => {
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk as Buffer);
    const { coordinates } = JSON.parse(Buffer.concat(chunks).toString()) as { coordinates: [number, number][] };
    asked++;
    routes.push(coordinates.map(([lon, lat]) => `${lat},${lon}`).join(" > "));
    if (coordinates[0]![1] === noRouteFrom) {
      return void response.writeHead(404, { "content-type": "application/json" }).end(JSON.stringify({ error: { code: 2009, message: "Route could not be found" } }));
    }
    response.writeHead(orsStatus, { "content-type": "application/json" }).end(
      JSON.stringify({
        type: "FeatureCollection",
        features: [{ type: "Feature", properties: { summary: { distance: 100000, duration: 3600 } }, geometry: { type: "LineString", coordinates } }],
      }),
    );
  }).listen(0);
  startApp();
});

/** (Re)starts the app on the test's database and OpenRouteService, with `travelSpeeds` and with a user's share of it a minute (`userShare`) when given. */
function startApp(travelSpeeds?: TravelSpeeds, userShare: { userRequestsPerMinute?: number; now?: () => number } = {}) {
  if (http?.listening) http.close();
  const router = createRouter({ baseUrl: `http://localhost:${(ors.address() as AddressInfo).port}`, apiKey: "the-secret-key", ...userShare }, createRouteCache(db));
  http = createServer(createApp(db, { router, travelSpeeds })).listen(0);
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

const summer = { name: "Zomer", startDate: "2026-07-04", endDate: "2026-07-18", travelMode: "car" };
const home = { name: "Thuis", lat: 52.08, lon: 4.3 };
const berk = { name: "De Berk", lat: 52.36, lon: 4.8852 };
const maas = { name: "Hotel Maas", lat: 50.8514, lon: 5.691 };
const stay = (place: typeof berk, arrivalDate: string, departureDate: string) => ({ type: "camping", place, arrivalDate, departureDate });
const leg = (from: typeof berk, to: typeof berk, durationSeconds = 3600) => ({
  from,
  to,
  distanceMeters: 100000,
  durationSeconds,
  geometry: [{ lat: from.lat, lon: from.lon }, { lat: to.lat, lon: to.lon }],
});

test("the legs of a trip: none until there are two points, then stay to stay, and with a home from and to it", async () => {
  const owner = await userWithSession("owner");
  const path = `/trips/${(await owner("POST", "/trips", summer)).body.id}`;
  const nothing = { status: 200, body: { legs: [], totalDistanceMeters: 0, totalIncomplete: false } };
  expect(await owner("GET", `${path}/legs`)).toEqual(nothing);
  // Added first, but it arrives last.
  await owner("POST", `${path}/stays`, stay(maas, "2026-07-10", "2026-07-14"));
  expect(await owner("GET", `${path}/legs`)).toEqual(nothing);
  expect(asked).toBe(0);
  const first = await owner("POST", `${path}/stays`, stay(berk, "2026-07-05", "2026-07-08"));
  expect(await owner("GET", `${path}/legs`)).toEqual({ status: 200, body: { legs: [leg(berk, maas)], totalDistanceMeters: 100000, totalIncomplete: false } });

  await owner("PUT", `${path}/home`, home);
  const withHome = { status: 200, body: { legs: [leg(home, berk), leg(berk, maas), leg(maas, home)], totalDistanceMeters: 300000, totalIncomplete: false } };
  expect(await owner("GET", `${path}/legs`)).toEqual(withHome);
  // Three routes, each asked from OpenRouteService once.
  expect(asked).toBe(3);
  expect(await owner("GET", `${path}/legs`)).toEqual(withHome);
  expect(asked).toBe(3);

  // A stay that is moved gets new routes to and from it; the others are still the cached ones.
  const moved = { name: "De Berk", lat: 52.5, lon: 4.9 };
  await owner("PUT", `${path}/stays/${first.body.id}`, stay(moved, "2026-07-05", "2026-07-08"));
  expect((await owner("GET", `${path}/legs`)).body.legs).toEqual([leg(home, moved), leg(moved, maas), leg(maas, home)]);
  expect(asked).toBe(5);
  // The same for a home that is moved, and for a trip without its home.
  await owner("PUT", `${path}/home`, { ...home, lat: 52.09 });
  expect((await owner("GET", `${path}/legs`)).body.legs).toHaveLength(3);
  expect(asked).toBe(7);
  await owner("DELETE", `${path}/home`);
  expect((await owner("GET", `${path}/legs`)).body).toEqual({ legs: [leg(moved, maas)], totalDistanceMeters: 100000, totalIncomplete: false });
  expect(asked).toBe(7);
});

test("changing the travel mode changes the travel times, not the distances, without asking OpenRouteService again; so does changing the speeds", async () => {
  const owner = await userWithSession("owner");
  const path = `/trips/${(await owner("POST", "/trips", summer)).body.id}`;
  await owner("POST", `${path}/stays`, stay(berk, "2026-07-05", "2026-07-08"));
  await owner("POST", `${path}/stays`, stay(maas, "2026-07-10", "2026-07-14"));
  expect((await owner("GET", `${path}/legs`)).body).toEqual({ legs: [leg(berk, maas, 3600)], totalDistanceMeters: 100000, totalIncomplete: false });
  await owner("PUT", path, { ...summer, travelMode: "caravan" });
  expect((await owner("GET", `${path}/legs`)).body).toEqual({ legs: [leg(berk, maas, 4500)], totalDistanceMeters: 100000, totalIncomplete: false });
  await owner("PUT", path, { ...summer, travelMode: "camper" });
  expect((await owner("GET", `${path}/legs`)).body).toEqual({ legs: [leg(berk, maas, 3600)], totalDistanceMeters: 100000, totalIncomplete: false });
  // Started again with other speeds, every time follows, also of a route that was cached before.
  startApp({ caravan: 50, camper: 90 });
  expect((await owner("GET", `${path}/legs`)).body).toEqual({ legs: [leg(berk, maas, 4000)], totalDistanceMeters: 100000, totalIncomplete: false });
  await owner("PUT", path, { ...summer, travelMode: "caravan" });
  expect((await owner("GET", `${path}/legs`)).body).toEqual({ legs: [leg(berk, maas, 7200)], totalDistanceMeters: 100000, totalIncomplete: false });
  await owner("PUT", path, summer);
  expect((await owner("GET", `${path}/legs`)).body).toEqual({ legs: [leg(berk, maas, 3600)], totalDistanceMeters: 100000, totalIncomplete: false });
  expect(asked).toBe(1);
  // The cache holds the car's route, whatever the travel mode was when it was asked for.
  const cached = await db.query("select profile, duration_s from route_cache");
  expect(cached.rows).toEqual([{ profile: "driving-car", duration_s: 3600 }]);
});

test("only who may see the trip gets its legs, and only with GET", async () => {
  const owner = await userWithSession("owner");
  const other = await userWithSession("other");
  const path = `/trips/${(await owner("POST", "/trips", summer)).body.id}`;
  await owner("POST", `${path}/stays`, stay(berk, "2026-07-05", "2026-07-08"));
  await owner("POST", `${path}/stays`, stay(maas, "2026-07-10", "2026-07-14"));
  expect(await other("GET", `${path}/legs`)).toEqual({ status: 404, body: { code: "not_found" } });
  const anonymous = await fetch(`${url}${path}/legs`);
  expect([anonymous.status, await anonymous.json()]).toEqual([401, { code: "not_authenticated" }]);
  // Neither of them made the API ask for a route.
  expect(asked).toBe(0);
  expect(await owner("GET", "/trips/999999/legs")).toEqual({ status: 404, body: { code: "not_found" } });
  expect(await owner("POST", `${path}/legs`, {})).toEqual({ status: 404, body: { code: "not_found" } });
  expect(await owner("GET", `${path}/legs/1`)).toEqual({ status: 404, body: { code: "not_found" } });
});

test("when OpenRouteService fails the answer is still 200: cached legs with their routes, the others unavailable, and nothing of the failure is cached", async () => {
  const owner = await userWithSession("owner");
  const path = `/trips/${(await owner("POST", "/trips", summer)).body.id}`;
  await owner("POST", `${path}/stays`, stay(berk, "2026-07-05", "2026-07-08"));
  await owner("POST", `${path}/stays`, stay(maas, "2026-07-10", "2026-07-14"));
  orsStatus = 500;
  // Nothing cached yet. The status alone: nothing of OpenRouteService's answer or the key.
  const allMissing = { status: 200, body: { legs: [{ from: berk, to: maas, status: "unavailable" }], totalDistanceMeters: 0, totalIncomplete: true } };
  expect(await owner("GET", `${path}/legs`)).toEqual(allMissing);
  expect((await owner("GET", `${path}/stays`)).body).toHaveLength(2);
  expect((await db.query("select 1 from route_cache")).rows).toEqual([]);
  orsStatus = 200;
  expect((await owner("GET", `${path}/legs`)).body.legs).toEqual([leg(berk, maas)]);
  expect(asked).toBe(2);

  // With a home there are three legs, of which the middle one is cached.
  await owner("PUT", `${path}/home`, home);
  orsStatus = 403;
  expect(await owner("GET", `${path}/legs`)).toEqual({
    status: 200,
    body: {
      legs: [{ from: home, to: berk, status: "unavailable" }, leg(berk, maas), { from: maas, to: home, status: "unavailable" }],
      totalDistanceMeters: 100000,
      totalIncomplete: true,
    },
  });
  expect((await db.query("select 1 from route_cache")).rows).toHaveLength(1);
  // The two missing routes were asked for at the same moment, and are asked for again once OpenRouteService answers.
  expect(asked).toBe(4);
  orsStatus = 200;
  expect((await owner("GET", `${path}/legs`)).body).toMatchObject({ totalDistanceMeters: 300000, totalIncomplete: false });
  expect(asked).toBe(6);
});

test("a leg without a route says no_route, is cached as that, and leaves the total incomplete", async () => {
  const owner = await userWithSession("owner");
  const path = `/trips/${(await owner("POST", "/trips", summer)).body.id}`;
  await owner("POST", `${path}/stays`, stay(berk, "2026-07-05", "2026-07-08"));
  await owner("POST", `${path}/stays`, stay(maas, "2026-07-10", "2026-07-14"));
  await owner("PUT", `${path}/home`, home);
  noRouteFrom = maas.lat;
  const answer = {
    status: 200,
    body: { legs: [leg(home, berk), leg(berk, maas), { from: maas, to: home, status: "no_route" }], totalDistanceMeters: 200000, totalIncomplete: true },
  };
  expect(await owner("GET", `${path}/legs`)).toEqual(answer);
  expect(asked).toBe(3);
  // From the cache from now on, also when OpenRouteService would give a route or is down.
  noRouteFrom = null;
  expect(await owner("GET", `${path}/legs`)).toEqual(answer);
  orsStatus = 500;
  expect(await owner("GET", `${path}/legs`)).toEqual(answer);
  expect(asked).toBe(3);
});

const kiel = { name: "Kiel", lat: 54.3233, lon: 10.1394 };
const goteborg = { name: "Göteborg", lat: 57.7089, lon: 11.9746 };
const tour = { name: "Tour Eiffel", lat: 48.8584, lon: 2.2945 };
const crossing = (from: typeof kiel, to: typeof kiel, departureDate: string, arrivalDate: string, departureTime?: string) => ({ from, to, departureDate, arrivalDate, departureTime });

test("the legs go over a crossing: to its departure harbour and on from its arrival harbour, with new legs after each change and never a route for the crossing itself", async () => {
  const owner = await userWithSession("owner");
  const path = `/trips/${(await owner("POST", "/trips", { ...summer, travelMode: "caravan" })).body.id}`;
  await owner("PUT", `${path}/home`, home);
  const legs = async () => (await owner("GET", `${path}/legs`)).body;
  // Crossings without stays have legs too.
  const boat = await owner("POST", `${path}/crossings`, crossing({ ...kiel, address: "Kai 1" } as typeof kiel, goteborg, "2026-07-04", "2026-07-05"));
  expect(await legs()).toEqual({ legs: [leg(home, kiel, 4500), leg(goteborg, home, 4500)], totalDistanceMeters: 200000, totalIncomplete: false });
  const first = await owner("POST", `${path}/stays`, stay(berk, "2026-07-05", "2026-07-08"));
  const answer = { legs: [leg(home, kiel, 4500), leg(goteborg, berk, 4500), leg(berk, home, 4500)], totalDistanceMeters: 300000, totalIncomplete: false };
  expect(await legs()).toEqual(answer);
  // From the cache the second time: four routes were asked for, each once.
  expect(await legs()).toEqual(answer);
  expect(asked).toBe(4);

  // Moved to after the stay, and with another arrival harbour.
  await owner("PUT", `${path}/crossings/${boat.body.id}`, crossing(kiel, maas, "2026-07-08", "2026-07-09"));
  expect((await legs()).legs).toEqual([leg(home, berk, 4500), leg(berk, kiel, 4500), leg(maas, home, 4500)]);
  await owner("PUT", `${path}/stays/${first.body.id}`, stay(berk, "2026-07-09", "2026-07-12"));
  expect((await legs()).legs).toEqual([leg(home, kiel, 4500), leg(maas, berk, 4500), leg(berk, home, 4500)]);
  await owner("DELETE", `${path}/crossings/${boat.body.id}`);
  expect((await legs()).legs).toEqual([leg(home, berk, 4500), leg(berk, home, 4500)]);
  const at = ({ lat, lon }: typeof kiel) => `${lat},${lon}`;
  // The drive to the harbour was asked for, in the form the two crossings below are looked for in.
  expect(routes).toContain(`${at(home)} > ${at(kiel)}`);
  expect(routes).not.toContain(`${at(kiel)} > ${at(goteborg)}`);
  expect(routes).not.toContain(`${at(kiel)} > ${at(maas)}`);
});

test("two crossings on one day go by departure time, one without a time last; a drive from a harbour without a route says so and is cached as that", async () => {
  const owner = await userWithSession("owner");
  const path = `/trips/${(await owner("POST", "/trips", summer)).body.id}`;
  const day = "2026-07-08";
  await owner("POST", `${path}/crossings`, crossing(maas, kiel, day, day));
  await owner("POST", `${path}/crossings`, crossing(goteborg, tour, day, day, "18:00"));
  await owner("POST", `${path}/crossings`, crossing(kiel, maas, day, day, "09:00"));
  await owner("POST", `${path}/stays`, stay(berk, "2026-07-05", day));
  const answer = { legs: [leg(berk, kiel), leg(maas, goteborg), leg(tour, maas)], totalDistanceMeters: 300000, totalIncomplete: false };
  expect((await owner("GET", `${path}/legs`)).body).toEqual(answer);
  noRouteFrom = kiel.lat;
  await owner("PUT", `${path}/home`, home);
  const last = async () => (await owner("GET", `${path}/legs`)).body.legs.at(-1);
  expect(await last()).toEqual({ from: kiel, to: home, status: "no_route" });
  noRouteFrom = null;
  expect(await last()).toEqual({ from: kiel, to: home, status: "no_route" });
});

test("the options of a stay are compared within the user's share: the chosen one's drives first, the cached ones stay, and asking again fetches only what is missing", async () => {
  const owner = await userWithSession("owner");
  const path = `/trips/${(await owner("POST", "/trips", { ...summer, travelMode: "caravan" })).body.id}`;
  await owner("PUT", `${path}/home`, home);
  await owner("POST", `${path}/crossings`, crossing(kiel, goteborg, "2026-07-10", "2026-07-11"));
  const { body: added } = await owner("POST", `${path}/stays`, stay(berk, "2026-07-05", "2026-07-08"));
  const options = `${path}/stays/${added.id}/options`;
  const second = (await owner("POST", options, { type: "hotel", place: maas })).body.id;
  const third = (await owner("POST", options, { type: "hotel", place: tour })).body.id;
  // The chosen one is not the first.
  await owner("POST", `${options}/${second}/choose`);
  const first = added.options[0].id;
  let minute = 0;
  startApp(undefined, { userRequestsPerMinute: 2, now: () => minute * 60_000 });
  expect(asked).toBe(0);

  const drive = { distanceMeters: 100000, durationSeconds: 4500 };
  const both = (optionId: string) => ({ optionId, before: drive, after: drive });
  const missing = (optionId: string) => ({ optionId, before: { status: "unavailable" }, after: { status: "unavailable" } });
  const at = ({ lat, lon }: typeof kiel) => `${lat},${lon}`;
  const around = (place: typeof kiel) => [`${at(home)} > ${at(place)}`, `${at(place)} > ${at(kiel)}`].sort();
  const newRoutes = () => routes.splice(0).sort();
  expect(await owner("GET", `${options}/drives`)).toEqual({ status: 200, body: [missing(first), both(second), missing(third)] });
  expect(newRoutes()).toEqual(around(maas));
  // In the same minute nothing more is asked for, and what is there stays.
  expect((await owner("GET", `${options}/drives`)).body).toEqual([missing(first), both(second), missing(third)]);
  expect(newRoutes()).toEqual([]);
  // A minute later only what is missing, the first of the others first.
  minute = 1;
  expect((await owner("GET", `${options}/drives`)).body).toEqual([both(first), both(second), missing(third)]);
  expect(newRoutes()).toEqual(around(berk));
  minute = 2;
  expect((await owner("GET", `${options}/drives`)).body).toEqual([both(first), both(second), both(third)]);
  expect(newRoutes()).toEqual(around(tour));
  expect((await owner("GET", `${options}/drives`)).body).toEqual([both(first), both(second), both(third)]);
  // The legs use the same cache: with the chosen one all but the way home from the boat is there. It counts for the same share, which is used up.
  expect((await owner("GET", `${path}/legs`)).body.legs).toEqual([leg(home, maas, 4500), leg(maas, kiel, 4500), { from: goteborg, to: home, status: "unavailable" }]);
  expect(newRoutes()).toEqual([]);
});
