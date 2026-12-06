import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { createRouter, isochroneMaxMinutes, routingSettings } from "./routing.ts";

// An OpenRouteService of the test's own: it answers what the test tells it to and keeps what it was asked.
let ors: Server;
let baseUrl: string;
let asked: { method?: string; url?: string; authorization?: string; contentType?: string; body: unknown }[];
let answer: (request: IncomingMessage, response: ServerResponse) => void;
const answerJson = (body: unknown, status = 200) => {
  answer = (_request, response) => response.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
};
beforeEach(() => {
  asked = [];
  ors = createServer(async (request, response) => {
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk as Buffer);
    asked.push({
      method: request.method,
      url: request.url,
      authorization: request.headers.authorization,
      contentType: request.headers["content-type"],
      body: JSON.parse(Buffer.concat(chunks).toString() || "null"),
    });
    answer(request, response);
  }).listen(0);
  baseUrl = `http://localhost:${(ors.address() as AddressInfo).port}/ors`;
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  ors.closeAllConnections();
  ors.close();
  vi.restoreAllMocks();
});

const amsterdam = { lat: 52.36, lon: 4.8852 };
const maastricht = { lat: 50.8514, lon: 5.691 };

// As OpenRouteService answers POST /v2/directions/{profile}/geojson: metres, seconds and [lon, lat].
const directions = (summary: unknown = { distance: 213456.7, duration: 7654.3 }, geometry: unknown = {
  type: "LineString",
  coordinates: [[4.8852, 52.36], [5.3, 51.6], [5.691, 50.8514]],
}) => ({
  type: "FeatureCollection",
  bbox: [4.8852, 50.8514, 5.691, 52.36],
  features: [{ type: "Feature", bbox: [4.8852, 50.8514, 5.691, 52.36], properties: { way_points: [0, 2], summary }, geometry }],
  metadata: { attribution: "openrouteservice.org | OpenStreetMap contributors", service: "routing" },
});

// The gateway does not really wait between its attempts: the waits it asked for are kept here.
let waits: number[];
beforeEach(() => {
  waits = [];
});
const wait = async (ms: number) => void waits.push(ms);
const router = (timeoutMs?: number) => createRouter({ baseUrl, apiKey: "the-secret-key", timeoutMs, wait });
/** Answers each request with the next of these, and the last one from then on. */
const answerInTurn = (...answers: [body: unknown, status?: number][]) => {
  answer = (_request, response) => {
    const [body, status = 200] = answers.length > 1 ? answers.shift()! : answers[0]!;
    response.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
  };
};
const tooMany: [unknown, number] = [{ error: "Rate limit exceeded" }, 429];

test("a route comes in the app's own shape: metres, seconds, and the line as latitude and longitude", async () => {
  answerJson(directions());
  expect(await router().route(amsterdam, maastricht, "driving-car")).toEqual({
    distanceMeters: 213456.7,
    durationSeconds: 7654.3,
    geometry: [amsterdam, { lat: 51.6, lon: 5.3 }, maastricht],
  });
});

test("OpenRouteService is asked for the profile under the configured address, with [lon, lat] and the key in the Authorization header", async () => {
  answerJson(directions());
  await createRouter({ baseUrl: `${baseUrl}/`, apiKey: "the-secret-key" }).route(amsterdam, maastricht, "driving-car");
  expect(asked).toEqual([
    {
      method: "POST",
      url: "/ors/v2/directions/driving-car/geojson",
      authorization: "the-secret-key",
      contentType: "application/json",
      body: { coordinates: [[4.8852, 52.36], [5.691, 50.8514]], instructions: false },
    },
  ]);
});

test.each([
  ["an error status", () => answerJson({ error: { code: 2099, message: "secret detail" } }, 500)],
  ["a refusal of the key", () => answerJson({ error: "Access to this API has been disallowed" }, 403)],
  ["too many requests, time after time", () => answerJson({ error: "Rate limit exceeded" }, 429)],
  ["a request it rejects", () => answerJson({ error: { code: 2003, message: "Parameter 'coordinates' has incorrect value or format." } }, 400)],
  ["a path it does not have", () => answerJson({ error: "Not found" }, 404)],
  ["something not found that is no route", () => answerJson({ error: { code: 2099, message: "Unknown" } }, 404)],
  ["a route-not-found code on an error status", () => answerJson({ error: { code: 2009 } }, 500)],
  ["an answer that is not JSON", () => (answer = (_request, response) => response.end("<html>"))],
  ["JSON null", () => answerJson(null)],
  ["an answer without a route", () => answerJson({ type: "FeatureCollection", features: [] })],
  ["a route without a summary", () => answerJson(directions(null))],
  ["a negative duration", () => answerJson(directions({ distance: 213456.7, duration: -1 }))],
  ["a distance that is not finite", () => answerJson(directions({ distance: "Infinity", duration: 7654.3 }))],
  ["no distance and a line with a point that is not on earth", () => answerJson(directions({}, { type: "LineString", coordinates: [[4.8852, 52.36], [5.691, 150.8514]] }))],
  ["a negative distance", () => answerJson(directions({ distance: -1, duration: 7654.3 }))],
  ["a duration that is no number", () => answerJson(directions({ distance: 213456.7, duration: "long" }))],
  ["a route without a line", () => answerJson(directions(undefined, null))],
  ["a line of one point", () => answerJson(directions(undefined, { type: "LineString", coordinates: [[4.8852, 52.36]] }))],
  ["a line with a point that is not on earth", () => answerJson(directions(undefined, { type: "LineString", coordinates: [[4.8852, 52.36], [5.691, 150.8514]] }))],
  ["a line with a point that is no pair of numbers", () => answerJson(directions(undefined, { type: "LineString", coordinates: [[4.8852, 52.36], "x"] }))],
  ["a dropped connection", () => (answer = (request) => request.socket.destroy())],
])("routing is unavailable on %s", async (_what, arrange) => {
  arrange();
  expect(await router().route(amsterdam, maastricht, "driving-car")).toBe("unavailable");
});

