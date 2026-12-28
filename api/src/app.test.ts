import { once } from "node:events";
import { createServer, request, type Server } from "node:http";
import { connect, type AddressInfo } from "node:net";
import { afterEach, expect, test, vi } from "vitest";
import { createApp } from "./app.ts";
import { loginSettings, type Db } from "./auth.ts";
import { createClock } from "./clock.ts";
import type { FoundPlace } from "@holiday-planner/shared";
import type { Geocoder } from "./geocoding.ts";
import { limitPasswordChecks, passwordCheckSettings, passwordCheckTurn } from "./password.ts";
import type { Router } from "./routing.ts";
import { accessTrip } from "./trips.ts";

// The real trip access, which one test below overrules: no role is refused an action of a trip it can see yet.
vi.mock("./trips.ts", async (original) => {
  const trips = await original<typeof import("./trips.ts")>();
  return { ...trips, accessTrip: vi.fn(trips.accessTrip) };
});

let server: Server;
afterEach(() => {
  server?.close();
  vi.restoreAllMocks();
});

async function get(path: string, checkDatabase: () => Promise<unknown>, method = "GET") {
  server = createServer(createApp({ query: checkDatabase } as unknown as Db)).listen(0);
  const { port } = server.address() as AddressInfo;
  // State-changing requests must be JSON, so the other methods say they are.
  const headers = method === "GET" ? undefined : { "content-type": "application/json" };
  const response = await fetch(`http://localhost:${port}${path}`, { method, headers });
  return { status: response.status, type: response.headers.get("content-type"), body: await bodyOf(response) };
}

/** The body as JSON, or as text when the API did not send JSON (the health check). */
async function bodyOf(response: Response) {
  return response.headers.get("content-type")?.startsWith("application/json") ? response.json() : response.text();
}

// Public: it says only whether the app works, never what is wrong.
test("health answers 200 with just ok when the database check succeeds", async () => {
  expect(await get("/health", async () => {})).toEqual({ status: 200, type: "text/plain; charset=utf-8", body: "ok" });
});

test("health answers 503 with just unavailable when the database check fails", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  const failing = () => Promise.reject(new Error("connection refused"));
  expect(await get("/health", failing)).toEqual({ status: 503, type: "text/plain; charset=utf-8", body: "unavailable" });
});

test("health logs why the database check failed", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  await get("/health", () => Promise.reject(new Error("connection refused")));
  expect(log.mock.calls.flat().join(" ")).toContain("connection refused");
});

test("health answers only to GET", async () => {
  expect(await get("/health", async () => {}, "POST")).toMatchObject({
    status: 404,
    body: { code: "not_found" },
  });
});

test("an unknown path answers 404 with the code not_found", async () => {
  expect(await get("/nope", async () => {})).toMatchObject({
    status: 404,
    body: { code: "not_found" },
  });
});

// These tests never reach the database.
const noDatabase = { query: async () => ({ rows: [] }) } as unknown as Db;

// The test controls: the app with a clock that stands at midnight, 1 January 2026.
async function post(path: string, body: unknown, testControls = true) {
  const clock = createClock(() => Date.parse("2026-01-01T00:00:00Z"));
  server = createServer(createApp(noDatabase, { clock, testControls })).listen(0);
  const { port } = server.address() as AddressInfo;
  const send = async (path: string, body: unknown) => {
    const response = await fetch(`http://localhost:${port}${path}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    return { status: response.status, body: await response.json() };
  };
  return { ...(await send(path, body)), send };
}

test("shifting the clock moves the API's time forward", async () => {
  vi.spyOn(console, "warn").mockImplementation(() => {});
  expect(await post("/test/clock/shift", { seconds: 3600 })).toMatchObject({
    status: 200,
    body: { now: "2026-01-01T01:00:00.000Z" },
  });
});

test("clock shifts add up, and a reset brings the real time back", async () => {
  vi.spyOn(console, "warn").mockImplementation(() => {});
  const { send } = await post("/test/clock/shift", { seconds: 3600 });
  expect(await send("/test/clock/shift", { seconds: 86400 })).toEqual({
    status: 200,
    body: { now: "2026-01-02T01:00:00.000Z" },
  });
  expect(await send("/test/clock/reset", {})).toEqual({
    status: 200,
    body: { now: "2026-01-01T00:00:00.000Z" },
  });
  // A query string does not change the route.
  expect(await send("/test/clock/reset?x=1", {})).toEqual({ status: 200, body: { now: "2026-01-01T00:00:00.000Z" } });
});

test("the clock only shifts forward, by a number of seconds", async () => {
  vi.spyOn(console, "warn").mockImplementation(() => {});
  const { send, ...first } = await post("/test/clock/shift", { seconds: -60 });
  expect(first).toEqual({ status: 400, body: { code: "invalid_request" } });
  for (const body of [{ seconds: 0 }, { seconds: "60" }, {}, null, "soon"]) {
    expect(await send("/test/clock/shift", body)).toEqual({
      status: 400,
      body: { code: "invalid_request" },
    });
  }
  expect((await send("/test/clock/reset", {})).body).toEqual({ now: "2026-01-01T00:00:00.000Z" });
});

test("without the test controls the clock cannot be shifted or reset", async () => {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  const { send, ...shift } = await post("/test/clock/shift", { seconds: 3600 }, false);
  expect(shift).toEqual({ status: 404, body: { code: "not_found" } });
  expect(await send("/test/clock/reset", {})).toEqual({ status: 404, body: { code: "not_found" } });
  expect(warn).not.toHaveBeenCalled();
});

test("a session's requests under /trips can be made to wait, as on a busy server, and to stop waiting", async () => {
  vi.spyOn(console, "warn").mockImplementation(() => {});
  server = createServer(createApp(noDatabase, { testControls: true })).listen(0);
  const { port } = server.address() as AddressInfo;
  const send = (path: string, cookie: string, body?: unknown) =>
    fetch(`http://localhost:${port}${path}`, {
      method: body === undefined ? "GET" : "POST",
      headers: { "content-type": "application/json", cookie },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  /** How long a trip list of the session `cookie` takes to be answered, in milliseconds. */
  const listTime = async (cookie: string) => {
    const start = performance.now();
    await send("/trips", cookie);
    return performance.now() - start;
  };
  // Long enough that an answer without the wait, even on a busy machine, is far quicker.
  const ms = 1500;
  expect((await send("/test/trips/delay", "session=slow", { ms })).status).toBe(204);
  expect(await listTime("session=slow")).toBeGreaterThanOrEqual(ms - 10);
  // Another session goes on as before.
  expect(await listTime("session=other")).toBeLessThan(ms / 2);
  expect((await send("/test/trips/delay", "session=slow", { ms: 0 })).status).toBe(204);
  expect(await listTime("session=slow")).toBeLessThan(ms / 2);
});

test("a delay needs a session and a number of milliseconds, and only exists with the test controls", async () => {
  vi.spyOn(console, "warn").mockImplementation(() => {});
  expect(await post("/test/trips/delay", { ms: 300 })).toMatchObject({ status: 400, body: { code: "invalid_request" } });
  server.close();
  server = createServer(createApp(noDatabase, { testControls: true })).listen(0);
  const { port } = server.address() as AddressInfo;
  for (const body of [{ ms: -1 }, { ms: 1.5 }, { ms: "300" }, {}, null]) {
    const response = await fetch(`http://localhost:${port}/test/trips/delay`, {
      method: "POST",
      headers: { "content-type": "application/json", cookie: "session=slow" },
      body: JSON.stringify(body),
    });
    expect(response.status).toBe(400);
  }
  server.close();
  expect(await post("/test/trips/delay", { ms: 300 }, false)).toMatchObject({ status: 404, body: { code: "not_found" } });
});

test("without the test controls the failed-login attempts cannot be cleared", async () => {
  const query = vi.fn(async () => ({ rows: [] }));
  server = createServer(createApp({ query } as unknown as Db)).listen(0);
  const { port } = server.address() as AddressInfo;
  const response = await fetch(`http://localhost:${port}/test/login-attempts/clear`, {
    method: "POST",
    headers: { "content-type": "application/json" },
  });
  expect(response.status).toBe(404);
  expect(await response.json()).toEqual({ code: "not_found" });
  expect(query).not.toHaveBeenCalled();
});

test("the app warns at startup when the test controls are on", () => {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  server = createServer(createApp(noDatabase, { testControls: true }));
  expect(warn.mock.calls.flat().join(" ")).toContain("TEST_CONTROLS");
});

test("shifting the clock with a body that is not JSON is refused", async () => {
  vi.spyOn(console, "warn").mockImplementation(() => {});
  server = createServer(createApp(noDatabase, { testControls: true })).listen(0);
  const { port } = server.address() as AddressInfo;
  const response = await fetch(`http://localhost:${port}/test/clock/shift`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: "{",
  });
  expect(response.status).toBe(400);
  expect(await response.json()).toEqual({ code: "invalid_request" });
});

