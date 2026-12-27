import { randomBytes } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { Pool } from "pg";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { createApp } from "./app.ts";
import { createClock } from "./clock.ts";
import { migrate } from "./migrate.ts";
import { listTrips } from "./trips.ts";
import { createUser } from "./users.ts";

// As in auth.dbtest.ts: every test gets its own empty database on the test stack's server.
const connection = { host: "127.0.0.1", port: Number(process.env.TEST_DB_PORT ?? 3723), user: "test", password: "test" };
const days = 24 * 60 * 60 * 1000;

let server: Pool;
let db: Pool;
let name: string;
let http: Server;
let url: string;
let clock: ReturnType<typeof createClock>;

beforeEach(async () => {
  vi.spyOn(console, "log").mockImplementation(() => {});
  name = `t_${randomBytes(8).toString("hex")}`;
  server = new Pool({ ...connection, database: "test" });
  await server.query(`create database ${name}`);
  db = new Pool({ ...connection, database: name });
  await migrate(db);
  clock = createClock();
  http = createServer(createApp(db, { clock })).listen(0);
  url = `http://localhost:${(http.address() as AddressInfo).port}`;
});

afterEach(async () => {
  http.close();
  await db.end();
  await server.query(`drop database ${name}`);
  await server.end();
  vi.restoreAllMocks();
});