test("routing is unavailable when OpenRouteService does not answer in time", async () => {
  answer = () => {};
  const started = Date.now();
  expect(await router(100).route(amsterdam, maastricht, "driving-car")).toBe("unavailable");
  expect(Date.now() - started).toBeLessThan(2000);
});

test("OpenRouteService is given 10 seconds unless told otherwise", async () => {
  const timeout = vi.spyOn(AbortSignal, "timeout");
  answerJson(directions());
  await router().route(amsterdam, maastricht, "driving-car");
  expect(timeout).toHaveBeenCalledExactlyOnceWith(10000);
});

test("a failure is logged with its cause, never with the key or OpenRouteService's own words", async () => {
  answerJson({ error: { code: 2099, message: "secret detail" } }, 500);
  await router().route(amsterdam, maastricht, "driving-car");
  const logged = JSON.stringify(vi.mocked(console.error).mock.calls);
  expect(logged).toContain("HTTP 500");
  expect(logged).not.toContain("the-secret-key");
  expect(logged).not.toContain("secret detail");
});

test("without a key OpenRouteService is not asked at all, and a configured address that is no address fails no harder", async () => {
  answerJson(directions());
  expect(await createRouter({ baseUrl, apiKey: "" }).route(amsterdam, maastricht, "driving-car")).toBe("unavailable");
  expect(asked).toEqual([]);
  expect(await createRouter({ baseUrl: "not a url", apiKey: "k" }).route(amsterdam, maastricht, "driving-car")).toBe("unavailable");
});

test("a route from a place to itself is no distance, without asking OpenRouteService", async () => {
  answerJson(directions());
  // The same spot to the metre: the 6th decimal differs.
  // Places with a name: only their rounded location is in the line.
  const route = await router().route({ name: "Thuis", ...amsterdam } as typeof amsterdam, { name: "Camping", lat: 52.360001, lon: 4.885201 } as typeof amsterdam, "driving-car");
  expect(route).toEqual({ distanceMeters: 0, durationSeconds: 0, geometry: [amsterdam, amsterdam] });
  expect(asked).toEqual([]);
});

// OpenRouteService leaves a value that is zero out of its answer.
test("a distance or duration that OpenRouteService leaves out is 0", async () => {
  answerJson(directions({}));
  expect(await router().route(amsterdam, maastricht, "driving-car")).toMatchObject({ distanceMeters: 0, durationSeconds: 0 });
  answerJson(directions({ duration: 7654.3 }));
  expect(await router().route(amsterdam, maastricht, "driving-car")).toMatchObject({ distanceMeters: 0, durationSeconds: 7654.3 });
  answerJson(directions({ distance: 12.5 }));
  expect(await router().route(amsterdam, maastricht, "driving-car")).toMatchObject({ distanceMeters: 12.5, durationSeconds: 0 });
});

test.each([
  ["one point", { type: "LineString", coordinates: [[4.8852, 52.36]] }],
  ["no points", { type: "LineString", coordinates: [] }],
  ["no line at all", null],
])("a route of no distance with a line of %s is the line between the two rounded end points", async (_what, geometry) => {
  answerJson(directions({}, geometry));
  const route = await router().route({ name: "Thuis", lat: 52.360004, lon: 4.885196 } as typeof amsterdam, maastricht, "driving-car");
  expect(route).toEqual({ distanceMeters: 0, durationSeconds: 0, geometry: [amsterdam, maastricht] });
});

test("a route of no distance is kept in the cache like any other", async () => {
  answerJson(directions({}, { type: "LineString", coordinates: [[4.8852, 52.36]] }));
  const kept: unknown[] = [];
  const cache = { get: async () => null, put: async (...entry: unknown[]) => void kept.push(entry) };
  await createRouter({ baseUrl, apiKey: "k" }, cache).route(amsterdam, maastricht, "driving-car");
  expect(kept).toEqual([[amsterdam, maastricht, "driving-car", { distanceMeters: 0, durationSeconds: 0, geometry: [amsterdam, maastricht] }]]);
});

test("on HTTP 429 the route is asked for again after 1 s, and once more after 2 s", async () => {
  answerInTurn(tooMany, tooMany, [directions()]);
  expect(await router().route(amsterdam, maastricht, "driving-car")).toMatchObject({ distanceMeters: 213456.7 });
  expect(waits).toEqual([1000, 2000]);
  expect(asked).toHaveLength(3);
});

test("a route that comes after one HTTP 429 is waited for once", async () => {
  answerInTurn(tooMany, [directions()]);
  expect(await router().route(amsterdam, maastricht, "driving-car")).toMatchObject({ distanceMeters: 213456.7 });
  expect(waits).toEqual([1000]);
});

test("after a third HTTP 429 routing is unavailable: no more than 2 retries, and the cause is logged", async () => {
  answerInTurn(tooMany);
  expect(await router().route(amsterdam, maastricht, "driving-car")).toBe("unavailable");
  expect(waits).toEqual([1000, 2000]);
  expect(asked).toHaveLength(3);
  expect(JSON.stringify(vi.mocked(console.error).mock.calls)).toContain("HTTP 429");
});

test("only HTTP 429 is tried again", async () => {
  answerInTurn([{ error: "Internal server error" }, 500], [directions()]);
  expect(await router().route(amsterdam, maastricht, "driving-car")).toBe("unavailable");
  answerInTurn([{ error: "Quota exceeded" }, 403], [directions()]);
  expect(await router().route(amsterdam, maastricht, "driving-car")).toBe("unavailable");
  expect(waits).toEqual([]);
  expect(asked).toHaveLength(2);
});