/** Sends one request to a new app on `db`, after closing the app of the previous call. */
async function send(
  method: string,
  path: string,
  headers: Record<string, string> = {},
  body?: string,
  db: Db = noDatabase,
) {
  server?.close();
  server = createServer(createApp(db)).listen(0);
  const { port } = server.address() as AddressInfo;
  const response = await fetch(`http://localhost:${port}${path}`, { method, headers, body });
  return { status: response.status, body: await bodyOf(response), port };
}

/** As `send`, but the path goes out exactly as written: fetch would tidy `/x/../trips` into `/trips` first. */
async function sendRaw(method: string, path: string, headers: Record<string, string> = {}, db: Db = noDatabase) {
  server?.close();
  server = createServer(createApp(db)).listen(0);
  const { port } = server.address() as AddressInfo;
  const sent = request({ port, path, method, headers });
  sent.end();
  const [response] = (await once(sent, "response")) as [import("node:http").IncomingMessage];
  let text = "";
  for await (const chunk of response) text += chunk;
  return { status: response.statusCode, body: JSON.parse(text) };
}

test("a state-changing request that is not JSON is refused, whatever its path", async () => {
  const form = { "content-type": "application/x-www-form-urlencoded" };
  const refused = { status: 415, body: { code: "unsupported_media_type" } };
  expect(await send("POST", "/auth/login", form, "username=admin&password=x")).toMatchObject(refused);
  expect(await send("POST", "/auth/logout")).toMatchObject(refused);
  expect(await send("PUT", "/anything", { "content-type": "text/plain" }, "{}")).toMatchObject(refused);
  expect(await send("DELETE", "/anything")).toMatchObject(refused);
  expect(await send("POST", "/auth/login", { "content-type": "application/jsonx" }, "{}")).toMatchObject(refused);
});

test("the current-user endpoint answers not_authenticated without a session", async () => {
  expect(await send("GET", "/auth/me")).toMatchObject({ status: 401, body: { code: "not_authenticated" } });
});

const json = { "content-type": "application/json; charset=utf-8" };

test("a login without username or password names the missing field", async () => {
  expect(await send("POST", "/auth/login", json, JSON.stringify({ password: "long-enough-1" }))).toMatchObject({
    status: 400,
    body: { code: "validation_failed", field: "username", reason: "required" },
  });
  expect(
    await send("POST", "/auth/login", json, JSON.stringify({ username: "someone", password: "" })),
  ).toMatchObject({
    status: 400,
    body: { code: "validation_failed", field: "password", reason: "required" },
  });
  expect(
    await send("POST", "/auth/login", json, JSON.stringify({ username: "someone", password: "x".repeat(201) })),
  ).toMatchObject({ status: 400, body: { code: "validation_failed", field: "password", reason: "too_long" } });
});

test("a login whose body is not valid JSON, or too large to be a login, is an invalid request", async () => {
  const invalid = { status: 400, body: { code: "invalid_request" } };
  expect(await send("POST", "/auth/login", json, "not json")).toMatchObject(invalid);
  expect(await send("POST", "/auth/login", json, "")).toMatchObject(invalid);
  // JSON, but not an object with fields.
  expect(await send("POST", "/auth/login", json, '"admin"')).toMatchObject(invalid);
  expect(await send("POST", "/auth/login", json, "null")).toMatchObject(invalid);
  const huge = JSON.stringify({ username: "someone", password: "long-enough-1", padding: "x".repeat(100_000) });
  expect(await send("POST", "/auth/login", json, huge)).toMatchObject(invalid);
});

test("a username with a control character is refused before the database is asked", async () => {
  const query = vi.fn(async () => ({ rows: [] }));
  const db = { query } as unknown as Db;
  for (const username of ["ad\u0000min", "admin\u0000", "ad\nmin", "ad\u007fmin", "ad\u001bmin"]) {
    expect(
      await send("POST", "/auth/login", json, JSON.stringify({ username, password: "long-enough-1" }), db),
    ).toMatchObject({
      status: 400,
      body: { code: "validation_failed", field: "username", reason: "invalid_characters" },
    });
  }
  expect(query).not.toHaveBeenCalled();
});

test("white space around the username is trimmed, not refused", async () => {
  expect(
    await send("POST", "/auth/login", json, JSON.stringify({ username: " nobody\n", password: "long-enough-1" })),
  ).toMatchObject({ status: 401, body: { code: "invalid_login" } });
});

test("a login that finds the password checks' queue full answers busy at once, without counting an attempt", async () => {
  // Makes the hash for unknown usernames first, which needs a turn of its own.
  await send("POST", "/auth/login", json, JSON.stringify({ username: "nobody", password: "long-enough-1" }));
  limitPasswordChecks({ atOnce: 1, waiting: 0 });
  const held = passwordCheckTurn()!;
  try {
    const query = vi.fn(async () => ({ rows: [] }));
    expect(
      await send("POST", "/auth/login", json, JSON.stringify({ username: "nobody", password: "long-enough-1" }), { query } as unknown as Db),
    ).toMatchObject({ status: 503, body: { code: "busy" } });
    expect(query).not.toHaveBeenCalled();
    // A password change that finds the queue full counts no wrong current password either.
    const profileQuery = vi.fn(sessionOf(false).query);
    expect(
      await send("PUT", "/auth/me", withSession, JSON.stringify({ currentPassword: "long-enough-1", newPassword: "long-enough-2" }), { query: profileQuery } as unknown as Db),
    ).toMatchObject({ status: 503, body: { code: "busy" } });
    expect(JSON.stringify(profileQuery.mock.calls)).not.toContain("login_attempts");
    // Any other password hash answers busy too: here a new user.
    expect(await send("POST", "/users", withSession, JSON.stringify(newUser), sessionOf(true))).toMatchObject({ status: 503, body: { code: "busy" } });
  } finally {
    (await held)();
    limitPasswordChecks(passwordCheckSettings({}));
  }
});

// A database that fails every query, as during an outage.
const brokenDatabase = {
  query: async () => {
    throw new Error("connection terminated: secret-detail-of-the-database");
  },
} as unknown as Db;

test.each([
  ["POST", "/auth/login", json, JSON.stringify({ username: "someone", password: "the-typed-password" })],
  ["POST", "/auth/logout", { ...json, cookie: "session=the-session-token" }, undefined],
  ["GET", "/auth/me", { cookie: "session=the-session-token" }, undefined],
])("%s %s answers internal_error when the database fails, and the API keeps answering", async (method, path, headers, body) => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  const failed = await send(method, path, headers, body, brokenDatabase);
  expect(failed).toMatchObject({ status: 500, body: { code: "internal_error" } });
  // The same server still answers the next request.
  const next = await fetch(`http://localhost:${failed.port}/nope`);
  expect(next.status).toBe(404);
  // The log says what failed, without the password or the session token.
  const logged = log.mock.calls.flat().join(" ");
  expect(logged).toContain("connection terminated");
  expect(logged).not.toContain("the-typed-password");
  expect(logged).not.toContain("the-session-token");
});

