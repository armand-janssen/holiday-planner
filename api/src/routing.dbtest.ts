import { randomBytes } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { Pool } from "pg";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { migrate } from "./migrate.ts";
import { createAreaCache, createRouteCache, createRouter, type Router } from "./routing.ts";

// As in auth.dbtest.ts: every test gets its own empty database on the test stack's server.
const connection = { host: "127.0.0.1", port: Number(process.env.TEST_DB_PORT ?? 3723), user: "test", password: "test" };

let server: Pool;
let db: Pool;
let name: string;
// An OpenRouteService of the test's own, which keeps the points it was asked a route between.
let ors: Server;
let asked: [number, number][][];
let broken: boolean;
let noRoute: boolean;
let router: Router;
// The locations of the matrices it was asked, and what it answers them when not its usual answer.
let matrices: [number, number][][];
let matrixAnswer: unknown;
let matrixStatus: number;
// The locations and ranges of the isochrones it was asked.
let isochrones: unknown[];

beforeEach(async () => {
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
  name = `t_${randomBytes(8).toString("hex")}`;
  server = new Pool({ ...connection, database: "test" });
  await server.query(`create database ${name}`);
  db = new Pool({ ...connection, database: name });
  await migrate(db);
  asked = [];
  broken = false;
  noRoute = false;
  matrices = [];
  matrixAnswer = undefined;
  matrixStatus = 200;
  isochrones = [];
  ors = createServer(async (request, response) => {
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk as Buffer);
    const { coordinates, locations, range } = JSON.parse(Buffer.concat(chunks).toString()) as { coordinates: [number, number][]; locations?: [number, number][]; range?: number[] };
    if (range) {
      // An isochrone: a triangle whose size is the number of the request, so an answer from the cache is told from a new one.
      isochrones.push([locations, range]);
      const size = isochrones.length / 100;
      const area = { type: "Polygon", coordinates: [[[5, 50], [5 + size, 50], [5, 50 + size], [5, 50]]] };
      if (broken) return void response.writeHead(502).end();
      return void response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ type: "FeatureCollection", features: noRoute ? [] : [{ type: "Feature", geometry: area }] }));
    }
    if (locations) {
      // A matrix: 7 m and 9 s to every destination, or what the test says.
      matrices.push(locations);
      const row = locations.slice(1).map(() => null);
      return void response.writeHead(matrixStatus, { "content-type": "application/json" }).end(JSON.stringify(matrixAnswer ?? { distances: [row.map(() => 7)], durations: [row.map(() => 9)] }));
    }
    asked.push(coordinates);
    // Slow enough for requests sent together to all be on their way before the first answer is stored.
    await new Promise((resolve) => setTimeout(resolve, 50));
    if (noRoute) {
      return void response.writeHead(404, { "content-type": "application/json" }).end(JSON.stringify({ error: { code: 2009, message: "Route could not be found" } }));
    }
    response.writeHead(200, { "content-type": "application/json" }).end(
      JSON.stringify({
        type: "FeatureCollection",
        // Every answer has another distance, so an answer from the cache is told from a new one.
        features: [{ type: "Feature", properties: { summary: broken ? { distance: -1, duration: 60.5 } : { distance: 1000 * asked.length, duration: 60.5 } }, geometry: { type: "LineString", coordinates } }],
      }),
    );
  }).listen(0);
  router = createRouter({ baseUrl: `http://localhost:${(ors.address() as AddressInfo).port}`, apiKey: "k" }, createRouteCache(db), createAreaCache(db));
});

afterEach(async () => {
  ors.closeAllConnections();
  ors.close();
  await db.end();
  await server.query(`drop database ${name}`);
  await server.end();
  vi.restoreAllMocks();
});

const amsterdam = { lat: 52.36, lon: 4.8852 };
const maastricht = { lat: 50.8514, lon: 5.691 };

test("a route is asked from OpenRouteService once: after that it comes from the cache, with its line", async () => {
  const first = await router.route(amsterdam, maastricht, "driving-car");
  expect(first).toEqual({ distanceMeters: 1000, durationSeconds: 60.5, geometry: [amsterdam, maastricht] });
  expect(await router.route(amsterdam, maastricht, "driving-car")).toEqual(first);
  // Another gateway on the same database: the cache is the database, not the process.
  const restarted = createRouter({ baseUrl: "http://localhost:1", apiKey: "k" }, createRouteCache(db));
  expect(await restarted.route(amsterdam, maastricht, "driving-car")).toEqual(first);
  expect(asked).toEqual([[[4.8852, 52.36], [5.691, 50.8514]]]);
});