test("the attempts share the 10 seconds: a retry gets what the attempts before it left", async () => {
  const timeout = vi.spyOn(AbortSignal, "timeout");
  let first = true;
  answer = (_request, response) => {
    const [body, status, delay] = first ? [{}, 429, 40] : [directions(), 200, 0];
    first = false;
    setTimeout(() => response.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body)), delay);
  };
  expect(await router().route(amsterdam, maastricht, "driving-car")).toMatchObject({ distanceMeters: 213456.7 });
  const [[whole], [rest]] = timeout.mock.calls as [[number], [number]];
  expect(whole).toBe(10000);
  expect(rest).toBeLessThanOrEqual(10000 - 40);
  expect(rest).toBeGreaterThan(9000);
});

// OpenRouteService answers HTTP 404 with its error code 2009 (no route between the points) or
// 2010 (a point with no road near it): see the comment at `NO_ROUTE_CODES` in routing.ts.
test.each([
  ["no route between the points", { error: { code: 2009, message: "Route could not be found - Unable to find a route between points 1 (4.8852 52.36) and 2 (5.691 50.8514)." } }],
  ["a point with no road near it", { error: { code: 2010, message: "Could not find routable point within a radius of 350.0 meters of specified coordinate 0: 4.8852 52.36." } }],
])("when OpenRouteService finds %s there is no route: a result, not a failure", async (_what, body) => {
  answerJson(body, 404);
  expect(await router().route(amsterdam, maastricht, "driving-car")).toBe("no_route");
  expect(asked).toHaveLength(1);
  expect(console.error).not.toHaveBeenCalled();
});

test("that there is no route is kept in the cache, that routing is unavailable is not", async () => {
  const kept: unknown[] = [];
  const cache = { get: async () => null, put: async (...entry: unknown[]) => void kept.push(entry) };
  answerJson({ error: "Internal server error" }, 500);
  await createRouter({ baseUrl, apiKey: "k" }, cache).route(amsterdam, maastricht, "driving-car");
  expect(kept).toEqual([]);
  answerJson({ error: { code: 2009 } }, 404);
  await createRouter({ baseUrl, apiKey: "k" }, cache).route(amsterdam, maastricht, "driving-car");
  expect(kept).toEqual([[amsterdam, maastricht, "driving-car", "no_route"]]);
});

test("a cached answer is given without asking, also that there is no route", async () => {
  answerJson(directions());
  const cache = { get: async () => "no_route" as const, put: async () => {} };
  expect(await createRouter({ baseUrl, apiKey: "k" }, cache).route(amsterdam, maastricht, "driving-car")).toBe("no_route");
  expect(asked).toEqual([]);
});

test("asked for what is cached only, a route that is not cached is unavailable without asking OpenRouteService", async () => {
  answerJson(directions());
  const route = { distanceMeters: 5, durationSeconds: 6, geometry: [amsterdam, maastricht] };
  const cache = { get: async (from: typeof amsterdam) => (from === amsterdam ? route : null), put: async () => {} };
  const cached = createRouter({ baseUrl, apiKey: "k" }, cache);
  expect(await cached.route(amsterdam, maastricht, "driving-car", true)).toEqual(route);
  expect(await cached.route(maastricht, amsterdam, "driving-car", true)).toBe("unavailable");
  expect(await cached.route(maastricht, { ...maastricht }, "driving-car", true)).toMatchObject({ distanceMeters: 0 });
  expect(asked).toEqual([]);
  expect(console.error).not.toHaveBeenCalled();
});

test("requests for the same route at the same moment ask OpenRouteService once", async () => {
  answerJson(directions());
  const routes = await Promise.all(Array.from({ length: 4 }, () => router().route(amsterdam, maastricht, "driving-car")));
  expect(routes.every((route) => typeof route === "object")).toBe(true);
  // Each of these is a gateway of its own: they do not share. One gateway does.
  expect(asked).toHaveLength(4);
  asked.length = 0;
  const one = router();
  // The 6th decimal differs: the same route to the metre.
  await Promise.all([one.route(amsterdam, maastricht, "driving-car"), one.route({ lat: 52.360001, lon: 4.8852 }, maastricht, "driving-car"), one.route(maastricht, amsterdam, "driving-car")]);
  expect(asked).toHaveLength(2);
  // Once answered, it is asked again: without a cache nothing is kept.
  await one.route(amsterdam, maastricht, "driving-car");
  expect(asked).toHaveLength(3);
});

test("the missing key is logged once, when the gateway is made, not on every route", async () => {
  const keyless = createRouter({ baseUrl, apiKey: "" });
  await keyless.route(amsterdam, maastricht, "driving-car");
  await keyless.route(maastricht, amsterdam, "driving-car");
  expect(vi.mocked(console.error).mock.calls.filter(([message]) => String(message).includes("ORS_API_KEY"))).toHaveLength(1);
});

// The budget: a gateway with a limit of 2 calls a minute, on a clock the test moves.
const budgeted = (clock: { now: number }, cache?: Parameters<typeof createRouter>[1]) =>
  createRouter({ baseUrl, apiKey: "k", wait, requestsPerMinute: 2, now: () => clock.now }, cache);
const elsewhere = (step: number) => ({ lat: 40 + step, lon: 5 });

test("when the calls of this minute are used up routing is unavailable at once, without a call, until a minute has passed", async () => {
  answerJson(directions());
  const clock = { now: Date.parse("2026-07-04T10:00:30Z") };
  const gateway = budgeted(clock);
  expect(await gateway.route(amsterdam, elsewhere(1), "driving-car")).toBeTypeOf("object");
  clock.now += 20_000;
  expect(await gateway.route(amsterdam, elsewhere(2), "driving-car")).toBeTypeOf("object");
  clock.now += 20_000;
  expect(await gateway.route(amsterdam, elsewhere(3), "driving-car")).toBe("unavailable");
  expect(asked).toHaveLength(2);
  expect(waits).toEqual([]);
  expect(JSON.stringify(vi.mocked(console.error).mock.calls)).toContain("2 calls a minute");
  // A minute after the first call there is room for one again, not for two.
  clock.now += 20_000;
  expect(await gateway.route(amsterdam, elsewhere(4), "driving-car")).toBeTypeOf("object");
  expect(await gateway.route(amsterdam, elsewhere(5), "driving-car")).toBe("unavailable");
  expect(asked).toHaveLength(3);
});