const inviteToken = "TheInviteToken_-0123456789abcdefghijklmnopq";
test.each([
  ["GET", `/invites/${inviteToken}`, {}, undefined],
  ["POST", `/invites/${inviteToken}/accept`, { ...json, cookie: "session=the-session-token" }, "{}"],
  // A sign-up.
  ["POST", `/invites/${inviteToken}/accept`, json, JSON.stringify({ username: "newcomer", name: "New", password: "long-enough-1" })],
])("%s %s logs a failure without the invitation token", async (method, path, headers, body) => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  expect(await send(method, path, headers, body, brokenDatabase)).toMatchObject({ status: 500 });
  const logged = log.mock.calls.flat().join(" ");
  expect(logged).toContain("/invites/");
  expect(logged).toContain("connection terminated");
  expect(logged).not.toContain(inviteToken);
});

test("a client that breaks off in the middle of the request body does not stop the API", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  server = createServer(createApp(noDatabase)).listen(0);
  const { port } = server.address() as AddressInfo;
  const socket = connect(port, "localhost");
  await once(socket, "connect");
  socket.write("POST /auth/login HTTP/1.1\r\nHost: localhost\r\nContent-Type: application/json\r\nContent-Length: 100\r\n\r\n{");
  // Let the API start reading the body before the connection is cut.
  await new Promise((resolve) => setTimeout(resolve, 50));
  socket.destroy();
  // The API caught the failure itself: it did not become an unhandled rejection.
  await vi.waitFor(() =>
    expect(log.mock.calls.flat().join(" ")).toContain("POST /auth/login failed"),
  );
  const next = await fetch(`http://localhost:${port}/health`);
  expect(next.status).toBe(200);
});

test("the login settings default to 10 attempts, 100 per username, 15 minutes and 30 days", () => {
  const defaults = { maxAttempts: 10, maxUsernameAttempts: 100, attemptWindowMs: 900_000, sessionMs: 2_592_000_000 };
  expect(loginSettings({})).toEqual(defaults);
  expect(
    loginSettings({ LOGIN_MAX_ATTEMPTS: "", LOGIN_MAX_USERNAME_ATTEMPTS: "", LOGIN_ATTEMPT_WINDOW_MINUTES: "", SESSION_DAYS: "" }),
  ).toEqual(defaults);
});

test("the attempts per username default to 10 times the attempts per address", () => {
  expect(loginSettings({ LOGIN_MAX_ATTEMPTS: "5" }).maxUsernameAttempts).toBe(50);
});

test("the login settings come from the environment", () => {
  expect(
    loginSettings({ LOGIN_MAX_ATTEMPTS: "5", LOGIN_MAX_USERNAME_ATTEMPTS: "30", LOGIN_ATTEMPT_WINDOW_MINUTES: "30", SESSION_DAYS: "7" }),
  ).toEqual({ maxAttempts: 5, maxUsernameAttempts: 30, attemptWindowMs: 1_800_000, sessionMs: 604_800_000 });
});

test.each([
  ["LOGIN_MAX_ATTEMPTS", "ten"],
  ["LOGIN_MAX_ATTEMPTS", "0"],
  ["LOGIN_MAX_ATTEMPTS", "2.5"],
  ["LOGIN_MAX_USERNAME_ATTEMPTS", "0"],
  // Fewer than LOGIN_MAX_ATTEMPTS (10) would make the lock per address pointless.
  ["LOGIN_MAX_USERNAME_ATTEMPTS", "9"],
  ["LOGIN_ATTEMPT_WINDOW_MINUTES", "-15"],
  ["SESSION_DAYS", "Infinity"],
])("a login setting that is not a whole number above zero, or too low, is refused by name: %s=%s", (name, value) => {
  expect(() => loginSettings({ [name]: value })).toThrow(name);
});

// A database in which every session is that of this user, and every other query answers the same row.
const sessionOf = (isAdmin: boolean) =>
  ({ query: async () => ({ rows: [{ id: "7", name: "Someone", is_admin: isAdmin, language: null, color_mode: null, theme: "default" }] }) }) as unknown as Db;
const withSession = { ...json, cookie: "session=a-session-token" };
const newUser = { username: "newcomer", name: "New Comer", password: "long-enough-1" };

test.each([
  ["GET", "/users", undefined],
  ["POST", "/users", JSON.stringify(newUser)],
  ["PUT", "/users/7", JSON.stringify({ active: false })],
])("%s %s is for admins only: not_authenticated without a session, forbidden for another user", async (method, path, body) => {
  const headers = method === "GET" ? undefined : json;
  expect(await send(method, path, headers, body)).toMatchObject({ status: 401, body: { code: "not_authenticated" } });
  expect(await send(method, path, { ...headers, cookie: "session=a-session-token" }, body, sessionOf(false))).toMatchObject({
    status: 403,
    body: { code: "forbidden" },
  });
});

test.each(["/trips?all=true", "/trips?all=true&x=1", "/trips?x=1&all=true"])(
  "the list of all trips (%s) is for admins only: not_authenticated without a session, forbidden for another user",
  async (path) => {
    expect(await send("GET", path)).toMatchObject({ status: 401, body: { code: "not_authenticated" } });
    expect(await send("GET", path, withSession, undefined, sessionOf(false))).toMatchObject({ status: 403, body: { code: "forbidden" } });
    expect((await send("GET", path, withSession, undefined, sessionOf(true))).status).toBe(200);
  },
);

test.each(["/trips?all=false", "/trips?all=", "/trips?all", "/trips?x=1"])(
  "any other query (%s) gives the user's own list, after the session check",
  async (path) => {
    expect(await send("GET", path)).toMatchObject({ status: 401, body: { code: "not_authenticated" } });
    // Every query of this database answers a row that is not the user's trip: the own list leaves it out.
    expect(await send("GET", path, withSession, undefined, sessionOf(false))).toMatchObject({ status: 200, body: [] });
  },
);

test.each(["//", "///", "/\\"])("the odd target %s is not found, not a failure", async (path) => {
  expect(await sendRaw("GET", path)).toMatchObject({ status: 404, body: { code: "not_found" } });
});

test.each(["/x/../trips", "/./trips", "/trips%09", "http://api/trips"])("only the literal path /trips is the trip list, not %s", async (path) => {
  expect(await sendRaw("GET", path, withSession, sessionOf(true))).toMatchObject({ status: 404, body: { code: "not_found" } });
});

test("creating a trip with a query is creating a trip: the query does not change the route", async () => {
  expect(await send("POST", "/trips?x=1", json, "{}")).toMatchObject({ status: 401, body: { code: "not_authenticated" } });
  expect(await send("POST", "/trips?x=1", withSession, "{}", sessionOf(false))).toMatchObject({
    status: 400,
    body: { code: "validation_failed", field: "name" },
  });
});

test("users cannot be deleted", async () => {
  expect(await send("DELETE", "/users/8", withSession, undefined, sessionOf(true))).toMatchObject({
    status: 404,
    body: { code: "not_found" },
  });
});

test.each([
  [{ ...newUser, username: undefined }, "username", "required"],
  [{ ...newUser, username: "  " }, "username", "required"],
  [{ ...newUser, username: "ab" }, "username", "too_short"],
  [{ ...newUser, username: "a".repeat(31) }, "username", "too_long"],
  [{ ...newUser, username: "new comer" }, "username", "invalid_characters"],
  [{ ...newUser, username: "newcomer@home" }, "username", "invalid_characters"],
  [{ ...newUser, username: "nëwcomer" }, "username", "invalid_characters"],
  [{ ...newUser, name: " " }, "name", "required"],
  [{ ...newUser, name: 7 }, "name", "required"],
  [{ ...newUser, name: "n".repeat(101) }, "name", "too_long"],
  [{ ...newUser, name: "New\u0000Comer" }, "name", "invalid_characters"],
  [{ ...newUser, password: undefined }, "password", "required"],
  [{ ...newUser, password: "only-nine" }, "password", "too_short"],
  [{ ...newUser, password: "p".repeat(201) }, "password", "too_long"],
])("creating the user %j is refused at %s: %s", async (body, field, reason) => {
  expect(await send("POST", "/users", withSession, JSON.stringify(body), sessionOf(true))).toEqual({
    status: 400,
    body: { code: "validation_failed", field, reason },
    port: expect.any(Number),
  });
});