/** A new user, logged in: sends requests with that user's session. */
async function userWithSession(username: string) {
  await createUser(db, username, `Name of ${username}`, "a-test-password");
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

const anonymous = async (path: string) => {
  const response = await fetch(url + path);
  return { status: response.status, body: await response.json() };
};

/** The owner with a trip and an invitation link to it. */
async function tripWithInvite(permission = "reader") {
  const owner = await userWithSession("owner");
  const trip = await owner("POST", "/trips", { name: "Zomer", startDate: "2026-07-04", endDate: "2026-07-18", travelMode: "car" });
  const invite = await owner("POST", `/trips/${trip.body.id}/invites`, { permission });
  expect(invite.status).toBe(201);
  return { owner, tripId: trip.body.id as string, token: invite.body.token as string };
}

const invalid = { status: 404, body: { code: "invite_invalid" } };
const memberCount = async () => Number((await db.query("select count(*) from trip_members")).rows[0].count);

test("the token is random, URL-safe and at least 128 bits, and only its hash is stored", async () => {
  const { owner, tripId, token } = await tripWithInvite();
  const second = (await owner("POST", `/trips/${tripId}/invites`, { permission: "reader" })).body.token;
  expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
  expect(second).not.toBe(token);
  const stored = (await db.query("select token_hash from invites")).rows.map((row) => row.token_hash);
  expect(stored).toHaveLength(2);
  expect(stored).not.toContain(token);
});

test("a link is valid for 7 days on the API's clock, for several people", async () => {
  const { tripId, token } = await tripWithInvite();
  const first = await userWithSession("first");
  const second = await userWithSession("second");
  clock.shift(7 * days - 60_000);
  expect(await first("POST", `/invites/${token}/accept`, {})).toEqual({ status: 200, body: { tripId } });
  expect(await second("POST", `/invites/${token}/accept`, {})).toEqual({ status: 200, body: { tripId } });
  clock.shift(60_000);
  const late = await userWithSession("late");
  expect(await anonymous(`/invites/${token}`)).toEqual(invalid);
  expect(await late("POST", `/invites/${token}/accept`, {})).toEqual(invalid);
  expect(await memberCount()).toBe(2);
});

test("accepting twice, or as the owner, changes nothing and still leads to the trip", async () => {
  const { owner, tripId, token } = await tripWithInvite();
  const reader = await userWithSession("reader");
  expect(await reader("POST", `/invites/${token}/accept`, {})).toEqual({ status: 200, body: { tripId } });
  expect(await reader("POST", `/invites/${token}/accept`, {})).toEqual({ status: 200, body: { tripId } });
  expect(await owner("POST", `/invites/${token}/accept`, {})).toEqual({ status: 200, body: { tripId } });
  const { rows } = await db.query("select permission from trip_members");
  expect(rows).toEqual([{ permission: "reader" }]);
  expect((await owner("GET", `/trips/${tripId}`)).body.role).toBe("owner");
});

test("accepts sent at the same moment add the user once", async () => {
  const { tripId, token } = await tripWithInvite();
  const reader = await userWithSession("reader");
  const answers = await Promise.all(Array.from({ length: 10 }, () => reader("POST", `/invites/${token}/accept`, {})));
  expect(answers.every((answer) => answer.status === 200 && answer.body.tripId === tripId)).toBe(true);
  expect(await memberCount()).toBe(1);
});

test("a reader sees the trip and its members in their list, and may change nothing", async () => {
  const { owner, tripId, token } = await tripWithInvite();
  const reader = await userWithSession("reader");
  await reader("POST", `/invites/${token}/accept`, {});
  expect((await reader("GET", "/trips")).body).toMatchObject([{ id: tripId, name: "Zomer", role: "reader" }]);
  expect((await owner("GET", "/trips")).body).toMatchObject([{ id: tripId, role: "owner" }]);
  expect((await reader("GET", `/trips/${tripId}`)).body).toMatchObject({ id: tripId, role: "reader" });
  expect((await reader("GET", `/trips/${tripId}/members`)).body).toEqual([
    { name: "Name of owner", permission: "owner" },
    { name: "Name of reader", permission: "reader" },
  ]);
  const forbidden = { status: 403, body: { code: "forbidden" } };
  expect(await reader("PUT", `/trips/${tripId}`, { name: "Mine", startDate: "2026-07-04", endDate: "2026-07-18", travelMode: "car" })).toEqual(forbidden);
  expect(await reader("DELETE", `/trips/${tripId}`)).toEqual(forbidden);
  expect(await reader("POST", `/trips/${tripId}/invites`, { permission: "reader" })).toEqual(forbidden);
  expect((await owner("GET", `/trips/${tripId}`)).body.name).toBe("Zomer");
});

test("someone else learns nothing about the trip but what a valid link tells", async () => {
  const { tripId, token } = await tripWithInvite();
  const other = await userWithSession("other");
  expect(await anonymous(`/invites/${token}`)).toEqual({
    status: 200,
    body: { tripName: "Zomer", permission: "reader", inviterName: "Name of owner" },
  });
  expect((await other("GET", "/trips")).body).toEqual([]);
  expect(await other("GET", `/trips/${tripId}/members`)).toEqual({ status: 404, body: { code: "not_found" } });
  expect(await other("POST", `/trips/${tripId}/invites`, { permission: "reader" })).toEqual({ status: 404, body: { code: "not_found" } });
});

test("deleting a trip removes its members and links, and its link then is invalid like an unknown one", async () => {
  const { owner, tripId, token } = await tripWithInvite();
  const reader = await userWithSession("reader");
  await reader("POST", `/invites/${token}/accept`, {});
  expect(await owner("DELETE", `/trips/${tripId}`)).toEqual({ status: 204, body: null });
  expect(await memberCount()).toBe(0);
  expect((await db.query("select 1 from invites")).rows).toHaveLength(0);
  expect(await anonymous(`/invites/${token}`)).toEqual(invalid);
  expect(await reader("POST", `/invites/${token}/accept`, {})).toEqual(invalid);
  const unknown = randomBytes(32).toString("base64url");
  expect(await anonymous(`/invites/${unknown}`)).toEqual(invalid);
  expect(await anonymous("/invites/not-a-token")).toEqual(invalid);
});

test("a revoked link is invalid like an unknown one", async () => {
  const { token } = await tripWithInvite();
  await db.query("update invites set revoked_at = $1", [clock.now()]);
  const reader = await userWithSession("reader");
  expect(await anonymous(`/invites/${token}`)).toEqual(invalid);
  expect(await reader("POST", `/invites/${token}/accept`, {})).toEqual(invalid);
  expect(await memberCount()).toBe(0);
});

test("a link whose trip is deleted while it is being accepted is invalid, not a failure", async () => {
  const { tripId, token } = await tripWithInvite();
  const reader = await userWithSession("reader");
  // The delete holds the trip until it commits: the accept reads the link, then waits to add the member.
  const deleting = await db.connect();
  try {
    await deleting.query("begin");
    await deleting.query("delete from trips where id = $1", [tripId]);
    const accepting = reader("POST", `/invites/${token}/accept`, {});
    await new Promise((resolve) => setTimeout(resolve, 300));
    await deleting.query("commit");
    expect(await accepting).toEqual(invalid);
  } finally {
    deleting.release();
  }
  expect(await memberCount()).toBe(0);
});

/** A new user with the admin flag, logged in. */
async function adminWithSession(username: string) {
  const admin = await userWithSession(username);
  await db.query("update users set is_admin = true where username = $1", [username]);
  return admin;
}

test("an admin who accepts a link is not added as a member and is taken to the trip", async () => {
  const { tripId, token } = await tripWithInvite();
  const admin = await adminWithSession("admin");
  expect(await admin("POST", `/invites/${token}/accept`, {})).toEqual({ status: 200, body: { tripId } });
  expect(await memberCount()).toBe(0);
  expect((await admin("GET", `/trips/${tripId}`)).body).toMatchObject({ id: tripId, role: "admin" });
});

test("an admin may do with someone else's trip what its owner may, until the admin flag is removed", async () => {
  const { owner, tripId } = await tripWithInvite();
  const admin = await adminWithSession("admin");
  const changed = { name: "Changed by the admin", startDate: "2026-07-04", endDate: "2026-07-18", travelMode: "car" };
  expect((await admin("PUT", `/trips/${tripId}`, changed)).status).toBe(200);
  expect((await admin("POST", `/trips/${tripId}/invites`, { permission: "reader" })).status).toBe(201);
  expect((await owner("GET", `/trips/${tripId}`)).body.name).toBe("Changed by the admin");
  // The session's user row decides, at every request.
  await db.query("update users set is_admin = false where username = 'admin'");
  expect(await admin("GET", `/trips/${tripId}`)).toEqual({ status: 404, body: { code: "not_found" } });
  await db.query("update users set is_admin = true where username = 'admin'");
  expect(await admin("DELETE", `/trips/${tripId}`)).toEqual({ status: 204, body: null });
  expect(await owner("GET", `/trips/${tripId}`)).toEqual({ status: 404, body: { code: "not_found" } });
});

test("an admin's list holds own and member trips; all trips, with the owner's name, only on asking", async () => {
  const { owner, tripId, token } = await tripWithInvite();
  // A member of the owner's trip, as reader, before becoming admin.
  const admin = await userWithSession("admin");
  await admin("POST", `/invites/${token}/accept`, {});
  await db.query("update users set is_admin = true where username = 'admin'");
  const own = (await admin("POST", "/trips", { name: "Eigen", startDate: "2026-08-01", endDate: "2026-08-02", travelMode: "car" })).body;
  const other = await userWithSession("other");
  const others = (await other("POST", "/trips", { name: "Ander", startDate: "2026-06-01", endDate: "2026-06-02", travelMode: "car" })).body;
  await other("POST", `/invites/${token}/accept`, {});
  const ownersTrip = (await owner("GET", `/trips/${tripId}`)).body;
  expect((await admin("GET", "/trips")).body).toEqual([
    { ...ownersTrip, role: "admin", headerPhoto: false, stays: [], crossings: [] },
    { ...own, role: "owner", headerPhoto: false, stays: [], crossings: [] },
  ]);
  expect(await admin("GET", "/trips?all=true")).toEqual({
    status: 200,
    body: [
      { ...others, role: "admin", headerPhoto: false, stays: [], crossings: [], ownerName: "Name of other" },
      { ...ownersTrip, role: "admin", headerPhoto: false, stays: [], crossings: [], ownerName: "Name of owner" },
      { ...own, role: "owner", headerPhoto: false, stays: [], crossings: [], ownerName: "Name of admin" },
    ],
  });
  // Asking for all trips counts for nothing for someone who is not an admin, also without the endpoint's check.
  const ownerId = (await db.query("select id from users where username = 'owner'")).rows[0].id as string;
  expect(await listTrips(db, { id: ownerId, isAdmin: false }, true)).toEqual((await owner("GET", "/trips")).body);
  const forbidden = { status: 403, body: { code: "forbidden" } };
  expect(await owner("GET", "/trips?all=true")).toEqual(forbidden);
  expect(await other("GET", "/trips?all=true")).toEqual(forbidden);
  expect(await anonymous("/trips?all=true")).toEqual({ status: 401, body: { code: "not_authenticated" } });
});

test("a link is made for readers or writers, and for nothing else", async () => {
  const { owner, tripId } = await tripWithInvite();
  expect(await owner("POST", `/trips/${tripId}/invites`, { permission: "writer" })).toMatchObject({ status: 201, body: { permission: "writer" } });
  for (const permission of ["owner", "admin", "Writer", "", null, 1]) {
    expect(await owner("POST", `/trips/${tripId}/invites`, { permission }), String(permission)).toEqual({
      status: 400,
      body: { code: "validation_failed", field: "permission", reason: "invalid" },
    });
  }
  expect(await anonymous(`/invites/${(await owner("POST", `/trips/${tripId}/invites`, { permission: "writer" })).body.token}`)).toMatchObject({
    body: { permission: "writer" },
  });
});

test("a writer edits the trip and what is in it, but does not delete it or share it", async () => {
  const { owner, tripId, token } = await tripWithInvite("writer");
  const writer = await userWithSession("writer");
  expect(await writer("POST", `/invites/${token}/accept`, {})).toEqual({ status: 200, body: { tripId } });
  expect((await writer("GET", `/trips/${tripId}`)).body).toMatchObject({ id: tripId, role: "writer" });
  expect((await writer("GET", `/trips/${tripId}/members`)).body).toEqual([
    { name: "Name of owner", permission: "owner" },
    { name: "Name of writer", permission: "writer" },
  ]);
  const changed = { name: "Renamed by the writer", startDate: "2026-07-04", endDate: "2026-07-18", travelMode: "car" };
  expect((await writer("PUT", `/trips/${tripId}`, changed)).status).toBe(200);
  expect((await writer("POST", `/trips/${tripId}/stays`, {
    type: "hotel", place: { name: "Hotel", lat: 52.36, lon: 4.8852 }, arrivalDate: "2026-07-05", departureDate: "2026-07-06",
  })).status).toBe(201);
  const forbidden = { status: 403, body: { code: "forbidden" } };
  expect(await writer("DELETE", `/trips/${tripId}`)).toEqual(forbidden);
  expect(await writer("POST", `/trips/${tripId}/invites`, { permission: "reader" })).toEqual(forbidden);
  expect((await owner("GET", `/trips/${tripId}`)).body.name).toBe("Renamed by the writer");
});

test("accepting a link never changes the permission of someone who already is a member", async () => {
  const { owner, tripId, token: readerLink } = await tripWithInvite("reader");
  const writerLink = (await owner("POST", `/trips/${tripId}/invites`, { permission: "writer" })).body.token as string;
  const reader = await userWithSession("reader");
  const writer = await userWithSession("writer");
  await reader("POST", `/invites/${readerLink}/accept`, {});
  await writer("POST", `/invites/${writerLink}/accept`, {});
  expect(await reader("POST", `/invites/${writerLink}/accept`, {})).toEqual({ status: 200, body: { tripId } });
  expect(await writer("POST", `/invites/${readerLink}/accept`, {})).toEqual({ status: 200, body: { tripId } });
  expect((await reader("GET", `/trips/${tripId}`)).body.role).toBe("reader");
  expect((await writer("GET", `/trips/${tripId}`)).body.role).toBe("writer");
});

/** Signs up through the link `token` without a session: the answer and the new session's cookie. */
async function signUp(token: string, body: unknown) {
  const response = await fetch(`${url}/invites/${token}/accept`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  return { status: response.status, body: await response.json(), cookie: response.headers.get("set-cookie") };
}
const newcomer = { username: "  NewComer ", name: " New Comer ", password: "long-enough-1" };
/** How many users, sessions and members the database holds. */
const counts = async () =>
  (await db.query("select (select count(*) from users) as users, (select count(*) from sessions) as sessions, (select count(*) from trip_members) as members")).rows[0];

test.each(["reader", "writer"])("someone without an account signs up through a %s link: logged in and a member with its permission", async (permission) => {
  const { tripId, token } = await tripWithInvite(permission);
  const joined = await signUp(token, { ...newcomer, isAdmin: true });
  expect(joined).toMatchObject({ status: 201, body: { tripId } });
  expect(joined.cookie).toMatch(/^session=[^;]+; Path=\/; HttpOnly; SameSite=Lax; Max-Age=34560000$/);
  const cookie = joined.cookie!.split(";")[0];
  const me = await fetch(`${url}/auth/me`, { headers: { cookie } });
  // A new user is never an admin, whatever the body says.
  expect(await me.json()).toMatchObject({ name: "New Comer", isAdmin: false });
  const trip = await fetch(`${url}/trips/${tripId}`, { headers: { cookie } });
  expect(await trip.json()).toMatchObject({ id: tripId, role: permission });
  // The username was trimmed and lowercased: the new account logs in with it.
  const login = await fetch(`${url}/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ username: "newcomer", password: "long-enough-1" }),
  });
  expect(login.status).toBe(200);
});

test("a taken username gives username_taken and creates nothing", async () => {
  const { token } = await tripWithInvite();
  await createUser(db, "newcomer", "Earlier", "a-test-password");
  const before = await counts();
  expect(await signUp(token, newcomer)).toEqual({ status: 409, body: { code: "username_taken" }, cookie: null });
  expect(await counts()).toEqual(before);
});

test("a sign-up the validation refuses creates nothing, with the same rules as an admin's new user", async () => {
  const { token } = await tripWithInvite();
  const before = await counts();
  expect(await signUp(token, { ...newcomer, username: "ab" })).toMatchObject({
    status: 400,
    body: { code: "validation_failed", field: "username", reason: "too_short" },
  });
  expect(await signUp(token, { ...newcomer, password: "too-short" })).toMatchObject({
    status: 400,
    body: { code: "validation_failed", field: "password", reason: "too_short" },
  });
  expect(await signUp(token, [1])).toMatchObject({ status: 400, body: { code: "validation_failed", field: "username" } });
  expect(await counts()).toEqual(before);
});

test("without a valid link nobody signs up, and the answer is invite_invalid whatever the body", async () => {
  const { token } = await tripWithInvite();
  const unknown = randomBytes(32).toString("base64url");
  const before = await counts();
  const refused = { status: 404, body: { code: "invite_invalid" }, cookie: null };
  for (const link of [unknown, "not-a-token"]) {
    expect(await signUp(link, newcomer)).toEqual(refused);
    // A body that would be refused, or a taken username, tells nothing more about a link that is not valid.
    expect(await signUp(link, { username: "x" })).toEqual(refused);
    expect(await signUp(link, { ...newcomer, username: "owner" })).toEqual(refused);
  }
  clock.shift(7 * days);
  expect(await signUp(token, newcomer)).toEqual(refused);
  expect(await signUp(token, {})).toEqual(refused);
  clock.reset();
  await db.query("update invites set revoked_at = $1", [clock.now()]);
  expect(await signUp(token, newcomer)).toEqual(refused);
  expect(await counts()).toEqual(before);
});

test("a sign-up whose trip is deleted on the way leaves no account, no session and no member", async () => {
  const { tripId, token } = await tripWithInvite();
  const before = await counts();
  const deleting = await db.connect();
  try {
    await deleting.query("begin");
    await deleting.query("delete from trips where id = $1", [tripId]);
    const joining = signUp(token, newcomer);
    await new Promise((resolve) => setTimeout(resolve, 300));
    await deleting.query("commit");
    expect(await joining).toEqual({ status: 404, body: { code: "invite_invalid" }, cookie: null });
  } finally {
    deleting.release();
  }
  expect(await counts()).toEqual({ ...before, members: "0" });
  expect((await db.query("select 1 from users where username = 'newcomer'")).rows).toHaveLength(0);
});

test("a sign-up whose link is revoked after the check leaves no account behind", async () => {
  const { token } = await tripWithInvite();
  const before = await counts();
  // Holds the username, so the sign-up checks the link, then waits to create the user; the link is revoked meanwhile.
  const holding = await db.connect();
  try {
    await holding.query("begin");
    await holding.query("insert into users (username, name, password_hash) values ('newcomer', 'Held', 'x')");
    const joining = signUp(token, newcomer);
    await new Promise((resolve) => setTimeout(resolve, 300));
    await db.query("update invites set revoked_at = $1", [clock.now()]);
    await holding.query("rollback");
    expect(await joining).toEqual({ status: 404, body: { code: "invite_invalid" }, cookie: null });
  } finally {
    holding.release();
  }
  expect(await counts()).toEqual(before);
});

test("sign-ups with the same username at the same moment make one account", async () => {
  const { token } = await tripWithInvite();
  const answers = await Promise.all(Array.from({ length: 5 }, () => signUp(token, newcomer)));
  expect(answers.map(({ status }) => status).sort()).toEqual([201, 409, 409, 409, 409]);
  expect((await db.query("select count(*) from users where username = 'newcomer'")).rows[0].count).toBe("1");
  expect(await memberCount()).toBe(1);
  expect((await db.query("select count(*) from sessions s join users u on u.id = s.user_id where u.username = 'newcomer'")).rows[0].count).toBe("1");
});

test("someone logged in who sends sign-up fields joins as themselves: no account is made", async () => {
  const { tripId, token } = await tripWithInvite("writer");
  const reader = await userWithSession("reader");
  const users = (await counts()).users;
  expect(await reader("POST", `/invites/${token}/accept`, newcomer)).toEqual({ status: 200, body: { tripId } });
  expect((await counts()).users).toBe(users);
  expect((await reader("GET", `/trips/${tripId}`)).body.role).toBe("writer");
});

// Managing a trip's links and members (#26).

/** The owner's trip with a member who joined through a link with `permission`, and that member's id. */
async function tripWithMember(permission = "reader") {
  const trip = await tripWithInvite(permission);
  const member = await userWithSession("member");
  expect(await member("POST", `/invites/${trip.token}/accept`, {})).toEqual({ status: 200, body: { tripId: trip.tripId } });
  const memberId = (await db.query("select id from users where username = 'member'")).rows[0].id as string;
  return { ...trip, member, memberId };
}

const notFound = { status: 404, body: { code: "not_found" } };
const noContent = { status: 204, body: null };
const linkStates = async () => (await db.query("select permission, revoked_at is not null as revoked from invites order by id")).rows;

test("the owner lists the trip's links newest first, with permission, expiry and state on the API's clock, never the token", async () => {
  const { owner, tripId } = await tripWithInvite("reader");
  expect(await owner("GET", `/trips/${tripId}/invites`)).toMatchObject({ status: 200, body: [{ permission: "reader", state: "active" }] });
  clock.shift(days);
  const writerLink = (await owner("POST", `/trips/${tripId}/invites`, { permission: "writer" })).body;
  const third = (await owner("POST", `/trips/${tripId}/invites`, { permission: "reader" })).body;
  const listed = (await owner("GET", `/trips/${tripId}/invites`)).body;
  expect(listed.map(({ permission }: { permission: string }) => permission)).toEqual(["reader", "writer", "reader"]);
  expect(listed[1]).toEqual({ id: expect.stringMatching(/^[1-9]\d*$/), permission: "writer", expiresAt: writerLink.expiresAt, state: "active" });
  // Nothing in the list leads to a link: not the token, not its hash.
  const hashes = (await db.query("select token_hash from invites")).rows.map((row) => row.token_hash as string);
  for (const secret of [writerLink.token, third.token, ...hashes]) expect(JSON.stringify(listed)).not.toContain(secret);
  expect(await owner("DELETE", `/trips/${tripId}/invites/${listed[0].id}`)).toEqual(noContent);
  clock.shift(6 * days);
  // The first link expires now, the second a day later; the revoked one stays revoked.
  expect((await owner("GET", `/trips/${tripId}/invites`)).body.map(({ state }: { state: string }) => state)).toEqual(["revoked", "active", "expired"]);
});

test("a revoked link is invalid for its information, accepting and signing up; revoking again changes nothing", async () => {
  const { owner, tripId, token } = await tripWithInvite();
  const [link] = (await owner("GET", `/trips/${tripId}/invites`)).body;
  expect(await owner("DELETE", `/trips/${tripId}/invites/${link.id}`)).toEqual(noContent);
  const revokedAt = (await db.query("select revoked_at from invites")).rows[0].revoked_at;
  clock.shift(60_000);
  expect(await owner("DELETE", `/trips/${tripId}/invites/${link.id}`)).toEqual(noContent);
  expect((await db.query("select revoked_at from invites")).rows[0].revoked_at).toEqual(revokedAt);
  const reader = await userWithSession("reader");
  const before = await counts();
  expect(await anonymous(`/invites/${token}`)).toEqual(invalid);
  expect(await reader("POST", `/invites/${token}/accept`, {})).toEqual(invalid);
  expect(await signUp(token, newcomer)).toEqual({ ...invalid, cookie: null });
  expect(await counts()).toEqual(before);
});

test("an expired link can be revoked; an unknown link, or one of another trip, is not found", async () => {
  const { owner, tripId } = await tripWithInvite();
  const [link] = (await owner("GET", `/trips/${tripId}/invites`)).body;
  const other = await userWithSession("other");
  const otherTrip = (await other("POST", "/trips", { name: "Ander", startDate: "2026-06-01", endDate: "2026-06-02", travelMode: "car" })).body.id;
  await other("POST", `/trips/${otherTrip}/invites`, { permission: "reader" });
  const [otherLink] = (await other("GET", `/trips/${otherTrip}/invites`)).body;
  expect(await owner("DELETE", `/trips/${tripId}/invites/${otherLink.id}`)).toEqual(notFound);
  expect(await owner("DELETE", `/trips/${tripId}/invites/999999`)).toEqual(notFound);
  expect(await owner("DELETE", `/trips/${tripId}/invites/0${link.id}`)).toEqual(notFound);
  expect((await other("GET", `/trips/${otherTrip}/invites`)).body[0].state).toBe("active");
  clock.shift(7 * days);
  expect(await owner("DELETE", `/trips/${tripId}/invites/${link.id}`)).toEqual(noContent);
  expect((await owner("GET", `/trips/${tripId}/invites`)).body[0].state).toBe("revoked");
});

test("the owner and an admin see the members' ids, to manage them; readers and writers see names and permissions only", async () => {
  const { owner, tripId, member, memberId } = await tripWithMember("writer");
  const admin = await adminWithSession("admin");
  const withIds = [
    { name: "Name of owner", permission: "owner" },
    { name: "Name of member", permission: "writer", userId: memberId },
  ];
  expect((await owner("GET", `/trips/${tripId}/members`)).body).toEqual(withIds);
  expect((await admin("GET", `/trips/${tripId}/members`)).body).toEqual(withIds);
  expect((await member("GET", `/trips/${tripId}/members`)).body).toEqual([
    { name: "Name of owner", permission: "owner" },
    { name: "Name of member", permission: "writer" },
  ]);
});

test("a changed permission counts from the member's next request, in the same session", async () => {
  const { owner, tripId, member, memberId } = await tripWithMember("reader");
  const changed = { name: "Renamed", startDate: "2026-07-04", endDate: "2026-07-18", travelMode: "car" };
  expect((await member("PUT", `/trips/${tripId}`, changed)).status).toBe(403);
  expect(await owner("PUT", `/trips/${tripId}/members/${memberId}`, { permission: "writer" })).toEqual(noContent);
  expect((await member("PUT", `/trips/${tripId}`, changed)).status).toBe(200);
  expect((await member("GET", `/trips/${tripId}`)).body.role).toBe("writer");
  expect(await owner("PUT", `/trips/${tripId}/members/${memberId}`, { permission: "reader" })).toEqual(noContent);
  expect((await member("PUT", `/trips/${tripId}`, changed)).status).toBe(403);
  expect((await owner("GET", `/trips/${tripId}/members`)).body[1]).toEqual({ name: "Name of member", permission: "reader", userId: memberId });
});

test("a member's permission is reader or writer; the owner and someone who is no member are not found", async () => {
  const { owner, tripId, memberId } = await tripWithMember();
  for (const permission of ["owner", "admin", "Writer", "", null, 1, undefined]) {
    expect(await owner("PUT", `/trips/${tripId}/members/${memberId}`, { permission }), String(permission)).toEqual({
      status: 400,
      body: { code: "validation_failed", field: "permission", reason: permission === undefined ? "required" : "invalid" },
    });
  }
  const ownerId = (await db.query("select id from users where username = 'owner'")).rows[0].id as string;
  const stranger = await userWithSession("stranger");
  const strangerId = (await db.query("select id from users where username = 'stranger'")).rows[0].id as string;
  for (const id of [ownerId, strangerId, "999999"]) {
    expect(await owner("PUT", `/trips/${tripId}/members/${id}`, { permission: "writer" })).toEqual(notFound);
    expect(await owner("DELETE", `/trips/${tripId}/members/${id}`)).toEqual(notFound);
  }
  expect((await owner("GET", `/trips/${tripId}`)).body.role).toBe("owner");
  expect((await stranger("GET", `/trips/${tripId}`)).status).toBe(404);
  // Nothing was revoked by a removal that did not happen.
  expect((await owner("GET", `/trips/${tripId}/invites`)).body[0].state).toBe("active");
  expect((await owner("GET", `/trips/${tripId}/members`)).body[1].permission).toBe("reader");
});

test("a removed member's session gets not_found for the trip everywhere, and their old link no longer works", async () => {
  const { owner, tripId, token, member, memberId } = await tripWithMember("writer");
  const stay = (await owner("POST", `/trips/${tripId}/stays`, {
    type: "hotel", place: { name: "Hotel", lat: 52.36, lon: 4.8852 }, arrivalDate: "2026-07-05", departureDate: "2026-07-06",
  })).body;
  const poi = (await owner("POST", `/trips/${tripId}/pois`, { place: { name: "Museum", lat: 52.36, lon: 4.88 }, category: "museum", source: "map-click" })).body;
  expect(await owner("DELETE", `/trips/${tripId}/members/${memberId}`)).toEqual(noContent);
  expect((await member("GET", "/trips")).body).toEqual([]);
  const changed = { name: "Mine", startDate: "2026-07-04", endDate: "2026-07-18", travelMode: "car" };
  for (const [method, path, body] of [
    ["GET", ""], ["PUT", "", changed], ["DELETE", ""], ["PUT", "/home", { name: "Home", lat: 52, lon: 5 }], ["DELETE", "/home"],
    ["GET", "/legs"], ["GET", "/stays"], ["GET", `/stays/${stay.id}/travel-times`], ["GET", "/pois"], ["DELETE", `/pois/${poi.id}`],
    ["GET", "/members"], ["PUT", `/members/${memberId}`, { permission: "writer" }], ["DELETE", `/members/${memberId}`],
    ["GET", "/invites"], ["POST", "/invites", { permission: "writer" }],
  ] as const) {
    expect(await member(method, `/trips/${tripId}${path}`, body), `${method} ${path}`).toEqual(notFound);
  }
  expect(await member("POST", `/invites/${token}/accept`, {})).toEqual(invalid);
  expect(await memberCount()).toBe(0);
  // The account stays: only an admin deactivates accounts.
  expect((await member("GET", "/trips")).status).toBe(200);
});

test("removing a member revokes every open link of the trip, and no other trip's", async () => {
  const { owner, tripId, memberId } = await tripWithMember();
  await owner("POST", `/trips/${tripId}/invites`, { permission: "writer" });
  const [, older] = (await owner("GET", `/trips/${tripId}/invites`)).body;
  await owner("DELETE", `/trips/${tripId}/invites/${older.id}`);
  const revokedAt = (await db.query("select revoked_at from invites where revoked_at is not null")).rows[0].revoked_at;
  const otherTrip = (await owner("POST", "/trips", { name: "Ander", startDate: "2026-06-01", endDate: "2026-06-02", travelMode: "car" })).body.id;
  const otherToken = (await owner("POST", `/trips/${otherTrip}/invites`, { permission: "reader" })).body.token;
  clock.shift(60_000);
  expect(await owner("DELETE", `/trips/${tripId}/members/${memberId}`)).toEqual(noContent);
  expect((await owner("GET", `/trips/${tripId}/invites`)).body.map(({ state }: { state: string }) => state)).toEqual(["revoked", "revoked"]);
  // A link revoked earlier keeps its time.
  expect((await db.query("select count(*) from invites where revoked_at = $1", [revokedAt])).rows[0].count).toBe("1");
  expect((await anonymous(`/invites/${otherToken}`)).status).toBe(200);
});

/** The id of the user `username`, from the database. */
const userId = async (username: string) => (await db.query("select id from users where username = $1", [username])).rows[0].id as string;

test("deactivating a user revokes every open link they made, and reactivating them opens none again", async () => {
  const { owner, tripId, token } = await tripWithInvite("writer");
  const otherTrip = (await owner("POST", "/trips", { name: "Ander", startDate: "2026-06-01", endDate: "2026-06-02", travelMode: "car" })).body.id;
  const otherToken = (await owner("POST", `/trips/${otherTrip}/invites`, { permission: "reader" })).body.token;
  const boss = await adminWithSession("boss");
  // A link someone else made stays open.
  const bossToken = (await boss("POST", `/trips/${tripId}/invites`, { permission: "reader" })).body.token;
  const ownerId = await userId("owner");
  expect((await boss("PUT", `/users/${ownerId}`, { active: false })).status).toBe(200);
  expect(await anonymous(`/invites/${token}`)).toEqual(invalid);
  expect(await anonymous(`/invites/${otherToken}`)).toEqual(invalid);
  expect((await anonymous(`/invites/${bossToken}`)).status).toBe(200);
  const signUp = await fetch(`${url}/invites/${token}/accept`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ username: "newcomer", name: "Newcomer", password: "a-test-password" }),
  });
  expect(signUp.status).toBe(404);
  expect((await boss("PUT", `/users/${ownerId}`, { active: true })).status).toBe(200);
  expect(await anonymous(`/invites/${token}`)).toEqual(invalid);
  // The owner sees them as revoked, not as open links that do not work.
  const states = (await boss("GET", `/trips/${tripId}/invites`)).body.map(({ state }: { state: string }) => state);
  expect(states).toEqual(["active", "revoked"]);
});

test("removing a user's admin flag revokes the open links they made on other people's trips, not on their own", async () => {
  const { tripId: othersTrip } = await tripWithInvite();
  const admin = await adminWithSession("admin");
  const othersToken = (await admin("POST", `/trips/${othersTrip}/invites`, { permission: "writer" })).body.token;
  const ownTrip = (await admin("POST", "/trips", { name: "Eigen", startDate: "2026-06-01", endDate: "2026-06-02", travelMode: "car" })).body.id;
  const ownToken = (await admin("POST", `/trips/${ownTrip}/invites`, { permission: "reader" })).body.token;
  const boss = await adminWithSession("boss");
  expect((await boss("PUT", `/users/${await userId("admin")}`, { isAdmin: false })).status).toBe(200);
  expect(await anonymous(`/invites/${othersToken}`)).toEqual(invalid);
  expect((await anonymous(`/invites/${ownToken}`)).status).toBe(200);
});

test("a password reset or making someone an admin revokes no link", async () => {
  const { token } = await tripWithInvite();
  const boss = await adminWithSession("boss");
  const ownerId = await userId("owner");
  expect((await boss("PUT", `/users/${ownerId}`, { password: "another-password" })).status).toBe(200);
  expect((await boss("PUT", `/users/${ownerId}`, { isAdmin: true })).status).toBe(200);
  expect((await anonymous(`/invites/${token}`)).status).toBe(200);
});

test("removal is all or nothing: when revoking the links fails, the member stays", async () => {
  const { owner, tripId, memberId } = await tripWithMember();
  vi.spyOn(console, "error").mockImplementation(() => {});
  await db.query(`create function refuse() returns trigger language plpgsql as $$ begin raise exception 'refused'; end $$;
    create trigger refuse before update on invites for each row execute function refuse()`);
  expect(await owner("DELETE", `/trips/${tripId}/members/${memberId}`)).toEqual({ status: 500, body: { code: "internal_error" } });
  expect(await memberCount()).toBe(1);
  expect(await linkStates()).toEqual([{ permission: "reader", revoked: false }]);
});

test("a link accepted while a removal revokes it does not let anyone in", async () => {
  const { tripId, token } = await tripWithInvite();
  const reader = await userWithSession("reader");
  // As a removal does first: the trip's open links are revoked, not committed yet.
  const removing = await db.connect();
  try {
    await removing.query("begin");
    await removing.query("update invites set revoked_at = $2 where trip_id = $1", [tripId, clock.now()]);
    const accepting = reader("POST", `/invites/${token}/accept`, {});
    await new Promise((resolve) => setTimeout(resolve, 300));
    await removing.query("commit");
    expect(await accepting).toEqual(invalid);
  } finally {
    removing.release();
  }
  expect(await memberCount()).toBe(0);
});

test("only the owner and an admin manage links and members: writers and readers are forbidden, others find nothing", async () => {
  const { owner, tripId, token, member: reader, memberId: readerId } = await tripWithMember("reader");
  const writerToken = (await owner("POST", `/trips/${tripId}/invites`, { permission: "writer" })).body.token;
  const writer = await userWithSession("writer");
  await writer("POST", `/invites/${writerToken}/accept`, {});
  const other = await userWithSession("other");
  const [link] = (await owner("GET", `/trips/${tripId}/invites`)).body;
  const requests = [
    ["GET", "/invites"],
    ["DELETE", `/invites/${link.id}`],
    ["PUT", `/members/${readerId}`, { permission: "writer" }],
    ["DELETE", `/members/${readerId}`],
  ] as const;
  for (const [method, path, body] of requests) {
    expect(await reader(method, `/trips/${tripId}${path}`, body), `reader ${method} ${path}`).toEqual({ status: 403, body: { code: "forbidden" } });
    expect(await writer(method, `/trips/${tripId}${path}`, body), `writer ${method} ${path}`).toEqual({ status: 403, body: { code: "forbidden" } });
    expect(await other(method, `/trips/${tripId}${path}`, body), `other ${method} ${path}`).toEqual(notFound);
    const response = await fetch(`${url}/trips/${tripId}${path}`, { method, headers: { "content-type": "application/json" }, body: body && JSON.stringify(body) });
    expect(response.status, `anonymous ${method} ${path}`).toBe(401);
  }
  expect((await anonymous(`/invites/${token}`)).status).toBe(200);
  expect(await memberCount()).toBe(2);
  // An admin may do it all.
  const admin = await adminWithSession("admin");
  expect((await admin("GET", `/trips/${tripId}/invites`)).body).toHaveLength(2);
  expect(await admin("DELETE", `/trips/${tripId}/invites/${link.id}`)).toEqual(noContent);
  expect(await admin("PUT", `/trips/${tripId}/members/${readerId}`, { permission: "writer" })).toEqual(noContent);
  expect(await admin("DELETE", `/trips/${tripId}/members/${readerId}`)).toEqual(noContent);
  expect(await reader("GET", `/trips/${tripId}`)).toEqual(notFound);
  expect(await anonymous(`/invites/${token}`)).toEqual(invalid);
});

/** Waits until `count` connections to the test's database wait for a lock: really blocked, no guessing with a sleep. */
async function blockedOnLocks(count: number) {
  await vi.waitFor(async () => {
    const { rows } = await db.query("select count(*) from pg_stat_activity where datname = $1 and wait_event_type = 'Lock'", [name]);
    expect(Number(rows[0].count)).toBe(count);
  }, { timeout: 5000, interval: 20 });
}

test("an accept and a trip delete at the same moment wait for each other: neither ends in a failure", async () => {
  const { tripId, token } = await tripWithInvite();
  const reader = await userWithSession("reader");
  const readerId = (await db.query("select id from users where username = 'reader'")).rows[0].id as string;
  vi.spyOn(console, "error").mockImplementation(() => {});
  // Holds the reader's member row unsaved: the accept, having read the link, waits to add the member.
  const holding = await db.connect();
  const deleting = await db.connect();
  try {
    await holding.query("begin");
    await holding.query("insert into trip_members (trip_id, user_id, permission) values ($1, $2, 'reader')", [tripId, readerId]);
    const accepting = reader("POST", `/invites/${token}/accept`, {});
    await blockedOnLocks(1);
    await deleting.query("begin");
    const deleted = deleting.query("delete from trips where id = $1", [tripId]).then(() => "deleted", (error: Error) => error.message);
    await blockedOnLocks(2);
    await holding.query("rollback");
    const answer = await accepting;
    expect(answer.status, JSON.stringify(answer.body)).not.toBe(500);
    expect(await deleted).toBe("deleted");
    await deleting.query("commit");
  } finally {
    await deleting.query("rollback").catch(() => {});
    holding.release();
    deleting.release();
  }
  expect(await memberCount()).toBe(0);
  expect((await db.query("select 1 from trips")).rows).toHaveLength(0);
});