test("every call to OpenRouteService counts, a retry too", async () => {
  answerInTurn(tooMany);
  const gateway = budgeted({ now: 0 });
  expect(await gateway.route(amsterdam, maastricht, "driving-car")).toBe("unavailable");
  // The first attempt and the first retry used the minute up: the second retry was not sent.
  expect(asked).toHaveLength(2);
});

test("what needs no call uses nothing: the same spot, a cached route, a route asked for at the same moment", async () => {
  answerJson(directions());
  const route = { distanceMeters: 5, durationSeconds: 6, geometry: [amsterdam, maastricht] };
  const cache = { get: async (from: typeof amsterdam) => (from === amsterdam ? route : null), put: async () => {} };
  const gateway = budgeted({ now: 0 }, cache);
  for (let times = 0; times < 5; times++) {
    expect(await gateway.route(amsterdam, maastricht, "driving-car")).toEqual(route);
    expect(await gateway.route(maastricht, maastricht, "driving-car")).toMatchObject({ distanceMeters: 0 });
    expect(await gateway.route(maastricht, elsewhere(9), "driving-car", true)).toBe("unavailable");
  }
  await Promise.all([1, 2, 3].map(() => gateway.route(maastricht, amsterdam, "driving-car")));
  expect(await gateway.route(maastricht, elsewhere(1), "driving-car")).toBeTypeOf("object");
  expect(asked).toHaveLength(2);
});

test("a clock that is put back forgets the calls made after that moment", async () => {
  answerJson(directions());
  const clock = { now: Date.parse("2026-07-04T10:00:00Z") };
  const gateway = budgeted(clock);
  // The test clock is shifted a day ahead, the budget is used up there, and the clock is reset.
  clock.now += 24 * 60 * 60 * 1000;
  await gateway.route(amsterdam, elsewhere(1), "driving-car");
  await gateway.route(amsterdam, elsewhere(2), "driving-car");
  expect(await gateway.route(amsterdam, elsewhere(3), "driving-car")).toBe("unavailable");
  clock.now -= 24 * 60 * 60 * 1000;
  expect(await gateway.route(amsterdam, elsewhere(3), "driving-car")).toBeTypeOf("object");
});

test("a limit of 0 calls a minute makes every route that is not cached unavailable", async () => {
  answerJson(directions());
  expect(await createRouter({ baseUrl, apiKey: "k", requestsPerMinute: 0 }).route(amsterdam, maastricht, "driving-car")).toBe("unavailable");
  expect(asked).toEqual([]);
});

// A user's share: 2 calls a minute and 3 a day of a budget of 10 a minute.
const shared = (clock: { now: number }) =>
  createRouter({ baseUrl, apiKey: "k", wait, requestsPerMinute: 10, userRequestsPerMinute: 2, userRequestsPerDay: 3, now: () => clock.now });

test("a user who used up their share of the minute gets unavailable, and another user is still served", async () => {
  answerJson(directions());
  const clock = { now: Date.parse("2026-07-04T10:00:00Z") };
  const gateway = shared(clock);
  expect(await gateway.route(amsterdam, elsewhere(1), "driving-car", false, "1")).toBeTypeOf("object");
  // An area spends a call of the user's share too, whatever the answer.
  await gateway.isochrone(elsewhere(2), "driving-car", 5, "1");
  expect(await gateway.route(amsterdam, elsewhere(3), "driving-car", false, "1")).toBe("unavailable");
  expect(await gateway.matrix(amsterdam, [elsewhere(4)], "driving-car", false, "1")).toEqual(["unavailable"]);
  expect(asked).toHaveLength(2);
  expect(await gateway.route(amsterdam, elsewhere(3), "driving-car", false, "2")).toBeTypeOf("object");
  expect(JSON.stringify(vi.mocked(console.error).mock.calls)).toContain("2 calls a minute");
  // A minute on, the first user has room again.
  clock.now += 60_000;
  expect(await gateway.route(amsterdam, elsewhere(5), "driving-car", false, "1")).toBeTypeOf("object");
});

test("a user who used up their share of the day gets unavailable until a day after their first call", async () => {
  answerJson(directions());
  const clock = { now: Date.parse("2026-07-04T10:00:00Z") };
  const gateway = shared(clock);
  for (let step = 1; step <= 3; step++) {
    expect(await gateway.route(amsterdam, elsewhere(step), "driving-car", false, "1")).toBeTypeOf("object");
    clock.now += 60_000;
  }
  expect(await gateway.route(amsterdam, elsewhere(4), "driving-car", false, "1")).toBe("unavailable");
  expect(JSON.stringify(vi.mocked(console.error).mock.calls)).toContain("3 calls a day");
  expect(await gateway.route(amsterdam, elsewhere(4), "driving-car", false, "2")).toBeTypeOf("object");
  clock.now += 24 * 60 * 60 * 1000 - 3 * 60_000;
  expect(await gateway.route(amsterdam, elsewhere(5), "driving-car", false, "1")).toBeTypeOf("object");
});

test("each retry after HTTP 429 counts for the user's share", async () => {
  answerInTurn(tooMany, [directions()]);
  const gateway = shared({ now: 0 });
  expect(await gateway.route(amsterdam, elsewhere(1), "driving-car", false, "1")).toBeTypeOf("object");
  // The share of 2 is spent by the attempt that got 429 and the one that answered.
  expect(await gateway.route(amsterdam, elsewhere(2), "driving-car", false, "1")).toBe("unavailable");
});