test.each([
  [{ password: "only-nine" }, "password", "too_short"],
  [{ password: "p".repeat(201) }, "password", "too_long"],
  [{ password: "" }, "password", "required"],
  [{ active: "no" }, "active", "invalid"],
  [{ isAdmin: 1 }, "isAdmin", "invalid"],
])("changing another user with %j is refused at %s: %s", async (body, field, reason) => {
  expect(await send("PUT", "/users/8", withSession, JSON.stringify(body), sessionOf(true))).toMatchObject({
    status: 400,
    body: { code: "validation_failed", field, reason },
  });
});

test.each([
  [{ active: false }, "active"],
  [{ isAdmin: false }, "isAdmin"],
  [{ password: "long-enough-1" }, "password"],
])("an admin cannot change their own account with %j", async (body, field) => {
  expect(await send("PUT", "/users/7", withSession, JSON.stringify(body), sessionOf(true))).toMatchObject({
    status: 400,
    body: { code: "validation_failed", field, reason: "own_account" },
  });
});

test("a body that is not a JSON object, or a user number that is none, is refused", async () => {
  const admin = sessionOf(true);
  expect(await send("POST", "/users", withSession, "[1]", admin)).toMatchObject({ status: 400, body: { code: "validation_failed" } });
  expect(await send("POST", "/users", withSession, "null", admin)).toMatchObject({ status: 400, body: { code: "invalid_request" } });
  expect(await send("PUT", "/users/8", withSession, "not json", admin)).toMatchObject({ status: 400, body: { code: "invalid_request" } });
  for (const id of ["abc", "-1", "1.5", "9".repeat(30), ""]) {
    expect(await send("PUT", `/users/${id}`, withSession, "{}", admin)).toMatchObject({ status: 404, body: { code: "not_found" } });
  }
});

test.each([{ active: false }, { isAdmin: false }, { password: "long-enough-1" }])(
  "another way of writing the admin's own number does not get past the own-account rule: %j",
  async (body) => {
    for (const id of ["07", "007", "+7", "7.0", "%37"]) {
      expect(await send("PUT", `/users/${id}`, withSession, JSON.stringify(body), sessionOf(true))).toMatchObject({
        status: 404,
        body: { code: "not_found" },
      });
    }
  },
);

test.each([
  [{ ...newUser, username: "abc" }],
  [{ ...newUser, username: "a".repeat(30) }],
  [{ ...newUser, username: "a.b-c_9" }],
  [{ ...newUser, name: "n".repeat(100) }],
  [{ ...newUser, password: "exactly-10" }],
  [{ ...newUser, password: "p".repeat(200) }],
])("creating a user with a value at the limit is accepted: %j", async (body) => {
  expect((await send("POST", "/users", withSession, JSON.stringify(body), sessionOf(true))).status).toBe(201);
});

// A database with one session (of user 7) and one trip (number 5, of user `ownerId`) that vanishes when it is changed.
const tripDatabase = (ownerId: string) => {
  const query = vi.fn(async (sql: string) => {
    if (sql.includes("update sessions")) {
      return { rows: [{ id: "7", name: "Seven", is_admin: false, language: null, color_mode: null, theme: "default" }] };
    }
    // Gone by the time the change locks it.
    if (sql.includes("for update")) return { rows: [] };
    if (sql.includes("from trips where id")) {
      return {
        rows: [{ id: "5", owner_id: ownerId, name: "Zomer", start_date: "2026-07-04", end_date: "2026-07-18", travel_mode: "car" }],
      };
    }
    return { rows: [] };
  });
  // A transaction runs on the same fake.
  return { query, db: { query, connect: async () => ({ query, release: () => {} }) } as unknown as Db };
};
const asUserSeven = { ...json, cookie: "session=abc" };
const summer = JSON.stringify({ name: "Zomer", startDate: "2026-07-04", endDate: "2026-07-18", travelMode: "car" });

test("a trip that was deleted while it was being changed is not found", async () => {
  const { db } = tripDatabase("7");
  expect(await send("GET", "/trips/5", asUserSeven, undefined, db)).toMatchObject({ status: 200, body: { id: "5" } });
  expect(await send("PUT", "/trips/5", asUserSeven, summer, db)).toMatchObject({
    status: 404,
    body: { code: "not_found" },
  });
});

test("access to a trip is decided before the body is looked at", async () => {
  const { db, query } = tripDatabase("8");
  const notFound = { status: 404, body: { code: "not_found" } };
  expect(await send("PUT", "/trips/5", asUserSeven, "{", db)).toMatchObject(notFound);
  expect(await send("PUT", "/trips/5", asUserSeven, JSON.stringify({ name: "" }), db)).toMatchObject(notFound);
  expect(await send("PUT", "/trips/5", asUserSeven, summer, db)).toMatchObject(notFound);
  expect(query.mock.calls.map(([sql]) => sql).filter((sql) => /^\s*(update trips|delete|insert)/.test(sql))).toEqual([]);
  // The owner's same bodies are refused for what they are.
  const own = tripDatabase("7").db;
  expect(await send("PUT", "/trips/5", asUserSeven, "{", own)).toMatchObject({ status: 400, body: { code: "invalid_request" } });
  expect(await send("PUT", "/trips/5", asUserSeven, JSON.stringify({ name: "" }), own)).toMatchObject({
    status: 400,
    body: { code: "validation_failed", field: "name", reason: "required" },
  });
});

test("an action that the trip access forbids answers forbidden, and nothing is changed", async () => {
  const { db, query } = tripDatabase("7");
  for (const [method, body] of [["GET", undefined], ["PUT", summer], ["DELETE", "{}"]] as const) {
    vi.mocked(accessTrip).mockResolvedValueOnce("forbidden");
    expect(await send(method, "/trips/5", asUserSeven, body, db)).toMatchObject({ status: 403, body: { code: "forbidden" } });
  }
  expect(query.mock.calls.map(([sql]) => sql).filter((sql) => sql.includes("trips"))).toEqual([]);
});

test("the stays of a trip go through the trip access: what it forbids is not done, whatever the body", async () => {
  const { db, query } = tripDatabase("7");
  const stay = JSON.stringify({ type: "hotel", place: { name: "Hotel", lat: 52.36, lon: 4.8852 }, arrivalDate: "2026-07-05", departureDate: "2026-07-06" });
  for (const [method, path, body] of [
    ["GET", "/trips/5/stays", undefined],
    ["POST", "/trips/5/stays", stay],
    ["POST", "/trips/5/stays", "{"],
    ["PUT", "/trips/5/stays/1", stay],
    ["DELETE", "/trips/5/stays/1", "{}"],
  ] as const) {
    vi.mocked(accessTrip).mockResolvedValueOnce("forbidden");
    expect(await send(method, path, asUserSeven, body, db)).toMatchObject({ status: 403, body: { code: "forbidden" } });
  }
  expect(vi.mocked(accessTrip).mock.calls.map(([, , , action]) => action)).toEqual(["view", "edit", "edit", "edit", "edit"]);
  expect(query.mock.calls.map(([sql]) => sql).filter((sql) => /stays|trips/.test(sql))).toEqual([]);
});