test("the cache tells routes apart by their points rounded to 5 decimals, and by their direction", async () => {
  const first = await router.route(amsterdam, maastricht, "driving-car");
  // The 6th decimal differs: the same points to the metre.
  expect(await router.route({ lat: 52.360004, lon: 4.885196 }, { lat: 50.851396, lon: 5.691004 }, "driving-car")).toEqual(first);
  expect(asked).toHaveLength(1);
  // The 5th decimal of one coordinate differs: a place that was moved, so another route.
  expect(await router.route({ lat: 52.36001, lon: 4.8852 }, maastricht, "driving-car")).toMatchObject({ distanceMeters: 2000 });
  expect(await router.route(amsterdam, { lat: 50.8514, lon: 5.69101 }, "driving-car")).toMatchObject({ distanceMeters: 3000 });
  // The way back is a route of its own.
  expect(await router.route(maastricht, amsterdam, "driving-car")).toMatchObject({ distanceMeters: 4000 });
  expect(asked).toHaveLength(4);
  // And each of them is cached.
  expect(await router.route(maastricht, amsterdam, "driving-car")).toMatchObject({ distanceMeters: 4000 });
  expect(await router.route(amsterdam, maastricht, "driving-car")).toEqual(first);
  expect(asked).toHaveLength(4);
});

test("requests for the same route at the same moment all get a route, and one of them is kept", async () => {
  const routes = await Promise.all(Array.from({ length: 5 }, () => router.route(amsterdam, maastricht, "driving-car")));
  for (const route of routes) expect(route).toMatchObject({ durationSeconds: 60.5, geometry: [amsterdam, maastricht] });
  // One gateway asks once for all of them.
  expect(asked).toHaveLength(1);
  const kept = await router.route(amsterdam, maastricht, "driving-car");
  expect(routes).toContainEqual(kept);
  expect(asked).toHaveLength(1);
});

test("an answer that is no usable route is never cached", async () => {
  broken = true;
  expect(await router.route(amsterdam, maastricht, "driving-car")).toBe("unavailable");
  broken = false;
  expect(await router.route(amsterdam, maastricht, "driving-car")).toMatchObject({ distanceMeters: 2000 });
  expect(asked).toHaveLength(2);
});

test("that no route exists is cached like a route: it is asked once, also after a restart", async () => {
  noRoute = true;
  expect(await router.route(amsterdam, maastricht, "driving-car")).toBe("no_route");
  noRoute = false;
  expect(await router.route(amsterdam, maastricht, "driving-car")).toBe("no_route");
  const restarted = createRouter({ baseUrl: "http://localhost:1", apiKey: "k" }, createRouteCache(db));
  expect(await restarted.route(amsterdam, maastricht, "driving-car")).toBe("no_route");
  expect(await restarted.route(amsterdam, maastricht, "driving-car", true)).toBe("no_route");
  expect(asked).toHaveLength(1);
  // Only that route: the way back is asked for, and is a route.
  expect(await router.route(maastricht, amsterdam, "driving-car")).toMatchObject({ distanceMeters: 2000 });
  expect((await db.query("select distance_m, duration_s, geometry from route_cache order by distance_m nulls first")).rows).toMatchObject([
    { distance_m: null, duration_s: null, geometry: null },
    { distance_m: 2000 },
  ]);
});

test("asked for what is cached only, the gateway gives a cached route and calls nothing for another", async () => {
  const first = await router.route(amsterdam, maastricht, "driving-car");
  expect(await router.route(amsterdam, maastricht, "driving-car", true)).toEqual(first);
  expect(await router.route(maastricht, amsterdam, "driving-car", true)).toBe("unavailable");
  expect(asked).toHaveLength(1);
});

test("a route cached before the cache could hold \"no route\" is still a route", async () => {
  // As 008_route_cache.sql left its rows: all three values filled.
  await db.query(
    `insert into route_cache (from_lat, from_lon, to_lat, to_lon, profile, distance_m, duration_s, geometry)
     values (52.36, 4.8852, 50.8514, 5.691, 'driving-car', 5, 6, '[{"lat":52.36,"lon":4.8852},{"lat":50.8514,"lon":5.691}]')`,
  );
  expect(await router.route(amsterdam, maastricht, "driving-car")).toEqual({ distanceMeters: 5, durationSeconds: 6, geometry: [amsterdam, maastricht] });
  // Half an entry is refused.
  await expect(db.query("update route_cache set duration_s = null")).rejects.toThrow("route_cache_route_or_none");
  expect(asked).toEqual([]);
});