test("a cached route costs a user nothing, and a call without a user counts for the budget only", async () => {
  answerJson(directions());
  const gateway = shared({ now: 0 });
  await gateway.route(amsterdam, elsewhere(1), "driving-car");
  await gateway.route(amsterdam, elsewhere(2), "driving-car");
  await gateway.route(amsterdam, elsewhere(3), "driving-car");
  expect(await gateway.route(amsterdam, elsewhere(4), "driving-car", false, "1")).toBeTypeOf("object");
  expect(await gateway.route(amsterdam, maastricht, "driving-car", true, "1")).toBe("unavailable");
  expect(asked).toHaveLength(4);
});

test("the limit and the time limit come from the settings: 40 calls a minute and 10 seconds when not set", () => {
  const defaults = { requestsPerMinute: 40, userRequestsPerMinute: 10, userRequestsPerDay: 200, timeoutMs: 10000 };
  expect(routingSettings({})).toEqual(defaults);
  expect(routingSettings({ ORS_REQUESTS_PER_MINUTE: "", ORS_TIMEOUT_SECONDS: "" })).toEqual(defaults);
  expect(routingSettings({ ORS_REQUESTS_PER_MINUTE: "100", ORS_TIMEOUT_SECONDS: "2.5" })).toEqual({ ...defaults, requestsPerMinute: 100, userRequestsPerMinute: 25, timeoutMs: 2500 });
  // A share of at least 1, so a small budget does not leave every user without one.
  expect(routingSettings({ ORS_REQUESTS_PER_MINUTE: "3" })).toMatchObject({ userRequestsPerMinute: 1 });
  expect(routingSettings({ ORS_USER_REQUESTS_PER_MINUTE: "5", ORS_USER_REQUESTS_PER_DAY: "50" })).toMatchObject({ userRequestsPerMinute: 5, userRequestsPerDay: 50 });
  expect(routingSettings({ ORS_REQUESTS_PER_MINUTE: "0" }).requestsPerMinute).toBe(0);
});

test.each(["abc", "-1", "1.5", "Infinity"])("a limit of %s is refused, naming the setting", (value) => {
  for (const setting of ["ORS_REQUESTS_PER_MINUTE", "ORS_USER_REQUESTS_PER_MINUTE", "ORS_USER_REQUESTS_PER_DAY"]) {
    expect(() => routingSettings({ [setting]: value })).toThrow(`${setting} must be a whole number of 0 or more`);
  }
});

test.each(["abc", "0", "-1", "Infinity"])("a time limit of %s is refused, naming the setting", (value) => {
  expect(() => routingSettings({ ORS_TIMEOUT_SECONDS: value })).toThrow("ORS_TIMEOUT_SECONDS must be a number above zero");
});

// The matrix: from one place to many, distance and travel time only.

const utrecht = { lat: 52.0907, lon: 5.1214 };
// As OpenRouteService answers POST /v2/matrix/{profile}: one row for the one source, a value per destination.
const matrixAnswer = (distances: unknown = [[213456.7, 45678.9]], durations: unknown = [[7654.3, 2345.6]]) => ({
  durations,
  distances,
  destinations: [{ location: [5.691, 50.8514], snapped_distance: 3.2 }, { location: [5.1214, 52.0907], snapped_distance: 1.1 }],
  sources: [{ location: [4.8852, 52.36], snapped_distance: 2.5 }],
  metadata: { attribution: "openrouteservice.org | OpenStreetMap contributors", service: "matrix" },
});

test("a matrix gives the distance and travel time to every destination, in the order asked", async () => {
  answerJson(matrixAnswer());
  expect(await router().matrix(amsterdam, [maastricht, utrecht], "cycling-regular")).toEqual([
    { distanceMeters: 213456.7, durationSeconds: 7654.3 },
    { distanceMeters: 45678.9, durationSeconds: 2345.6 },
  ]);
});

test("OpenRouteService is asked for one matrix: the source first, then the destinations, as [lon, lat], for distance and duration", async () => {
  answerJson(matrixAnswer());
  // The 6th decimal is rounded away, as for a route.
  await createRouter({ baseUrl: `${baseUrl}/`, apiKey: "the-secret-key" }).matrix({ lat: 52.360004, lon: 4.885196 }, [maastricht, utrecht], "foot-walking");
  expect(asked).toEqual([
    {
      method: "POST",
      url: "/ors/v2/matrix/foot-walking",
      authorization: "the-secret-key",
      contentType: "application/json",
      body: { locations: [[4.8852, 52.36], [5.691, 50.8514], [5.1214, 52.0907]], sources: [0], destinations: [1, 2], metrics: ["distance", "duration"] },
    },
  ]);
});

// OpenRouteService answers null for a pair it has no route for: see the comment at `readMatrix` in routing.ts.
test("a pair that OpenRouteService answers null for has no route: a result, not a failure", async () => {
  answerJson(matrixAnswer([[null, 45678.9]], [[null, 2345.6]]));
  expect(await router().matrix(amsterdam, [maastricht, utrecht], "driving-car")).toEqual(["no_route", { distanceMeters: 45678.9, durationSeconds: 2345.6 }]);
  expect(console.error).not.toHaveBeenCalled();
});