test("the POIs of a trip go through the trip access: what it forbids is not done, whatever the body", async () => {
  const { db, query } = tripDatabase("7");
  const poi = JSON.stringify({ place: { name: "Museum", lat: 52.36, lon: 4.8852 }, category: "museum", source: "search" });
  for (const [method, path, body] of [
    ["GET", "/trips/5/pois", undefined],
    ["POST", "/trips/5/pois", poi],
    ["POST", "/trips/5/pois", "{"],
    ["PUT", "/trips/5/pois/1", poi],
    ["DELETE", "/trips/5/pois/1", "{}"],
    ["PUT", "/trips/5/pois/stay", JSON.stringify({ poiIds: ["1"], stayId: null })],
    ["PUT", "/trips/5/pois/stay", "{"],
  ] as const) {
    vi.mocked(accessTrip).mockResolvedValueOnce("forbidden");
    expect(await send(method, path, asUserSeven, body, db)).toMatchObject({ status: 403, body: { code: "forbidden" } });
  }
  expect(vi.mocked(accessTrip).mock.calls.map(([, , , action]) => action)).toEqual(["view", "edit", "edit", "edit", "edit", "edit", "edit"]);
  expect(query.mock.calls.map(([sql]) => sql).filter((sql) => /pois|trips/.test(sql))).toEqual([]);
});

test("under a trip only the trip itself and what is in it answer", async () => {
  const { db } = tripDatabase("7");
  const notFound = { status: 404, body: { code: "not_found" } };
  expect(await send("GET", "/trips/5/stays", asUserSeven, undefined, db)).toMatchObject({ status: 200, body: [] });
  expect(await send("GET", "/trips/5/pois", asUserSeven, undefined, db)).toMatchObject({ status: 200, body: [] });
  expect(await send("GET", "/trips/5/photos", asUserSeven, undefined, db)).toMatchObject(notFound);
  expect(await send("GET", "/trips/5/poisx", asUserSeven, undefined, db)).toMatchObject(notFound);
  expect(await send("GET", "/trips/5/staysx", asUserSeven, undefined, db)).toMatchObject(notFound);
  expect(await send("POST", "/trips/5", asUserSeven, summer, db)).toMatchObject(notFound);
  expect(await send("DELETE", "/trips", asUserSeven, "{}", db)).toMatchObject(notFound);
  expect(await send("GET", "/trips/5/", asUserSeven, undefined, db)).toMatchObject(notFound);
});

test("a query string does not change which route an address matches", async () => {
  const { db } = tripDatabase("7");
  expect(await send("GET", "/trips/5?x=1", asUserSeven, undefined, db)).toMatchObject({ status: 200, body: { id: "5" } });
  expect(await send("GET", "/trips/5/stays?x=1", asUserSeven, undefined, db)).toMatchObject({ status: 200, body: [] });
  expect(await send("GET", "/trips/5/pois?x=1", asUserSeven, undefined, db)).toMatchObject({ status: 200, body: [] });
  expect(await send("GET", "/trips/5/legs?x=1", asUserSeven, undefined, db)).toMatchObject({ status: 200 });
  expect(await send("GET", "/trips/5/members?x=1", asUserSeven, undefined, db)).toMatchObject({ status: 200 });
  // A trip with stay 1 and no POIs: its travel times are an empty list, not "not found".
  const stay = { id: "1", chosen: true, type: "camping", name: "De Berk", lat: 52.37, lon: 4.53, arrival_date: "2026-07-04", departure_date: "2026-07-10" };
  const withStay = { ...db, query: async (sql: string, values?: unknown[]) => (/from stays join .* where trip_id/.test(sql) ? { rows: [stay] } : db.query(sql, values)) } as Db;
  expect(await send("GET", "/trips/5/stays/1/travel-times?x=1", asUserSeven, undefined, withStay)).toMatchObject({ status: 200, body: [] });
  // A query that looks like a path changes nothing either.
  expect(await send("GET", "/trips/5?/stays", asUserSeven, undefined, db)).toMatchObject({ status: 200, body: { id: "5" } });
  expect(await send("GET", "/health?x=1", {}, undefined, db)).toMatchObject({ status: 200, body: "ok" });
  expect(await send("GET", "/auth/me?x=1")).toMatchObject({ status: 401, body: { code: "not_authenticated" } });
  expect(await send("GET", "/users?x=1")).toMatchObject({ status: 401, body: { code: "not_authenticated" } });
  expect(await send("PUT", "/users/7?x=1", json, "{}")).toMatchObject({ status: 401, body: { code: "not_authenticated" } });
  expect(await send("POST", "/auth/login?x=1", json, "{}")).toMatchObject({ status: 400, body: { code: "validation_failed" } });
  expect(await send("GET", "/invites/some-token?x=1")).toMatchObject({ status: 404, body: { code: "invite_invalid" } });
  expect(await send("POST", "/invites/some-token/accept?x=1", json, "{}")).toMatchObject({ status: 404, body: { code: "invite_invalid" } });
});

// Geocoding: the app on top of a gateway that answers what the test tells it to.
const museumstraat = { name: "Museumstraat", description: "1071 XX Amsterdam, Nederland", lat: 52.36, lon: 4.8852, osm: { type: "W" as const, id: 219327099 }, address: "Museumstraat, 1071 XX Amsterdam, Nederland", mapsQuery: "Museumstraat, 1071 XX Amsterdam, Nederland" };
const nearMuseumstraat = { name: "Museumstraat, Amsterdam", address: "Museumstraat, 1071 XX Amsterdam, Nederland" };
function geocoding(found: FoundPlace[] | "unavailable" = [museumstraat], suggested: typeof nearMuseumstraat | null = nearMuseumstraat) {
  const geocoder = { search: vi.fn(async () => found), reverse: vi.fn(async () => suggested), town: vi.fn(async () => null) } satisfies Geocoder;
  const ask = async (path: string, headers: Record<string, string> = { cookie: "session=a-session-token" }, method = "GET") => {
    server?.close();
    server = createServer(createApp(sessionOf(false), { geocoder })).listen(0);
    const { port } = server.address() as AddressInfo;
    const response = await fetch(`http://localhost:${port}${path}`, { method, headers });
    return { status: response.status, body: await response.json() };
  };
  return { geocoder, ask };
}

test("search and reverse lookup need a session: without one the gateway is not asked", async () => {
  const { geocoder, ask } = geocoding();
  const refused = { status: 401, body: { code: "not_authenticated" } };
  expect(await ask("/geocode/search?q=museum", {})).toEqual(refused);
  expect(await ask("/geocode/reverse?lat=52.36&lon=4.8852", {})).toEqual(refused);
  expect(await ask("/geocode/search?q=museum", json, "POST")).toEqual(refused);
  expect(geocoder.search).not.toHaveBeenCalled();
  expect(geocoder.reverse).not.toHaveBeenCalled();
});

test("search answers the places the gateway finds for the trimmed query, in the language asked for", async () => {
  const { geocoder, ask } = geocoding();
  expect(await ask("/geocode/search?q=%20museum%20str%26%C3%A9+&lang=en")).toEqual({ status: 200, body: [museumstraat] });
  expect(geocoder.search).toHaveBeenCalledExactlyOnceWith("museum str&é", "en");
  expect(await ask("/geocode/search?q=museum")).toEqual({ status: 200, body: [museumstraat] });
  expect(geocoder.search).toHaveBeenLastCalledWith("museum", undefined);
});

test("a search without matches answers an empty list", async () => {
  expect(await geocoding([]).ask("/geocode/search?q=zzzz")).toEqual({ status: 200, body: [] });
});

test("search answers geocoding_unavailable when the gateway is unavailable", async () => {
  expect(await geocoding("unavailable").ask("/geocode/search?q=museum")).toEqual({
    status: 503,
    body: { code: "geocoding_unavailable" },
  });
});