const utrecht = { lat: 52.0907, lon: 5.1214 };
const rows = async () => (await db.query("select to_lat::float8 as to, profile, distance_m, duration_s, geometry from route_cache order by profile, to_lat")).rows;

test("a matrix result is kept without a line, under the same key as a route: it is asked once, also after a restart", async () => {
  const travel = { distanceMeters: 7, durationSeconds: 9 };
  expect(await router.matrix(amsterdam, [maastricht, utrecht], "cycling-regular")).toEqual([travel, travel]);
  // The 6th decimal differs: the same pairs to the metre.
  expect(await router.matrix({ lat: 52.360004, lon: 4.885196 }, [utrecht, { lat: 50.851396, lon: 5.691004 }], "cycling-regular")).toEqual([travel, travel]);
  const restarted = createRouter({ baseUrl: "http://localhost:1", apiKey: "k" }, createRouteCache(db));
  expect(await restarted.matrix(amsterdam, [maastricht, utrecht], "cycling-regular")).toEqual([travel, travel]);
  expect(matrices).toEqual([[[4.8852, 52.36], [5.691, 50.8514], [5.1214, 52.0907]]]);
  expect(await rows()).toEqual([
    { to: 50.8514, profile: "cycling-regular", distance_m: 7, duration_s: 9, geometry: null },
    { to: 52.0907, profile: "cycling-regular", distance_m: 7, duration_s: 9, geometry: null },
  ]);
  // Another profile is another entry, and a new pair is asked for alone.
  await router.matrix(amsterdam, [maastricht], "foot-walking");
  await router.matrix(amsterdam, [maastricht, { lat: 51, lon: 5 }], "foot-walking");
  expect(matrices.slice(1)).toEqual([[[4.8852, 52.36], [5.691, 50.8514]], [[4.8852, 52.36], [5, 51]]]);
});

test("a cached matrix result does not answer a route request: the route is fetched and the entry gets its line and its numbers", async () => {
  await router.matrix(amsterdam, [maastricht], "driving-car");
  const route = { distanceMeters: 1000, durationSeconds: 60.5, geometry: [amsterdam, maastricht] };
  expect(await router.route(amsterdam, maastricht, "driving-car", true)).toBe("unavailable");
  expect(await router.route(amsterdam, maastricht, "driving-car")).toEqual(route);
  expect(asked).toHaveLength(1);
  expect(await rows()).toEqual([{ to: 50.8514, profile: "driving-car", distance_m: 1000, duration_s: 60.5, geometry: [amsterdam, maastricht] }]);
  // From now on both come from that one entry.
  expect(await router.route(amsterdam, maastricht, "driving-car")).toEqual(route);
  expect(await router.matrix(amsterdam, [maastricht], "driving-car")).toEqual([{ distanceMeters: 1000, durationSeconds: 60.5 }]);
  expect(asked).toHaveLength(1);
  expect(matrices).toHaveLength(1);
});

test("a matrix result never takes the line from an entry that has one", async () => {
  const route = await router.route(amsterdam, maastricht, "driving-car");
  // The pair is cached, so the matrix is not asked for it at all.
  expect(await router.matrix(amsterdam, [maastricht], "driving-car")).toEqual([{ distanceMeters: 1000, durationSeconds: 60.5 }]);
  expect(matrices).toEqual([]);
  // And a matrix result that arrives late, from a request that started before the route was kept, changes nothing.
  const cache = createRouteCache(db);
  await cache.put(amsterdam, maastricht, "driving-car", { distanceMeters: 7, durationSeconds: 9 });
  await cache.put(amsterdam, maastricht, "driving-car", "no_route");
  expect(await cache.get(amsterdam, maastricht, "driving-car")).toEqual(route);
  expect(await router.route(amsterdam, maastricht, "driving-car")).toEqual(route);
  expect(asked).toHaveLength(1);
});