test.each([
  ["an error status", () => answerJson({ error: { code: 6099, message: "secret detail" } }, 500)],
  ["a refusal of the key", () => answerJson({ error: "Access to this API has been disallowed" }, 403)],
  ["too many requests, time after time", () => answerJson({ error: "Rate limit exceeded" }, 429)],
  ["a request it rejects", () => answerJson({ error: { code: 6004, message: "too many locations" } }, 400)],
  ["something not found", () => answerJson({ error: { code: 6010, message: "Point not found" } }, 404)],
  ["an answer that is not JSON", () => (answer = (_request, response) => response.end("<html>"))],
  ["JSON null", () => answerJson(null)],
  ["an answer without distances", () => answerJson({ durations: [[7654.3, 2345.6]] })],
  ["an answer without durations", () => answerJson({ distances: [[213456.7, 45678.9]] })],
  ["no row", () => answerJson(matrixAnswer([], []))],
  ["a row too many", () => answerJson(matrixAnswer([[1, 2], [3, 4]], [[1, 2], [3, 4]]))],
  ["a value too few", () => answerJson(matrixAnswer([[213456.7]], [[7654.3]]))],
  ["a value too many", () => answerJson(matrixAnswer([[1, 2, 3]], [[1, 2, 3]]))],
  ["a row that is no list", () => answerJson(matrixAnswer(["x"], ["y"]))],
  ["a negative distance", () => answerJson(matrixAnswer([[-1, 45678.9]]))],
  ["a negative duration", () => answerJson(matrixAnswer(undefined, [[7654.3, -5]]))],
  ["a distance that is no number", () => answerJson(matrixAnswer([["far", 45678.9]]))],
  ["a duration that is not finite", () => answerJson(matrixAnswer(undefined, [[7654.3, "Infinity"]]))],
  ["a distance without a duration", () => answerJson(matrixAnswer(undefined, [[null, 2345.6]]))],
  ["a duration without a distance", () => answerJson(matrixAnswer([[213456.7, null]]))],
  ["a dropped connection", () => (answer = (request) => request.socket.destroy())],
])("every pair of a matrix is unavailable on %s, and nothing is kept", async (_what, arrange) => {
  arrange();
  const kept: unknown[] = [];
  const cache = { get: async () => null, put: async (...entry: unknown[]) => void kept.push(entry) };
  expect(await createRouter({ baseUrl, apiKey: "the-secret-key", wait }, cache).matrix(amsterdam, [maastricht, utrecht], "driving-car")).toEqual(["unavailable", "unavailable"]);
  expect(kept).toEqual([]);
});

test("a matrix is unavailable when OpenRouteService does not answer in time", async () => {
  answer = () => {};
  const started = Date.now();
  expect(await router(100).matrix(amsterdam, [maastricht], "driving-car")).toEqual(["unavailable"]);
  expect(Date.now() - started).toBeLessThan(2000);
});

test("a failing matrix is logged with its cause, never with the key or OpenRouteService's own words", async () => {
  answerJson({ error: { code: 6099, message: "secret detail" } }, 500);
  await router().matrix(amsterdam, [maastricht], "foot-walking");
  const logged = JSON.stringify(vi.mocked(console.error).mock.calls);
  expect(logged).toContain("foot-walking matrix");
  expect(logged).toContain("HTTP 500");
  expect(logged).not.toContain("the-secret-key");
  expect(logged).not.toContain("secret detail");
});

test("on HTTP 429 the matrix is asked for again, as a route is", async () => {
  answerInTurn(tooMany, tooMany, [matrixAnswer()]);
  expect(await router().matrix(amsterdam, [maastricht, utrecht], "driving-car")).toMatchObject([{ distanceMeters: 213456.7 }, { distanceMeters: 45678.9 }]);
  expect(waits).toEqual([1000, 2000]);
  answerInTurn(tooMany);
  expect(await router().matrix(amsterdam, [maastricht], "driving-car")).toEqual(["unavailable"]);
  expect(asked).toHaveLength(6);
});

test("a matrix is one call of the minute's budget, however many destinations it has", async () => {
  answerJson(matrixAnswer());
  const gateway = budgeted({ now: 0 });
  expect(await gateway.matrix(amsterdam, [maastricht, utrecht], "driving-car")).toMatchObject([{}, {}]);
  expect(await gateway.matrix(amsterdam, [maastricht, utrecht], "cycling-regular")).toMatchObject([{}, {}]);
  expect(await gateway.matrix(amsterdam, [maastricht, utrecht], "foot-walking")).toEqual(["unavailable", "unavailable"]);
  // The route shares that budget.
  expect(await gateway.route(amsterdam, maastricht, "driving-car")).toBe("unavailable");
  expect(asked).toHaveLength(2);
  expect(JSON.stringify(vi.mocked(console.error).mock.calls)).toContain("2 calls a minute");
});

test("a destination at the source's own spot is no distance, and only the others are asked for", async () => {
  answerJson(matrixAnswer([[45678.9]], [[2345.6]]));
  expect(await router().matrix(amsterdam, [{ lat: 52.360001, lon: 4.885201 }, utrecht], "driving-car")).toEqual([
    { distanceMeters: 0, durationSeconds: 0 },
    { distanceMeters: 45678.9, durationSeconds: 2345.6 },
  ]);
  expect(asked.map(({ body }) => body)).toEqual([{ locations: [[4.8852, 52.36], [5.1214, 52.0907]], sources: [0], destinations: [1], metrics: ["distance", "duration"] }]);
});

test("a matrix with nothing to ask makes no call: no destinations, or only the source's own spot", async () => {
  answerJson(matrixAnswer());
  expect(await router().matrix(amsterdam, [], "driving-car")).toEqual([]);
  expect(await router().matrix(amsterdam, [amsterdam], "driving-car")).toEqual([{ distanceMeters: 0, durationSeconds: 0 }]);
  expect(asked).toEqual([]);
});

test("without a key no matrix is asked for", async () => {
  answerJson(matrixAnswer());
  expect(await createRouter({ baseUrl, apiKey: "" }).matrix(amsterdam, [maastricht], "driving-car")).toEqual(["unavailable"]);
  expect(asked).toEqual([]);
});