test("a search without a query, or with one longer than 200 characters, is refused before the gateway is asked", async () => {
  const { geocoder, ask } = geocoding();
  const refused = (reason: string) => ({ status: 400, body: { code: "validation_failed", field: "q", reason } });
  expect(await ask("/geocode/search")).toEqual(refused("required"));
  expect(await ask("/geocode/search?q=%20%20")).toEqual(refused("required"));
  expect(await ask(`/geocode/search?q=${"a".repeat(201)}`)).toEqual(refused("too_long"));
  expect(geocoder.search).not.toHaveBeenCalled();
  expect((await ask(`/geocode/search?q=${"a".repeat(200)}`)).status).toBe(200);
});

test("a reverse lookup answers the suggested name and the address for the spot, or null when there is none", async () => {
  const { geocoder, ask } = geocoding();
  expect(await ask("/geocode/reverse?lat=52.36&lon=-4.8852&lang=en")).toEqual({
    status: 200,
    body: nearMuseumstraat,
  });
  expect(geocoder.reverse).toHaveBeenCalledExactlyOnceWith({ lat: 52.36, lon: -4.8852 }, "en");
  expect(await geocoding([], null).ask("/geocode/reverse?lat=0&lon=0")).toEqual({ status: 200, body: { name: null, address: null } });
});

test.each([
  "",
  "?lat=52.36",
  "?lon=4.8852",
  "?lat=91&lon=4.8852",
  "?lat=52.36&lon=180.1",
  "?lat=north&lon=4.8852",
  "?lat=&lon=",
  "?lat=52,36&lon=4,8852",
  "?lat=52.36%2C4.8852&lon=",
  "?lat=1e1&lon=4",
])("a reverse lookup with coordinates that cannot be read (%s) answers invalid_coordinates", async (query) => {
  const { geocoder, ask } = geocoding();
  expect(await ask(`/geocode/reverse${query}`)).toEqual({ status: 400, body: { code: "invalid_coordinates" } });
  expect(geocoder.reverse).not.toHaveBeenCalled();
});

test("geocoding answers only to GET on its two addresses, and never reaches Photon without a gateway", async () => {
  const { geocoder, ask } = geocoding();
  const notFound = { status: 404, body: { code: "not_found" } };
  expect(await ask("/geocode/search?q=museum", withSession, "POST")).toEqual(notFound);
  expect(await ask("/geocode/other?q=museum")).toEqual(notFound);
  expect(await ask("/geocode/search/x?q=museum")).toEqual(notFound);
  // Only the literal path: fetch would tidy this into /geocode/search, so it goes out raw.
  expect(await sendRaw("GET", "/geocode/./search?q=x", { cookie: "session=a-session-token" }, sessionOf(false))).toEqual(notFound);
  expect(geocoder.search).not.toHaveBeenCalled();
  // An app that was given no gateway has no search, and suggests nothing.
  const cookie = { cookie: "session=a-session-token" };
  expect(await send("GET", "/geocode/search?q=museum", cookie, undefined, sessionOf(false))).toMatchObject({
    status: 503,
    body: { code: "geocoding_unavailable" },
  });
  expect(await send("GET", "/geocode/reverse?lat=1&lon=2", cookie, undefined, sessionOf(false))).toMatchObject({
    status: 200,
    body: { name: null },
  });
});

test("there is no matrix endpoint: the matrix is used inside the API only", async () => {
  const matrix = vi.fn(async () => []);
  server = createServer(createApp(tripDatabase("7").db, { router: { route: async () => "unavailable", matrix, isochrone: async () => "unavailable" } })).listen(0);
  const { port } = server.address() as AddressInfo;
  const body = JSON.stringify({ locations: [[4.8852, 52.36], [5.691, 50.8514]], sources: [0], destinations: [1] });
  for (const path of ["/matrix", "/routes/matrix", "/routes/matrix/driving-car", "/trips/5/matrix", "/trips/5/stays/matrix", "/trips/5/stays/1/matrix"]) {
    for (const method of ["GET", "POST"]) {
      const response = await fetch(`http://localhost:${port}${path}`, { method, headers: asUserSeven, body: method === "POST" ? body : undefined });
      expect([path, method, response.status, await response.json()]).toEqual([path, method, 404, { code: "not_found" }]);
    }
  }
  expect(matrix).not.toHaveBeenCalled();
});

// Directions: the app on top of a gateway that answers what the test tells it to.
const parking = { lat: 52.3584, lon: 4.8811 };
const museum = { lat: 52.36, lon: 4.8852 };
const walk = { distanceMeters: 440, durationSeconds: 352, geometry: [parking, { lat: 52.3592, lon: 4.88315 }, museum] };
function directions(routed: Awaited<ReturnType<Router["route"]>> = walk) {
  const router = { route: vi.fn(async () => routed), matrix: vi.fn(async () => []), isochrone: vi.fn(async () => "unavailable" as const) } satisfies Router;
  const ask = async (body: unknown, headers: Record<string, string> = withSession, method = "POST", path = "/routes/directions") => {
    server?.close();
    server = createServer(createApp(sessionOf(false), { router })).listen(0);
    const { port } = server.address() as AddressInfo;
    const response = await fetch(`http://localhost:${port}${path}`, { method, headers, body: method === "POST" ? JSON.stringify(body) : undefined });
    return { status: response.status, body: await response.json() };
  };
  return { router, ask };
}

test("directions need a session: without one the gateway is not asked", async () => {
  const { router, ask } = directions();
  const refused = { status: 401, body: { code: "not_authenticated" } };
  expect(await ask({ from: parking, to: museum, profile: "foot-walking" }, json)).toEqual(refused);
  expect(await ask(undefined, {}, "GET")).toEqual(refused);
  expect(router.route).not.toHaveBeenCalled();
});

test.each(["driving-car", "cycling-regular", "foot-walking"])("directions answer the gateway's route between the two points for %s: distance, duration and line", async (profile) => {
  const { router, ask } = directions();
  // Only the coordinates reach the gateway, whatever else a point has.
  expect(await ask({ from: { name: "Parking", ...parking }, to: museum, profile })).toEqual({ status: 200, body: walk });
  expect(router.route).toHaveBeenCalledExactlyOnceWith(parking, museum, profile, false, "7");
});

test("directions and areas answer with a query string as without one", async () => {
  const request = { from: parking, to: museum, profile: "foot-walking" };
  expect(await directions().ask(request, withSession, "POST", "/routes/directions?x=1")).toEqual({ status: 200, body: walk });
  expect(await isochrone().ask({ location: museum, profile: "foot-walking", minutes: 15 }, withSession, "POST", "/routes/isochrone?x=1")).toEqual({
    status: 200,
    body: { area },
  });
});

test("directions answer routing_unavailable with HTTP 503 when the gateway has no route right now, and no_route with HTTP 422 when none exists", async () => {
  const request = { from: parking, to: museum, profile: "driving-car" };
  expect(await directions("unavailable").ask(request)).toEqual({ status: 503, body: { code: "routing_unavailable" } });
  expect(await directions("no_route").ask(request)).toEqual({ status: 422, body: { code: "no_route" } });
});

test.each([
  [{ to: museum, profile: "foot-walking" }],
  [{ from: parking, profile: "foot-walking" }],
  [{ from: null, to: museum, profile: "foot-walking" }],
  [{ from: [52.3584, 4.8811], to: museum, profile: "foot-walking" }],
  [{ from: { lat: 91, lon: 4.8811 }, to: museum, profile: "foot-walking" }],
  [{ from: parking, to: { lat: 52.36, lon: 180.1 }, profile: "foot-walking" }],
  [{ from: parking, to: { lat: "52.36", lon: 4.8852 }, profile: "foot-walking" }],
  [{ from: parking, to: { lat: 52.36 }, profile: "foot-walking" }],
])("directions with a point that is no location on earth (%j) answer invalid_coordinates", async (body) => {
  const { router, ask } = directions();
  expect(await ask(body)).toEqual({ status: 400, body: { code: "invalid_coordinates" } });
  expect(router.route).not.toHaveBeenCalled();
});