test("a pair without a route in a matrix is cached as no route, for a route request too", async () => {
  matrixAnswer = { distances: [[null, 7]], durations: [[null, 9]] };
  expect(await router.matrix(amsterdam, [maastricht, utrecht], "driving-car")).toEqual(["no_route", { distanceMeters: 7, durationSeconds: 9 }]);
  matrixAnswer = undefined;
  expect(await router.matrix(amsterdam, [maastricht, utrecht], "driving-car")).toEqual(["no_route", { distanceMeters: 7, durationSeconds: 9 }]);
  expect(matrices).toHaveLength(1);
  expect(await rows()).toEqual([
    { to: 50.8514, profile: "driving-car", distance_m: null, duration_s: null, geometry: null },
    { to: 52.0907, profile: "driving-car", distance_m: 7, duration_s: 9, geometry: null },
  ]);
  expect(await router.route(amsterdam, maastricht, "driving-car")).toBe("no_route");
  expect(asked).toEqual([]);
});

test.each([
  ["fails", () => (matrixStatus = 500)],
  ["is no usable matrix", () => (matrixAnswer = { distances: [[7, -1]], durations: [[9, 9]] })],
])("a matrix that %s is never cached: not one pair of it", async (_what, arrange) => {
  arrange();
  expect(await router.matrix(amsterdam, [maastricht, utrecht], "driving-car")).toEqual(["unavailable", "unavailable"]);
  expect(await rows()).toEqual([]);
  matrixStatus = 200;
  matrixAnswer = undefined;
  expect(await router.matrix(amsterdam, [maastricht, utrecht], "driving-car")).toMatchObject([{ distanceMeters: 7 }, { distanceMeters: 7 }]);
  expect(matrices).toHaveLength(2);
});

// The area cache.
const triangle = (size: number) => [[{ lat: 50, lon: 5 }, { lat: 50, lon: 5 + size }, { lat: 50 + size, lon: 5 }, { lat: 50, lon: 5 }]];

test("an area is asked from OpenRouteService once: after that it comes from the cache, also after a restart", async () => {
  expect(await router.isochrone(amsterdam, "cycling-regular", 20)).toEqual(triangle(0.01));
  expect(await router.isochrone(amsterdam, "cycling-regular", 20)).toEqual(triangle(0.01));
  const restarted = createRouter({ baseUrl: "http://localhost:1", apiKey: "k" }, undefined, createAreaCache(db));
  expect(await restarted.isochrone(amsterdam, "cycling-regular", 20)).toEqual(triangle(0.01));
  expect(isochrones).toEqual([[[[4.8852, 52.36]], [1200]]]);
});

test("the area cache tells areas apart by their location rounded to 5 decimals, their profile and their minutes", async () => {
  await router.isochrone(amsterdam, "driving-car", 30);
  // The 6th decimal differs: the same place to the metre.
  expect(await router.isochrone({ lat: 52.360004, lon: 4.885196 }, "driving-car", 30)).toEqual(triangle(0.01));
  expect(isochrones).toHaveLength(1);
  expect(await router.isochrone({ lat: 52.36001, lon: 4.8852 }, "driving-car", 30)).toEqual(triangle(0.02));
  expect(await router.isochrone(amsterdam, "foot-walking", 30)).toEqual(triangle(0.03));
  expect(await router.isochrone(amsterdam, "driving-car", 35)).toEqual(triangle(0.04));
  expect(isochrones).toHaveLength(4);
  // And each of them is cached.
  expect(await router.isochrone(amsterdam, "foot-walking", 30)).toEqual(triangle(0.03));
  expect(await router.isochrone(amsterdam, "driving-car", 30)).toEqual(triangle(0.01));
  expect(isochrones).toHaveLength(4);
});

test("that there is no area is cached, that it is unavailable is not", async () => {
  broken = true;
  expect(await router.isochrone(amsterdam, "driving-car", 60)).toBe("unavailable");
  broken = false;
  noRoute = true;
  expect(await router.isochrone(amsterdam, "driving-car", 60)).toBe("no_route");
  noRoute = false;
  expect(await router.isochrone(amsterdam, "driving-car", 60)).toBe("no_route");
  expect(isochrones).toHaveLength(2);
  expect((await db.query("select lat::float8, lon::float8, profile, minutes, area from isochrone_cache")).rows).toEqual([
    { lat: 52.36, lon: 4.8852, profile: "driving-car", minutes: 60, area: null },
  ]);
});

test("a second answer for an area that is cached already does not replace it", async () => {
  const cache = createAreaCache(db);
  await cache.put(amsterdam, "driving-car", 5, triangle(1));
  await cache.put(amsterdam, "driving-car", 5, "no_route");
  expect(await cache.get(amsterdam, "driving-car", 5)).toEqual(triangle(1));
});