test("only the pairs that are not cached are asked for, and what comes back is kept without a line", async () => {
  answerJson(matrixAnswer([[45678.9, null]], [[2345.6, null]]));
  const kept: unknown[] = [];
  const paris = { lat: 48.8584, lon: 2.2945 };
  const lyon = { lat: 45.764, lon: 4.8357 };
  const cache = {
    // Maastricht is cached as a route with its line, Paris as "no route".
    get: async (_from: unknown, to: typeof amsterdam) =>
      to.lat === maastricht.lat ? { distanceMeters: 5, durationSeconds: 6, geometry: [amsterdam, maastricht] } : to.lat === paris.lat ? ("no_route" as const) : null,
    put: async (...entry: unknown[]) => void kept.push(entry),
  };
  const gateway = createRouter({ baseUrl, apiKey: "k" }, cache);
  expect(await gateway.matrix(amsterdam, [maastricht, utrecht, paris, lyon], "driving-car")).toEqual([
    { distanceMeters: 5, durationSeconds: 6 },
    { distanceMeters: 45678.9, durationSeconds: 2345.6 },
    "no_route",
    "no_route",
  ]);
  expect(asked.map(({ body }) => body)).toEqual([{ locations: [[4.8852, 52.36], [5.1214, 52.0907], [4.8357, 45.764]], sources: [0], destinations: [1, 2], metrics: ["distance", "duration"] }]);
  expect(kept).toEqual([
    [amsterdam, utrecht, "driving-car", { distanceMeters: 45678.9, durationSeconds: 2345.6 }],
    [amsterdam, lyon, "driving-car", "no_route"],
  ]);
});

test("a matrix that is cached in full makes no call, and asked for what is cached only it never does", async () => {
  answerJson(matrixAnswer());
  const travel = { distanceMeters: 5, durationSeconds: 6, geometry: null };
  const cache = { get: async (_from: unknown, to: typeof amsterdam) => (to.lat === maastricht.lat ? travel : null), put: async () => {} };
  const gateway = budgeted({ now: 0 }, cache);
  expect(await gateway.matrix(amsterdam, [maastricht], "driving-car")).toEqual([{ distanceMeters: 5, durationSeconds: 6 }]);
  expect(await gateway.matrix(amsterdam, [maastricht, utrecht], "driving-car", true)).toEqual([{ distanceMeters: 5, durationSeconds: 6 }, "unavailable"]);
  expect(asked).toEqual([]);
  expect(console.error).not.toHaveBeenCalled();
});

test("a cached entry without a line does not answer a route request: the route is fetched and kept", async () => {
  answerJson(directions());
  const kept: unknown[] = [];
  const cache = { get: async () => ({ distanceMeters: 5, durationSeconds: 6, geometry: null }), put: async (...entry: unknown[]) => void kept.push(entry) };
  const gateway = createRouter({ baseUrl, apiKey: "k" }, cache);
  const route = { distanceMeters: 213456.7, durationSeconds: 7654.3, geometry: [amsterdam, { lat: 51.6, lon: 5.3 }, maastricht] };
  expect(await gateway.route(amsterdam, maastricht, "driving-car")).toEqual(route);
  expect(kept).toEqual([[amsterdam, maastricht, "driving-car", route]]);
  // Asked for what is cached only, there is no route to give.
  expect(await gateway.route(amsterdam, maastricht, "driving-car", true)).toBe("unavailable");
  expect(asked).toHaveLength(1);
});

// OpenRouteService's hosted API takes 3,500 source-destination pairs in one matrix.
test("more destinations than one matrix may have are asked for in more than one, and after a failure no further one is", async () => {
  const many = Array.from({ length: 3501 }, (_, index) => ({ lat: 10 + index / 1000, lon: 5 }));
  answer = (_request, response) => {
    const { destinations } = asked.at(-1)!.body as { destinations: number[] };
    const row = destinations.map((index) => index);
    response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ distances: [row], durations: [row] }));
  };
  const all = await router().matrix(amsterdam, many, "driving-car");
  expect(asked.map(({ body }) => (body as { destinations: number[] }).destinations.length)).toEqual([3500, 1]);
  expect(all[3499]).toEqual({ distanceMeters: 3500, durationSeconds: 3500 });
  expect(all[3500]).toEqual({ distanceMeters: 1, durationSeconds: 1 });
  asked.length = 0;
  answerJson({ error: "Internal server error" }, 500);
  expect(new Set(await router().matrix(amsterdam, many, "driving-car"))).toEqual(new Set(["unavailable"]));
  expect(asked).toHaveLength(1);
});

// The isochrone: the area reachable from one place within some minutes.

// As OpenRouteService answers POST /v2/isochrones/{profile}: a GeoJSON polygon of [lon, lat] rings.
const ring = [[4.8, 52.3], [4.97, 52.3], [4.97, 52.42], [4.8, 52.3]];
const hole = [[4.88, 52.35], [4.89, 52.35], [4.89, 52.36], [4.88, 52.35]];
const isochroneAnswer = (geometry: unknown = { type: "Polygon", coordinates: [ring, hole] }) => ({
  type: "FeatureCollection",
  bbox: [4.8, 52.3, 4.97, 52.42],
  features: [{ type: "Feature", properties: { group_index: 0, value: 1200, center: [4.8852, 52.36] }, geometry }],
  metadata: { attribution: "openrouteservice.org | OpenStreetMap contributors", service: "isochrones" },
});
const asCoordinates = (points: number[][]) => points.map(([lon, lat]) => ({ lat, lon }));

test("an area comes as rings of latitude and longitude: the outline first, then its holes", async () => {
  answerJson(isochroneAnswer());
  expect(await router().isochrone(amsterdam, "cycling-regular", 20)).toEqual([asCoordinates(ring), asCoordinates(hole)]);
});

test("OpenRouteService is asked for the isochrone of the rounded location as [lon, lat], with the minutes in seconds", async () => {
  answerJson(isochroneAnswer());
  await createRouter({ baseUrl: `${baseUrl}/`, apiKey: "the-secret-key" }).isochrone({ lat: 52.360004, lon: 4.885196 }, "foot-walking", 45);
  expect(asked).toEqual([
    {
      method: "POST",
      url: "/ors/v2/isochrones/foot-walking",
      authorization: "the-secret-key",
      contentType: "application/json",
      body: { locations: [[4.8852, 52.36]], range: [2700] },
    },
  ]);
});