test.each([undefined, "", "driving-hgv", "car", "caravan", 7, null])("directions for a profile that is none of the three (%j) are refused at the profile", async (profile) => {
  const { router, ask } = directions();
  expect(await ask({ from: parking, to: museum, profile })).toEqual({ status: 400, body: { code: "validation_failed", field: "profile", reason: "invalid" } });
  expect(router.route).not.toHaveBeenCalled();
});

test("directions answer only to POST with a JSON object, on their one address, and never reach OpenRouteService without a gateway", async () => {
  const { router, ask } = directions();
  const notFound = { status: 404, body: { code: "not_found" } };
  const request = { from: parking, to: museum, profile: "foot-walking" };
  expect(await ask(undefined, { cookie: "session=a-session-token" }, "GET")).toEqual(notFound);
  expect(await ask(request, withSession, "POST", "/routes/directions/foot-walking")).toEqual(notFound);
  expect(await ask(request, withSession, "POST", "/routes/other")).toEqual(notFound);
  expect(await ask(null)).toEqual({ status: 400, body: { code: "invalid_request" } });
  expect(await ask(request, { cookie: "session=a-session-token" })).toEqual({ status: 415, body: { code: "unsupported_media_type" } });
  expect(router.route).not.toHaveBeenCalled();
  // An app that was given no gateway has no routes.
  expect(await send("POST", "/routes/directions", withSession, JSON.stringify(request), sessionOf(false))).toMatchObject({
    status: 503,
    body: { code: "routing_unavailable" },
  });
});

// Reachability areas: the app on top of a gateway that answers what the test tells it to.
const area = [[museum, parking, { lat: 52.37, lon: 4.89 }, museum]];
const maxima = { "driving-car": 60, "cycling-regular": 30, "foot-walking": 15 };
function isochrone(answered: Awaited<ReturnType<Router["isochrone"]>> = area) {
  const router = { route: vi.fn(async () => "unavailable" as const), matrix: vi.fn(async () => []), isochrone: vi.fn(async () => answered) } satisfies Router;
  const ask = async (body: unknown, headers: Record<string, string> = withSession, method = "POST", path = "/routes/isochrone") => {
    server?.close();
    server = createServer(createApp(sessionOf(false), { router, isochroneMaxMinutes: maxima })).listen(0);
    const { port } = server.address() as AddressInfo;
    const response = await fetch(`http://localhost:${port}${path}`, { method, headers, body: method === "POST" ? JSON.stringify(body) : undefined });
    return { status: response.status, body: await response.json() };
  };
  return { router, ask };
}

test("an area needs a session: without one the gateway is not asked", async () => {
  const { router, ask } = isochrone();
  expect(await ask({ location: museum, profile: "foot-walking", minutes: 15 }, json)).toEqual({ status: 401, body: { code: "not_authenticated" } });
  expect(router.isochrone).not.toHaveBeenCalled();
});

test.each([
  ["driving-car", 60],
  ["cycling-regular", 5],
  ["foot-walking", 15],
])("an area for %s within %i minutes is the gateway's area for the location", async (profile, minutes) => {
  const { router, ask } = isochrone();
  // Only the coordinates reach the gateway, whatever else the location has.
  expect(await ask({ location: { name: "Museum", ...museum }, profile, minutes })).toEqual({ status: 200, body: { area } });
  expect(router.isochrone).toHaveBeenCalledExactlyOnceWith(museum, profile, minutes, "7");
});

test("an area answers routing_unavailable with HTTP 503 when the gateway has none right now, and no_route with HTTP 422 when none exists", async () => {
  const request = { location: museum, profile: "driving-car", minutes: 30 };
  expect(await isochrone("unavailable").ask(request)).toEqual({ status: 503, body: { code: "routing_unavailable" } });
  expect(await isochrone("no_route").ask(request)).toEqual({ status: 422, body: { code: "no_route" } });
});

test.each([
  ["driving-car", 65],
  ["cycling-regular", 35],
  ["foot-walking", 20],
  ["foot-walking", 0],
  ["foot-walking", -5],
  ["foot-walking", 7],
  ["foot-walking", 12.5],
  ["foot-walking", "10"],
  ["foot-walking", null],
  ["foot-walking", undefined],
])("an area for %s within %j minutes is refused at the minutes: 5 up to the profile's most, in steps of 5", async (profile, minutes) => {
  const { router, ask } = isochrone();
  expect(await ask({ location: museum, profile, minutes })).toEqual({ status: 400, body: { code: "validation_failed", field: "minutes", reason: "invalid" } });
  expect(router.isochrone).not.toHaveBeenCalled();
});

test.each([undefined, "car", "driving-hgv", 7])("an area for a profile that is none of the three (%j) is refused at the profile", async (profile) => {
  const { router, ask } = isochrone();
  expect(await ask({ location: museum, profile, minutes: 15 })).toEqual({ status: 400, body: { code: "validation_failed", field: "profile", reason: "invalid" } });
  expect(router.isochrone).not.toHaveBeenCalled();
});

test.each([undefined, null, [52.36, 4.8852], { lat: 91, lon: 4 }, { lat: "52.36", lon: 4.8852 }])("an area for a location that is not on earth (%j) answers invalid_coordinates", async (location) => {
  const { router, ask } = isochrone();
  expect(await ask({ location, profile: "foot-walking", minutes: 15 })).toEqual({ status: 400, body: { code: "invalid_coordinates" } });
  expect(router.isochrone).not.toHaveBeenCalled();
});

test("an area answers only to POST with a JSON object, on its one address", async () => {
  const { router, ask } = isochrone();
  const request = { location: museum, profile: "foot-walking", minutes: 15 };
  expect(await ask(undefined, withSession, "GET")).toEqual({ status: 404, body: { code: "not_found" } });
  expect(await ask(request, withSession, "POST", "/routes/isochrone/foot-walking")).toEqual({ status: 404, body: { code: "not_found" } });
  expect(await ask(null)).toEqual({ status: 400, body: { code: "invalid_request" } });
  expect(router.isochrone).not.toHaveBeenCalled();
});

test("a profile change to a theme that does not exist is refused before anything is stored", async () => {
  let stored = false;
  const db = { query: async (sql: string) => {
    if (/update users/.test(sql)) stored = true;
    return { rows: [{ id: "7", name: "Someone", is_admin: false, language: null, color_mode: null, theme: "default" }] };
  } } as unknown as Db;
  for (const theme of ["pink", "", "Beach", null, 1]) {
    expect(await send("PUT", "/auth/me", withSession, JSON.stringify({ theme }), db), String(theme)).toMatchObject({
      status: 400,
      body: { code: "validation_failed", field: "theme", reason: "invalid" },
    });
  }
  expect(stored).toBe(false);
});

test("the current user comes with the most minutes of an area per profile: 60 each unless told otherwise", async () => {
  const user = { name: "Someone", isAdmin: false, language: null, colorMode: null, theme: "default" };
  expect(await send("GET", "/auth/me", withSession, undefined, sessionOf(false))).toMatchObject({
    status: 200,
    body: { ...user, isochroneMaxMinutes: { "driving-car": 60, "cycling-regular": 60, "foot-walking": 60 } },
  });
  expect(await isochrone().ask(undefined, withSession, "GET", "/auth/me")).toEqual({ status: 200, body: { ...user, isochroneMaxMinutes: maxima } });
});