// See the comment at `readArea` in routing.ts for where these come from.
test.each([
  ["an answer without an area", () => answerJson({ type: "FeatureCollection", features: [] })],
  ["no node near the location", () => answerJson({ error: { code: 3099, message: "The closest node is null." } }, 500)],
])("when OpenRouteService has %s there is no area: a result, not a failure, and it is cached", async (_what, arrange) => {
  arrange();
  const kept: unknown[] = [];
  const cache = { get: async () => null, put: async (...entry: unknown[]) => void kept.push(entry) };
  expect(await createRouter({ baseUrl, apiKey: "k" }, undefined, cache).isochrone(amsterdam, "driving-car", 60)).toBe("no_route");
  expect(kept).toEqual([[amsterdam, "driving-car", 60, "no_route"]]);
  expect(console.error).not.toHaveBeenCalled();
});

test.each([
  ["another internal error", () => answerJson({ error: { code: 3099, message: "Unknown internal error" } }, 500)],
  ["the no-node words on another status", () => answerJson({ error: { code: 3099, message: "The closest node is null." } }, 400)],
  ["a refused range", () => answerJson({ error: { code: 3004, message: "Parameter 'range=3900.0' is out of range." } }, 400)],
  ["too many requests, time after time", () => answerJson({ error: "Rate limit exceeded" }, 429)],
  ["an answer that is not JSON", () => (answer = (_request, response) => response.end("<html>"))],
  ["JSON null", () => answerJson(null)],
  ["an area that is no polygon", () => answerJson(isochroneAnswer({ type: "LineString", coordinates: ring }))],
  ["a ring of three points", () => answerJson(isochroneAnswer({ type: "Polygon", coordinates: [ring.slice(1)] }))],
  ["a polygon without rings", () => answerJson(isochroneAnswer({ type: "Polygon", coordinates: [] }))],
  ["a point that is not on earth", () => answerJson(isochroneAnswer({ type: "Polygon", coordinates: [[...ring.slice(0, 3), [4.8, 152.3], ring[0]]] }))],
  ["a dropped connection", () => (answer = (request) => request.socket.destroy())],
])("an area is unavailable on %s, and that is not cached", async (_what, arrange) => {
  arrange();
  const kept: unknown[] = [];
  const cache = { get: async () => null, put: async (...entry: unknown[]) => void kept.push(entry) };
  expect(await createRouter({ baseUrl, apiKey: "k", wait }, undefined, cache).isochrone(amsterdam, "driving-car", 60)).toBe("unavailable");
  expect(kept).toEqual([]);
});

test("an area is unavailable when OpenRouteService does not answer in time, and a failure is logged without the key or OpenRouteService's own words", async () => {
  answer = () => {};
  expect(await router(100).isochrone(amsterdam, "driving-car", 5)).toBe("unavailable");
  answerJson({ error: { code: 3099, message: "secret detail" } }, 500);
  await router().isochrone(amsterdam, "foot-walking", 5);
  const logged = JSON.stringify(vi.mocked(console.error).mock.calls);
  expect(logged).toContain("foot-walking isochrone");
  expect(logged).toContain("HTTP 500");
  expect(logged).not.toContain("the-secret-key");
  expect(logged).not.toContain("secret detail");
});

test("on HTTP 429 the area is asked for again, as a route is", async () => {
  answerInTurn(tooMany, tooMany, [isochroneAnswer()]);
  expect(await router().isochrone(amsterdam, "driving-car", 30)).toHaveLength(2);
  expect(waits).toEqual([1000, 2000]);
});

test("an area is a call of the minute's budget, and a cached one is given without a call", async () => {
  answerJson(isochroneAnswer());
  const area = [asCoordinates(ring)];
  const cache = { get: async (_at: unknown, _profile: unknown, minutes: number) => (minutes === 5 ? area : null), put: async () => {} };
  const gateway = createRouter({ baseUrl, apiKey: "k", wait, requestsPerMinute: 1, now: () => 0 }, undefined, cache);
  expect(await gateway.isochrone(amsterdam, "driving-car", 5)).toBe(area);
  expect(await gateway.isochrone(amsterdam, "driving-car", 10)).toHaveLength(2);
  expect(await gateway.isochrone(amsterdam, "driving-car", 15)).toBe("unavailable");
  expect(await gateway.route(amsterdam, maastricht, "driving-car")).toBe("unavailable");
  expect(asked).toHaveLength(1);
});

test("without a key no area is asked for", async () => {
  answerJson(isochroneAnswer());
  expect(await createRouter({ baseUrl, apiKey: "" }).isochrone(amsterdam, "driving-car", 5)).toBe("unavailable");
  expect(asked).toEqual([]);
});

test("the most minutes of an area per profile come from the settings: 60 each when not set", () => {
  const sixty = { "driving-car": 60, "cycling-regular": 60, "foot-walking": 60 };
  expect(isochroneMaxMinutes({})).toEqual(sixty);
  expect(isochroneMaxMinutes({ ISOCHRONE_MAX_MINUTES_CAR: "", ISOCHRONE_MAX_MINUTES_BIKE: "", ISOCHRONE_MAX_MINUTES_FOOT: "" })).toEqual(sixty);
  expect(isochroneMaxMinutes({ ISOCHRONE_MAX_MINUTES_CAR: "30", ISOCHRONE_MAX_MINUTES_BIKE: "120", ISOCHRONE_MAX_MINUTES_FOOT: "5" })).toEqual({
    "driving-car": 30,
    "cycling-regular": 120,
    "foot-walking": 5,
  });
});

test.each(["abc", "0", "-5", "7", "12.5", "Infinity"])("a most minutes of %s is refused, naming the setting", (value) => {
  expect(() => isochroneMaxMinutes({ ISOCHRONE_MAX_MINUTES_BIKE: value })).toThrow("ISOCHRONE_MAX_MINUTES_BIKE must be a multiple of 5 of at least 5");
});