// Example photos: the app on top of a trip of user seven's with POI 1, named for the default words.
function photoTrip() {
  const trip = tripDatabase("7");
  // The Rijksmuseum as POI 1 and a pitch at a campsite as stay 1: their names are never search words.
  const query = async (sql: string) => {
    if (sql.includes("as words, lat, lon from pois")) return { rows: [{ name: "Rijksmuseum", words: "museum", lat: 52.36, lon: 4.8852 }] };
    if (sql.includes("type, lat, lon from stays")) return { rows: [{ option_id: "1", name: "Camping De Berk, plek 12", type: "camping", lat: 52.37, lon: 4.53 }] };
    return trip.query(sql);
  };
  return { db: { query, connect: async () => ({ query, release: () => {} }) } as unknown as Db };
}
async function sendTo(app: ReturnType<typeof createApp>, method: string, path: string, body?: unknown) {
  server?.close();
  server = createServer(app).listen(0);
  const { port } = server.address() as AddressInfo;
  const response = await fetch(`http://localhost:${port}${path}`, { method, headers: asUserSeven, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: response.status, body: await response.json() };
}

test("without a Pixabay key example photos are off: the page is told so, and a search or a choice is refused as not available", async () => {
  const { db } = photoTrip();
  // Nothing is asked of the geocoder either.
  const town = vi.fn(async () => "Amsterdam");
  const app = createApp(db, { geocoder: { search: async () => "unavailable", reverse: async () => null, town } });
  expect(await sendTo(app, "GET", "/trips/5/pois/1/example-photo")).toEqual({ status: 200, body: { available: false, photo: null } });
  expect(await sendTo(app, "POST", "/trips/5/pois/1/example-photo/search", {})).toEqual({ status: 503, body: { code: "example_photos_off" } });
  expect(await sendTo(app, "PUT", "/trips/5/pois/1/example-photo", { id: 1 })).toEqual({ status: 503, body: { code: "example_photos_off" } });
  expect(town).not.toHaveBeenCalled();
});

test("a photo search gets the default words in English, or the words typed in the UI language; a choice is a Pixabay id in this trip", async () => {
  const { db } = photoTrip();
  const search = vi.fn(async () => [{ id: 3, photographer: "Anna", preview: "data:image/jpeg;base64,AA==" }]);
  const download = vi.fn(async () => "unknown" as const);
  // The town at the museum is Amsterdam; at the campsite there is none.
  const town = vi.fn(async ({ lat }: { lat: number }) => (lat < 52.365 ? "Amsterdam" : null));
  const geocoder = { search: async () => "unavailable" as const, reverse: async () => null, town };
  const app = createApp(db, { photoSearch: { available: true, search, download }, geocoder });
  expect(await sendTo(app, "POST", "/trips/5/pois/1/example-photo/search", {})).toEqual({
    status: 200,
    body: { words: "museum Amsterdam", photos: [{ id: 3, photographer: "Anna", preview: "data:image/jpeg;base64,AA==" }] },
  });
  await sendTo(app, "POST", "/trips/5/pois/1/example-photo/search", { words: "  molen ", language: "nl" });
  await sendTo(app, "POST", "/trips/5/pois/1/example-photo/search", { words: "mill", language: "fr" });
  // No town at the campsite: the stay type alone, never "plek 12" from its name.
  expect(await sendTo(app, "POST", "/trips/5/stays/1/example-photo/search", {})).toMatchObject({ status: 200, body: { words: "campsite" } });
  // Each search is the user's: user seven's.
  expect(search.mock.calls).toEqual([
    ["5", "museum Amsterdam", "en", "7"],
    ["5", "molen", "nl", "7"],
    ["5", "mill", "en", "7"],
    ["5", "campsite", "en", "7"],
  ]);
  // The town was asked once per default search, not for own words.
  expect(town).toHaveBeenCalledTimes(2);
  expect(await sendTo(app, "PUT", "/trips/5/pois/1/example-photo", { id: 3 })).toEqual({ status: 409, body: { code: "example_photo_unknown" } });
  expect(download.mock.calls).toEqual([["5", 3, "web"]]);
});

test("a trip's header photo is searched by the trip's name by default, and is off without a key like an example photo", async () => {
  const { db } = tripDatabase("7");
  const search = vi.fn(async () => []);
  const download = vi.fn(async () => "unknown" as const);
  const app = createApp(db, { photoSearch: { available: true, search, download } });
  expect(await sendTo(app, "POST", "/trips/5/header-photo/search", {})).toEqual({ status: 200, body: { words: "Zomer", photos: [] } });
  await sendTo(app, "POST", "/trips/5/header-photo/search", { words: "zee", language: "nl" });
  expect(search.mock.calls).toEqual([
    ["5", "Zomer", "en", "7"],
    ["5", "zee", "nl", "7"],
  ]);
  expect(await sendTo(app, "GET", "/trips/5/header-photo/nothing")).toEqual({ status: 404, body: { code: "not_found" } });
  // In Pixabay's 1280 pixel size: a header is wider than a place's photo.
  expect(await sendTo(app, "PUT", "/trips/5/header-photo", { id: 3 })).toEqual({ status: 409, body: { code: "example_photo_unknown" } });
  expect(download.mock.calls).toEqual([["5", 3, "large"]]);
  const off = createApp(db);
  expect(await sendTo(off, "GET", "/trips/5/header-photo")).toEqual({ status: 200, body: { available: false, photo: null } });
  expect(await sendTo(off, "POST", "/trips/5/header-photo/search", {})).toEqual({ status: 503, body: { code: "example_photos_off" } });
  expect(await sendTo(off, "PUT", "/trips/5/header-photo", { id: 1 })).toEqual({ status: 503, body: { code: "example_photos_off" } });
});

test("search words and a choice are checked before Pixabay is asked", async () => {
  const { db } = photoTrip();
  const search = vi.fn();
  const download = vi.fn();
  const app = createApp(db, { photoSearch: { available: true, search, download } });
  const refused = (field: string, reason: string) => ({ status: 400, body: { code: "validation_failed", field, reason } });
  const searchFor = (body: unknown) => sendTo(app, "POST", "/trips/5/pois/1/example-photo/search", body);
  expect(await searchFor({ words: " " })).toEqual(refused("words", "required"));
  expect(await searchFor({ words: "x".repeat(101) })).toEqual(refused("words", "too_long"));
  expect(await searchFor({ words: "a\u0000b" })).toEqual(refused("words", "invalid"));
  expect(await searchFor({ words: 7 })).toEqual(refused("words", "invalid"));
  const choose = (body: unknown) => sendTo(app, "PUT", "/trips/5/pois/1/example-photo", body);
  expect(await choose({})).toEqual(refused("id", "required"));
  // Never an address: only a whole number.
  expect(await choose({ id: "https://evil.example/x.jpg" })).toEqual(refused("id", "invalid"));
  expect(await choose({ id: 1.5 })).toEqual(refused("id", "invalid"));
  expect(await choose({ id: -1 })).toEqual(refused("id", "invalid"));
  expect(search).not.toHaveBeenCalled();
  expect(download).not.toHaveBeenCalled();
});

test("each failure of Pixabay has its own answer", async () => {
  const { db } = photoTrip();
  for (const [failure, status, code] of [
    ["busy", 429, "example_photos_busy"],
    ["timeout", 504, "example_photos_timeout"],
    ["failed", 502, "example_photos_failed"],
  ] as const) {
    const app = createApp(db, { photoSearch: { available: true, search: async () => failure, download: async () => failure } });
    expect(await sendTo(app, "POST", "/trips/5/pois/1/example-photo/search", {})).toEqual({ status, body: { code } });
    expect(await sendTo(app, "PUT", "/trips/5/pois/1/example-photo", { id: 1 })).toEqual({ status, body: { code } });
  }
});

test("a place the trip does not have has no example photo, and other methods are not found", async () => {
  const { db } = tripDatabase("7");
  const app = createApp(db);
  const notFound = { status: 404, body: { code: "not_found" } };
  expect(await sendTo(app, "GET", "/trips/5/pois/1/example-photo")).toEqual(notFound);
  expect(await sendTo(app, "GET", "/trips/5/stays/1/example-photo/file")).toEqual(notFound);
  expect(await sendTo(app, "DELETE", "/trips/5/stays/1/example-photo", {})).toEqual(notFound);
  expect(await sendTo(createApp(photoTrip().db), "POST", "/trips/5/pois/1/example-photo", {})).toEqual(notFound);
  expect(await sendTo(app, "GET", "/trips/5/pois/1/example-photo/search")).toEqual(notFound);
});
