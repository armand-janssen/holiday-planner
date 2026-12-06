import { randomBytes } from "node:crypto";
import { cp, mkdtemp, rm } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { Pool } from "pg";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { createApp } from "./app.ts";
import { cleanUp, defaultLoginSettings, seedAdmin } from "./auth.ts";
import { createClock } from "./clock.ts";
import { migrate } from "./migrate.ts";
import { hashPassword } from "./password.ts";

// The database server of the test stack (docker-compose.test.yml). Every test gets its own
// empty database on it, because an API that already started has already made its admin.
const connection = {
  host: "127.0.0.1",
  port: Number(process.env.TEST_DB_PORT ?? 3723),
  user: "test",
  password: "test",
};
const admin = { ADMIN_USERNAME: "seeded-admin", ADMIN_PASSWORD: "seeded-password-1" };

let server: Pool;
let db: Pool;
let name: string;
let http: Server;
let url: string;

/** What the API does before it listens: migrate, make sure there is an admin, then serve. */
async function start(env: Record<string, string | undefined>, options: Parameters<typeof createApp>[1] = {}) {
  await migrate(db);
  await seedAdmin(db, env);
  http = createServer(createApp(db, options)).listen(0);
  url = `http://localhost:${(http.address() as AddressInfo).port}`;
}

beforeEach(async () => {
  vi.spyOn(console, "log").mockImplementation(() => {});
  name = `t_${randomBytes(8).toString("hex")}`;
  server = new Pool({ ...connection, database: "test" });
  await server.query(`create database ${name}`);
  db = new Pool({ ...connection, database: name });
});

afterEach(async () => {
  http?.close();
  await db.end();
  await server.query(`drop database ${name}`);
  await server.end();
  vi.restoreAllMocks();
});

/** Logs in from the client address `address`, as the web app would pass it on; null sends no forwarding header. */
async function logIn(username: string, password: string, address: string | null = "203.0.113.1") {
  const response = await fetch(`${url}/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json", ...(address === null ? {} : { "x-forwarded-for": address }) },
    body: JSON.stringify({ username, password }),
  });
  const setCookie = response.headers.get("set-cookie") ?? "";
  return { status: response.status, body: await response.json(), setCookie, cookie: setCookie.split(";")[0] };
}

// The current user's answer has the most minutes of a reachability area too: the defaults here.
const isochroneMaxMinutes = { "driving-car": 60, "cycling-regular": 60, "foot-walking": 60 };
async function me(cookie: string) {
  const response = await fetch(`${url}/auth/me`, { headers: { cookie } });
  return { status: response.status, body: await response.json() };
}

/** A user as a later ticket's user administration would have left it. */
async function addUser(username: string, password: string, { active = true, isAdmin = false } = {}) {
  await migrate(db);
  await db.query(
    "insert into users (username, name, password_hash, active, is_admin) values ($1, $2, $3, $4, $5)",
    [username, `Name of ${username}`, await hashPassword(password), active, isAdmin],
  );
}

const invalidLogin = { status: 401, body: { code: "invalid_login" } };

test("with no active admin, startup creates the admin from the settings", async () => {
  await start(admin);
  const login = await logIn("seeded-admin", "seeded-password-1");
  expect(login.status).toBe(200);
  expect(await me(login.cookie)).toEqual({
    status: 200,
    body: { name: "seeded-admin", isAdmin: true, language: null, colorMode: null, theme: "default", isochroneMaxMinutes },
  });
});

test("the admin's username from the settings is trimmed and lowercased", async () => {
  await start({ ...admin, ADMIN_USERNAME: " Seeded-Admin " });
  expect((await logIn("seeded-admin", "seeded-password-1")).status).toBe(200);
});

test("with no active admin, startup is refused when the username is missing", async () => {
  await expect(start({ ADMIN_PASSWORD: "seeded-password-1" })).rejects.toThrow("ADMIN_USERNAME is not set");
  await expect(start({ ...admin, ADMIN_USERNAME: "  " })).rejects.toThrow("ADMIN_USERNAME is not set");
});

test("with no active admin, startup is refused when the password is missing", async () => {
  await expect(start({ ADMIN_USERNAME: "seeded-admin" })).rejects.toThrow("ADMIN_PASSWORD is not set");
});

test("with no active admin, startup is refused when the password is shorter than 10 characters", async () => {
  await expect(start({ ...admin, ADMIN_PASSWORD: "only-nine" })).rejects.toThrow(
    "ADMIN_PASSWORD is shorter than 10 characters",
  );
  // Nothing was created: a later start with good settings still makes the admin.
  await start(admin);
  expect((await logIn("seeded-admin", "only-nine")).status).toBe(401);
  expect((await logIn("seeded-admin", "seeded-password-1")).status).toBe(200);
});

test("with no active admin and the username in use, that user is reactivated and made admin and keeps its password", async () => {
  await addUser("seeded-admin", "their-own-password", { active: false });
  await start(admin);
  expect(await logIn("seeded-admin", "seeded-password-1")).toMatchObject(invalidLogin);
  const login = await logIn("seeded-admin", "their-own-password");
  expect(login.status).toBe(200);
  expect(login.body).toEqual({ name: "Name of seeded-admin", isAdmin: true, language: null, colorMode: null, theme: "default" });
});

test("a deactivated admin does not count: the admin from the settings is created", async () => {
  await addUser("old-admin", "old-admin-password", { active: false, isAdmin: true });
  await start(admin);
  expect((await logIn("seeded-admin", "seeded-password-1")).status).toBe(200);
});

test("with an active admin, startup needs no settings and creates nobody", async () => {
  await addUser("boss", "the-boss-password", { isAdmin: true });
  await start({});
  expect((await logIn("boss", "the-boss-password")).status).toBe(200);
  await http.close();
  await start(admin);
  expect(await logIn("seeded-admin", "seeded-password-1")).toMatchObject(invalidLogin);
});

test("the password is stored as an argon2id hash only", async () => {
  await start(admin);
  const { rows } = await db.query("select * from users");
  expect(rows).toHaveLength(1);
  expect(rows[0].password_hash).toMatch(/^\$argon2id\$/);
  expect(JSON.stringify(rows)).not.toContain("seeded-password-1");
});

test("a wrong username, a wrong password and a deactivated account give the same answer", async () => {
  await addUser("gone", "the-gone-password", { active: false });
  await start(admin);
  const wrongPassword = await logIn("seeded-admin", "not-the-password");
  const wrongUsername = await logIn("nobody", "seeded-password-1");
  const deactivated = await logIn("gone", "the-gone-password");
  for (const answer of [wrongPassword, wrongUsername, deactivated]) {
    expect(answer).toEqual({ ...invalidLogin, setCookie: "", cookie: "" });
  }
});

test("the username is trimmed and lowercased at login", async () => {
  await start(admin);
  expect((await logIn("  Seeded-ADMIN ", "seeded-password-1")).status).toBe(200);
});

test("the password is not trimmed or lowercased", async () => {
  await start(admin);
  expect((await logIn("seeded-admin", "Seeded-Password-1")).status).toBe(401);
  expect((await logIn("seeded-admin", "seeded-password-1 ")).status).toBe(401);
});

test("the session cookie is http-only and SameSite=Lax, and not Secure unless switched on", async () => {
  await start(admin);
  const { setCookie } = await logIn("seeded-admin", "seeded-password-1");
  expect(setCookie).toMatch(/^session=[A-Za-z0-9_-]{43}; Path=\/; HttpOnly; SameSite=Lax; Max-Age=\d+$/);
});

test("the session cookie survives closing the browser, for at least as long as a session in use can last", async () => {
  await start(admin);
  const { setCookie } = await logIn("seeded-admin", "seeded-password-1");
  // 400 days is the longest a browser keeps a cookie.
  expect(setCookie).toContain("; Max-Age=34560000");
});

test("the session cookie is Secure when that is switched on", async () => {
  await start(admin, { secureCookie: true });
  const { setCookie } = await logIn("seeded-admin", "seeded-password-1");
  expect(setCookie).toMatch(/; HttpOnly; SameSite=Lax; Secure; Max-Age=\d+$/);
});

test("the session lives in the database: it survives a restart of the API and differs per login", async () => {
  await start(admin);
  const first = await logIn("seeded-admin", "seeded-password-1");
  const second = await logIn("seeded-admin", "seeded-password-1");
  expect(first.cookie).not.toBe(second.cookie);
  http.close();
  await start(admin);
  expect((await me(first.cookie)).status).toBe(200);
  // What the database holds cannot be used as the cookie.
  const { rows } = await db.query("select id from sessions");
  expect(rows).toHaveLength(2);
  for (const { id } of rows) {
    expect(first.cookie).not.toContain(id);
    expect((await me(`session=${id}`)).status).toBe(401);
  }
});

test("logging out ends that session only and clears the cookie", async () => {
  await start(admin);
  const phone = await logIn("seeded-admin", "seeded-password-1");
  const laptop = await logIn("seeded-admin", "seeded-password-1");
  const response = await fetch(`${url}/auth/logout`, {
    method: "POST",
    headers: { "content-type": "application/json", cookie: phone.cookie },
  });
  expect(response.status).toBe(204);
  expect(response.headers.get("set-cookie")).toBe("session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0");
  expect(await me(phone.cookie)).toEqual({ status: 401, body: { code: "not_authenticated" } });
  expect((await me(laptop.cookie)).status).toBe(200);
});

test("a made-up session cookie is not a session", async () => {
  await start(admin);
  expect(await me("session=made-up")).toEqual({ status: 401, body: { code: "not_authenticated" } });
});

test("the session of a user who was deactivated since no longer counts", async () => {
  await addUser("leaver", "the-leaver-password");
  await start(admin);
  const { cookie } = await logIn("leaver", "the-leaver-password");
  expect((await me(cookie)).status).toBe(200);
  await db.query("update users set active = false where username = 'leaver'");
  expect((await me(cookie)).status).toBe(401);
});

const minutes = 60_000;
const days = 24 * 60 * minutes;
const notAuthenticated = { status: 401, body: { code: "not_authenticated" } };

test("a session that was not used for 30 days has expired", async () => {
  const clock = createClock();
  await start(admin, { clock });
  const { cookie } = await logIn("seeded-admin", "seeded-password-1");
  clock.shift(30 * days - minutes);
  expect((await me(cookie)).status).toBe(200);
  clock.shift(30 * days + minutes);
  expect(await me(cookie)).toEqual(notAuthenticated);
});

test("using a session keeps it alive for another 30 days", async () => {
  const clock = createClock();
  await start(admin, { clock });
  const { cookie } = await logIn("seeded-admin", "seeded-password-1");
  for (let use = 0; use < 3; use++) {
    clock.shift(20 * days);
    expect((await me(cookie)).status).toBe(200);
  }
});

test("the session lifetime is a setting", async () => {
  const clock = createClock();
  await start(admin, { clock, sessionMs: 2 * days });
  const { cookie } = await logIn("seeded-admin", "seeded-password-1");
  clock.shift(days);
  expect((await me(cookie)).status).toBe(200);
  clock.shift(2 * days + minutes);
  expect(await me(cookie)).toEqual(notAuthenticated);
});

test("sessions from before sessions could expire are ended by the migration, and their users can log in again", async () => {
  // The database as the previous version of the API left it: the first two migrations only.
  const before = await mkdtemp(join(tmpdir(), "migrations-"));
  for (const file of ["001_init.sql", "002_users_sessions.sql"]) {
    await cp(new URL(`../migrations/${file}`, import.meta.url), join(before, file));
  }
  await migrate(db, pathToFileURL(`${before}/`));
  await rm(before, { recursive: true });
  await db.query(
    "insert into users (username, name, password_hash) values ('early', 'Early', $1)",
    [await hashPassword("the-early-password")],
  );
  await db.query("insert into sessions (id, user_id) select 'old-session', id from users");

  await start(admin);
  expect((await db.query("select 1 from sessions")).rows).toHaveLength(0);
  expect((await logIn("early", "the-early-password")).status).toBe(200);
});

const tooManyAttempts = { status: 429, body: { code: "too_many_attempts" }, setCookie: "", cookie: "" };
const elsewhere = "203.0.113.2";

async function failToLogIn(times: number, username = "seeded-admin", address?: string | null) {
  for (let attempt = 0; attempt < times; attempt++) {
    expect(await logIn(username, "not-the-password", address)).toMatchObject(invalidLogin);
  }
}

test("after 10 failed logins the username is locked from that address, even with the correct password", async () => {
  await start(admin);
  await failToLogIn(10);
  expect(await logIn("seeded-admin", "not-the-password")).toEqual(tooManyAttempts);
  expect(await logIn("seeded-admin", "seeded-password-1")).toEqual(tooManyAttempts);
  // The username is the normalized one.
  expect(await logIn(" Seeded-ADMIN", "seeded-password-1")).toEqual(tooManyAttempts);
});

test("9 failed logins do not lock", async () => {
  await start(admin);
  await failToLogIn(9);
  expect((await logIn("seeded-admin", "seeded-password-1")).status).toBe(200);
});

test("a lock holds for one address only, and for one username only", async () => {
  await addUser("other", "the-other-password");
  await start(admin);
  await failToLogIn(10);
  expect((await logIn("seeded-admin", "seeded-password-1", elsewhere)).status).toBe(200);
  expect((await logIn("other", "the-other-password")).status).toBe(200);
  expect(await logIn("seeded-admin", "seeded-password-1")).toEqual(tooManyAttempts);
});

test("an IPv6 visitor is counted by its /64: other addresses in it are locked too, another /64 is not", async () => {
  await start(admin);
  for (let attempt = 1; attempt <= 10; attempt++) await failToLogIn(1, "seeded-admin", `2001:db8:1:2::${attempt}`);
  expect(await logIn("seeded-admin", "seeded-password-1", "2001:db8:1:2:ffff:ffff:ffff:ffff")).toEqual(tooManyAttempts);
  expect((await logIn("seeded-admin", "seeded-password-1", "2001:db8:1:3::1")).status).toBe(200);
});

test("too many failed logins for a username from all addresses together lock it from every address, and no other username", async () => {
  await addUser("other", "the-other-password");
  const clock = createClock();
  await start(admin, { clock, maxAttempts: 3, maxUsernameAttempts: 5 });
  for (let attempt = 1; attempt <= 5; attempt++) await failToLogIn(1, "seeded-admin", `198.51.100.${attempt}`);
  expect(await logIn("seeded-admin", "seeded-password-1", "198.51.100.99")).toEqual(tooManyAttempts);
  expect(await logIn("seeded-admin", "seeded-password-1", "2001:db8:9::1")).toEqual(tooManyAttempts);
  expect((await logIn("other", "the-other-password", "198.51.100.99")).status).toBe(200);
  // Refused attempts are not stored: five more refused ones would keep the username locked.
  clock.shift(10 * minutes);
  for (let attempt = 11; attempt <= 15; attempt++) {
    expect(await logIn("seeded-admin", "not-the-password", `198.51.100.${attempt}`)).toEqual(tooManyAttempts);
  }
  clock.shift(5 * minutes + 1000);
  expect((await logIn("seeded-admin", "seeded-password-1", "198.51.100.99")).status).toBe(200);
});

test("a correct login clears the count of its own address only, not the username's count from other addresses", async () => {
  await start(admin, { maxAttempts: 3, maxUsernameAttempts: 5 });
  await failToLogIn(2, "seeded-admin", "198.51.100.1");
  await failToLogIn(1, "seeded-admin", "198.51.100.2");
  await failToLogIn(1, "seeded-admin", "198.51.100.3");
  expect((await logIn("seeded-admin", "seeded-password-1", "198.51.100.3")).status).toBe(200);
  // Three left; two more make five.
  await failToLogIn(2, "seeded-admin", "198.51.100.4");
  expect(await logIn("seeded-admin", "seeded-password-1", "198.51.100.5")).toEqual(tooManyAttempts);
});

test("the username lock counts wrong current passwords too", async () => {
  await start(admin, { maxAttempts: 3, maxUsernameAttempts: 5 });
  const { cookie } = await logIn("seeded-admin", "seeded-password-1", "198.51.100.99");
  for (let attempt = 1; attempt <= 5; attempt++) {
    expect(await updateProfile(cookie, newPassword("not-the-password"), `198.51.100.${attempt}`)).toEqual(wrongCurrentPassword);
  }
  expect(await updateProfile(cookie, newPassword("seeded-password-1"), "198.51.100.6")).toEqual(locked);
  expect(await logIn("seeded-admin", "seeded-password-1", "198.51.100.6")).toEqual(tooManyAttempts);
});

test("the client address is the last one in the forwarding header: the one the nearest proxy saw", async () => {
  await start(admin);
  await failToLogIn(10, "seeded-admin", "198.51.100.1, 203.0.113.1");
  expect(await logIn("seeded-admin", "seeded-password-1", "198.51.100.2,203.0.113.1")).toEqual(tooManyAttempts);
  expect((await logIn("seeded-admin", "seeded-password-1", "203.0.113.1, 198.51.100.1")).status).toBe(200);
});

test("a username that does not exist is locked the same way", async () => {
  await start(admin);
  await failToLogIn(10, "nobody");
  expect(await logIn("nobody", "whatever-password")).toEqual(tooManyAttempts);
});

test("a successful login clears the failed attempts", async () => {
  await start(admin);
  await failToLogIn(9);
  expect((await logIn("seeded-admin", "seeded-password-1")).status).toBe(200);
  await failToLogIn(9);
  expect((await logIn("seeded-admin", "seeded-password-1")).status).toBe(200);
});

test("the lock ends 15 minutes after the failed attempts, and refused attempts do not prolong it", async () => {
  const clock = createClock();
  await start(admin, { clock });
  await failToLogIn(10);
  clock.shift(10 * minutes);
  // Were these stored, the username would still be locked five minutes from now.
  for (let attempt = 0; attempt < 10; attempt++) {
    expect(await logIn("seeded-admin", "not-the-password")).toEqual(tooManyAttempts);
  }
  clock.shift(5 * minutes - 5000);
  expect(await logIn("seeded-admin", "seeded-password-1")).toEqual(tooManyAttempts);
  clock.shift(6000);
  expect((await logIn("seeded-admin", "seeded-password-1")).status).toBe(200);
});

test("only the failed attempts of the last 15 minutes count", async () => {
  const clock = createClock();
  await start(admin, { clock });
  await failToLogIn(5);
  clock.shift(10 * minutes);
  await failToLogIn(5);
  expect(await logIn("seeded-admin", "seeded-password-1")).toEqual(tooManyAttempts);
  clock.shift(6 * minutes);
  // The first five are too old now: five count, and four more fit.
  await failToLogIn(4);
  expect((await logIn("seeded-admin", "seeded-password-1")).status).toBe(200);
});

test("a login attempt deletes the older failed attempts of its own username and address only", async () => {
  const clock = createClock();
  await start(admin, { clock });
  await failToLogIn(3);
  await failToLogIn(2, "seeded-admin", elsewhere);
  await failToLogIn(2, "nobody");
  clock.shift(16 * minutes);
  await failToLogIn(1);
  const { rows } = await db.query(
    "select username, client_address, count(*)::int as attempts from login_attempts group by 1, 2 order by 1, 2",
  );
  expect(rows).toEqual([
    { username: "nobody", client_address: "203.0.113.1", attempts: 2 },
    { username: "seeded-admin", client_address: "203.0.113.1", attempts: 1 },
    { username: "seeded-admin", client_address: elsewhere, attempts: 2 },
  ]);
});

test("the number of attempts and the window are settings", async () => {
  const clock = createClock();
  await start(admin, { clock, maxAttempts: 2, attemptWindowMs: minutes });
  await failToLogIn(2);
  expect(await logIn("seeded-admin", "seeded-password-1")).toEqual(tooManyAttempts);
  clock.shift(minutes + 1000);
  expect((await logIn("seeded-admin", "seeded-password-1")).status).toBe(200);
});

test("failed logins sent at the same moment cannot get past the lock", async () => {
  await start(admin);
  const answers = await Promise.all(
    Array.from({ length: 30 }, () => logIn("seeded-admin", "not-the-password")),
  );
  const count = (status: number) => answers.filter((answer) => answer.status === status).length;
  expect(count(401)).toBeLessThanOrEqual(10);
  // Past the 2 password checks at once and 20 waiting, a login is busy (NFR-33): the others were locked.
  expect(count(401) + count(429) + count(503)).toBe(30);
  expect(count(429)).toBeGreaterThanOrEqual(12);
});

test("the clean-up deletes expired sessions and keeps the others", async () => {
  const clock = createClock();
  await start(admin, { clock });
  const old = await logIn("seeded-admin", "seeded-password-1");
  clock.shift(20 * days);
  const recent = await logIn("seeded-admin", "seeded-password-1");
  clock.shift(10 * days + minutes);
  await cleanUp(db, clock.now(), defaultLoginSettings);
  expect((await db.query("select 1 from sessions")).rows).toHaveLength(1);
  expect(await me(old.cookie)).toEqual(notAuthenticated);
  expect((await me(recent.cookie)).status).toBe(200);
});

test("the clean-up deletes failed attempts older than 15 minutes, of every username and address, and keeps the others", async () => {
  const clock = createClock();
  await start(admin, { clock });
  await failToLogIn(3);
  await failToLogIn(2, "nobody", elsewhere);
  clock.shift(10 * minutes);
  await failToLogIn(2, "seeded-admin", elsewhere);
  clock.shift(5 * minutes + 1000);
  await cleanUp(db, clock.now(), defaultLoginSettings);
  const { rows } = await db.query("select username, client_address from login_attempts");
  expect(rows).toEqual([
    { username: "seeded-admin", client_address: elsewhere },
    { username: "seeded-admin", client_address: elsewhere },
  ]);
});

test("the clean-up deletes invitation links that expired or were revoked more than 30 days ago, and keeps the others", async () => {
  const clock = createClock();
  await start(admin, { clock });
  const now = clock.now().getTime();
  const at = (offsetDays: number) => new Date(now + offsetDays * days);
  await db.query(
    `insert into trips (owner_id, name, start_date, end_date, travel_mode)
     select id, 'Zomer', '2026-07-04', '2026-07-18', 'car' from users where username = 'seeded-admin'`,
  );
  // Each link: its name (as the hash), when it expires, and when it was revoked.
  const links: [string, Date, Date | null][] = [
    ["expired-long-ago", at(-31), null],
    ["expired-recently", at(-29), null],
    ["revoked-long-ago", at(5), at(-31)],
    ["revoked-recently", at(5), at(-29)],
    ["open", at(5), null],
  ];
  for (const [hash, expiresAt, revokedAt] of links) {
    await db.query(
      `insert into invites (token_hash, trip_id, permission, created_by, expires_at, revoked_at)
       select $1, t.id, 'reader', t.owner_id, $2, $3 from trips t`,
      [hash, expiresAt, revokedAt],
    );
  }
  await cleanUp(db, clock.now(), defaultLoginSettings);
  const { rows } = await db.query("select token_hash from invites order by token_hash");
  expect(rows.map((row) => row.token_hash)).toEqual(["expired-recently", "open", "revoked-recently"]);
});

test("the test control clears the failed attempts of everyone", async () => {
  vi.spyOn(console, "warn").mockImplementation(() => {});
  await start(admin, { testControls: true });
  await failToLogIn(10);
  await failToLogIn(10, "nobody", elsewhere);
  const response = await fetch(`${url}/test/login-attempts/clear`, {
    method: "POST",
    headers: { "content-type": "application/json" },
  });
  expect(response.status).toBe(204);
  expect((await logIn("seeded-admin", "seeded-password-1")).status).toBe(200);
  expect(await logIn("nobody", "whatever-password", elsewhere)).toMatchObject(invalidLogin);
});

test("without the forwarding header, failed logins count for the address that connected to the API", async () => {
  await start(admin);
  await failToLogIn(10, "seeded-admin", null);
  expect(await logIn("seeded-admin", "seeded-password-1", null)).toEqual(tooManyAttempts);
  expect((await logIn("seeded-admin", "seeded-password-1", elsewhere)).status).toBe(200);
});

test("a forwarding header that is not an address is not stored: the address that connected to the API is", async () => {
  await start(admin);
  for (const header of ["not-an-address", "203.0.113.1, <script>", "9".repeat(4000), "203.0.113.999"]) {
    await failToLogIn(1, "seeded-admin", header);
  }
  const { rows } = await db.query("select distinct client_address from login_attempts");
  // This machine itself, in the form the connection reports it (::1 counted by its /64).
  expect(rows).toHaveLength(1);
  expect(rows[0].client_address).toMatch(/^(0:0:0:0::\/64|::ffff:127\.0\.0\.1|127\.0\.0\.1)$/);
});

/** Changes the profile of the session in `cookie`, from the client address `address`; null sends no cookie. */
async function updateProfile(cookie: string | null, body: unknown, address = "203.0.113.1") {
  const response = await fetch(`${url}/auth/me`, {
    method: "PUT",
    headers: {
      "content-type": "application/json",
      "x-forwarded-for": address,
      ...(cookie === null ? {} : { cookie }),
    },
    body: JSON.stringify(body),
  });
  return { status: response.status, body: await response.json() };
}

test("a user changes their name, language, colour mode and theme, and nobody else's", async () => {
  await addUser("other", "the-other-password");
  await start(admin);
  const { cookie } = await logIn("seeded-admin", "seeded-password-1");
  const changed = { name: "Armand", isAdmin: true, language: "nl", colorMode: "dark", theme: "forest" };
  expect(await updateProfile(cookie, { name: "  Armand ", language: "nl", colorMode: "dark", theme: "forest" })).toEqual({
    status: 200,
    body: changed,
  });
  expect((await me(cookie)).body).toEqual({ ...changed, isochroneMaxMinutes });
  // A later login, as on another device, gets the stored choices.
  expect((await logIn("seeded-admin", "seeded-password-1")).body).toEqual(changed);
  expect((await logIn("other", "the-other-password")).body).toEqual({
    name: "Name of other",
    isAdmin: false,
    language: null,
    colorMode: null,
    theme: "default",
  });
});

test("a field that is left out stays as it is, and null brings back 'follow the device'", async () => {
  await start(admin);
  const { cookie } = await logIn("seeded-admin", "seeded-password-1");
  await updateProfile(cookie, { language: "en", colorMode: "light", theme: "desert" });
  expect((await updateProfile(cookie, { name: "Armand" })).body).toEqual({
    name: "Armand",
    isAdmin: true,
    language: "en",
    colorMode: "light",
    theme: "desert",
  });
  expect((await updateProfile(cookie, { language: null })).body).toMatchObject({ name: "Armand", language: null, colorMode: "light" });
  expect((await updateProfile(cookie, { colorMode: null })).body).toMatchObject({ language: null, colorMode: null });
  expect((await updateProfile(cookie, {})).body).toMatchObject({ name: "Armand", language: null, colorMode: null, theme: "desert" });
  expect((await updateProfile(cookie, { theme: "default" })).body).toMatchObject({ theme: "default" });
});

test("a profile with a wrong value is refused, naming the field, and nothing changes", async () => {
  await start(admin);
  const { cookie } = await logIn("seeded-admin", "seeded-password-1");
  const refused = (field: string, reason: string) => ({
    status: 400,
    body: { code: "validation_failed", field, reason },
  });
  const good = { name: "New name", language: "nl", colorMode: "dark", theme: "beach" };
  for (const name of ["", "   ", 7, null]) {
    expect(await updateProfile(cookie, { ...good, name }), String(name)).toEqual(refused("name", "required"));
  }
  expect(await updateProfile(cookie, { ...good, name: "n".repeat(101) })).toEqual(refused("name", "too_long"));
  expect(await updateProfile(cookie, { ...good, name: "a\u0000b" })).toEqual(refused("name", "invalid_characters"));
  for (const language of ["fr", "", "NL", 1]) {
    expect(await updateProfile(cookie, { ...good, language }), String(language)).toEqual(refused("language", "invalid"));
  }
  for (const colorMode of ["blue", "", "nl", true]) {
    expect(await updateProfile(cookie, { ...good, colorMode }), String(colorMode)).toEqual(refused("colorMode", "invalid"));
  }
  // A theme has no "follow the device": null is refused too.
  for (const theme of ["pink", "", "Beach", null, 1]) {
    expect(await updateProfile(cookie, { ...good, theme }), String(theme)).toEqual(refused("theme", "invalid"));
  }
  const current = { ...good, currentPassword: "seeded-password-1" };
  expect(await updateProfile(cookie, { ...current, newPassword: "only-nine" })).toEqual(refused("newPassword", "too_short"));
  expect(await updateProfile(cookie, { ...current, newPassword: "p".repeat(201) })).toEqual(refused("newPassword", "too_long"));
  expect(await updateProfile(cookie, current)).toEqual(refused("newPassword", "required"));
  expect(await updateProfile(cookie, { ...good, newPassword: "a-new-password-1" })).toEqual(refused("currentPassword", "required"));
  expect(await updateProfile(cookie, "name")).toEqual({ status: 400, body: { code: "invalid_request" } });
  expect((await me(cookie)).body).toEqual({ name: "seeded-admin", isAdmin: true, language: null, colorMode: null, theme: "default", isochroneMaxMinutes });
  expect((await logIn("seeded-admin", "seeded-password-1")).status).toBe(200);
});

test("a name of exactly 100 characters and a password of exactly 10 or 200 characters are accepted", async () => {
  await start(admin);
  const { cookie } = await logIn("seeded-admin", "seeded-password-1");
  expect((await updateProfile(cookie, { name: "n".repeat(100) })).body).toMatchObject({ name: "n".repeat(100) });
  expect((await updateProfile(cookie, { currentPassword: "seeded-password-1", newPassword: "exactly-10" })).status).toBe(200);
  expect((await updateProfile(cookie, { currentPassword: "exactly-10", newPassword: "p".repeat(200) })).status).toBe(200);
  expect((await logIn("seeded-admin", "p".repeat(200))).status).toBe(200);
});

test("a new password ends the user's other sessions, keeps this one and nobody else's", async () => {
  await addUser("other", "the-other-password");
  await start(admin);
  const here = await logIn("seeded-admin", "seeded-password-1");
  const elsewhere = await logIn("seeded-admin", "seeded-password-1");
  const other = await logIn("other", "the-other-password");
  expect(
    await updateProfile(here.cookie, { currentPassword: "seeded-password-1", newPassword: "a-new-password-1" }),
  ).toMatchObject({ status: 200, body: { name: "seeded-admin" } });
  expect((await me(here.cookie)).status).toBe(200);
  expect(await me(elsewhere.cookie)).toEqual({ status: 401, body: { code: "not_authenticated" } });
  expect((await me(other.cookie)).status).toBe(200);
  expect(await logIn("seeded-admin", "seeded-password-1")).toMatchObject(invalidLogin);
  expect((await logIn("seeded-admin", "a-new-password-1")).status).toBe(200);
  expect((await logIn("other", "the-other-password")).status).toBe(200);
});

test("a wrong current password changes nothing: not the password, not the other fields, not the sessions", async () => {
  await start(admin);
  const here = await logIn("seeded-admin", "seeded-password-1");
  const elsewhere = await logIn("seeded-admin", "seeded-password-1");
  expect(
    await updateProfile(here.cookie, { name: "New name", currentPassword: "not-the-password", newPassword: "a-new-password-1" }),
  ).toEqual({ status: 400, body: { code: "validation_failed", field: "currentPassword", reason: "incorrect" } });
  expect((await me(elsewhere.cookie)).body).toMatchObject({ name: "seeded-admin" });
  expect(await logIn("seeded-admin", "a-new-password-1")).toMatchObject(invalidLogin);
  expect((await logIn("seeded-admin", "seeded-password-1")).status).toBe(200);
});

test("changing the name or the preferences ends no session", async () => {
  await start(admin);
  const here = await logIn("seeded-admin", "seeded-password-1");
  const elsewhere = await logIn("seeded-admin", "seeded-password-1");
  await updateProfile(here.cookie, { name: "Armand", language: "nl", colorMode: "dark" });
  expect((await me(elsewhere.cookie)).body).toMatchObject({ name: "Armand", language: "nl" });
});

test("without a session, or with one that ended or expired, the profile cannot be changed", async () => {
  const clock = createClock();
  await start(admin, { clock });
  const notAuthenticated = { status: 401, body: { code: "not_authenticated" } };
  expect(await updateProfile(null, { name: "Someone" })).toEqual(notAuthenticated);
  expect(await updateProfile("session=made-up", { name: "Someone" })).toEqual(notAuthenticated);
  const { cookie } = await logIn("seeded-admin", "seeded-password-1");
  clock.shift(defaultLoginSettings.sessionMs + 1000);
  expect(await updateProfile(cookie, { name: "Someone" })).toEqual(notAuthenticated);
  expect((await logIn("seeded-admin", "seeded-password-1")).body).toMatchObject({ name: "seeded-admin" });
});

const wrongCurrentPassword = {
  status: 400,
  body: { code: "validation_failed", field: "currentPassword", reason: "incorrect" },
};
const newPassword = (currentPassword: string) => ({ currentPassword, newPassword: "a-new-password-1" });
const locked = { status: 429, body: { code: "too_many_attempts" } };

test("after 10 wrong current passwords the password cannot be changed from that address, even with the correct one", async () => {
  await start(admin);
  // Logged in from another address, so that login does not clear what is counted here.
  const { cookie } = await logIn("seeded-admin", "seeded-password-1", elsewhere);
  for (let attempt = 0; attempt < 10; attempt++) {
    expect(await updateProfile(cookie, newPassword("not-the-password"))).toEqual(wrongCurrentPassword);
  }
  expect(await updateProfile(cookie, newPassword("not-the-password"))).toEqual(locked);
  expect(await updateProfile(cookie, newPassword("seeded-password-1"))).toEqual(locked);
  // The count is the one of the login: the username cannot log in from that address either.
  expect(await logIn("seeded-admin", "seeded-password-1")).toEqual(tooManyAttempts);
  // Only guessing the password is locked, and only from that address.
  expect((await updateProfile(cookie, { name: "Armand" })).status).toBe(200);
  expect((await updateProfile(cookie, newPassword("seeded-password-1"), elsewhere)).status).toBe(200);
  expect((await logIn("seeded-admin", "a-new-password-1", elsewhere)).status).toBe(200);
});

test("wrong current passwords from an IPv6 address lock the password change from its whole /64", async () => {
  await start(admin);
  const { cookie } = await logIn("seeded-admin", "seeded-password-1", elsewhere);
  for (let attempt = 1; attempt <= 10; attempt++) {
    expect(await updateProfile(cookie, newPassword("not-the-password"), `2001:db8:1:2::${attempt}`)).toEqual(wrongCurrentPassword);
  }
  expect(await updateProfile(cookie, newPassword("seeded-password-1"), "2001:db8:1:2:ffff::1")).toEqual(locked);
  expect((await updateProfile(cookie, newPassword("seeded-password-1"), "2001:db8:1:3::1")).status).toBe(200);
});

test("failed logins and wrong current passwords count together", async () => {
  await start(admin);
  const { cookie } = await logIn("seeded-admin", "seeded-password-1", elsewhere);
  await failToLogIn(5);
  for (let attempt = 0; attempt < 5; attempt++) {
    expect(await updateProfile(cookie, newPassword("not-the-password"))).toEqual(wrongCurrentPassword);
  }
  expect(await updateProfile(cookie, newPassword("seeded-password-1"))).toEqual({
    status: 429,
    body: { code: "too_many_attempts" },
  });
});

test("a password change with the correct current password clears the count", async () => {
  await start(admin);
  const { cookie } = await logIn("seeded-admin", "seeded-password-1", elsewhere);
  for (let attempt = 0; attempt < 9; attempt++) {
    expect(await updateProfile(cookie, newPassword("not-the-password"))).toEqual(wrongCurrentPassword);
  }
  expect((await updateProfile(cookie, newPassword("seeded-password-1"))).status).toBe(200);
  for (let attempt = 0; attempt < 9; attempt++) {
    expect(await updateProfile(cookie, { currentPassword: "not-the-password", newPassword: "another-password-1" })).toEqual(wrongCurrentPassword);
  }
  expect((await updateProfile(cookie, { currentPassword: "a-new-password-1", newPassword: "another-password-1" })).status).toBe(200);
});

test("wrong current passwords older than 15 minutes no longer count", async () => {
  const clock = createClock();
  await start(admin, { clock });
  const { cookie } = await logIn("seeded-admin", "seeded-password-1", elsewhere);
  for (let attempt = 0; attempt < 10; attempt++) await updateProfile(cookie, newPassword("not-the-password"));
  clock.shift(defaultLoginSettings.attemptWindowMs);
  expect((await updateProfile(cookie, newPassword("seeded-password-1"))).status).toBe(200);
});

test("a user created by an admin is stored with an argon2id hash only, and no answer of the user administration holds it", async () => {
  await start(admin);
  const { cookie } = await logIn("seeded-admin", "seeded-password-1");
  const headers = { "content-type": "application/json", cookie };
  const created = await fetch(`${url}/users`, {
    method: "POST",
    headers,
    body: JSON.stringify({ username: "newcomer", name: "New Comer", password: "newcomer-password-1" }),
  });
  expect(created.status).toBe(201);
  const { id } = (await created.json()) as { id: string };
  const reset = await fetch(`${url}/users/${id}`, {
    method: "PUT",
    headers,
    body: JSON.stringify({ password: "newcomer-password-2" }),
  });
  expect(reset.status).toBe(200);
  const { rows } = await db.query("select password_hash from users where id = $1", [id]);
  expect(rows[0].password_hash).toMatch(/^\$argon2id\$/);
  const answers = [await reset.text(), await (await fetch(`${url}/users`, { headers })).text()].join();
  expect(answers).toContain("newcomer");
  expect(answers).not.toContain("argon2id");
  expect(answers).not.toContain("newcomer-password");
  expect(JSON.stringify((await db.query("select * from users")).rows)).not.toContain("newcomer-password");
});

test.each([
  ["deactivated", "update users set active = false where username = 'racer'"],
  ["given another password", "update users set password_hash = 'reset-by-an-admin' where username = 'racer'"],
])("a login that was under way while the user was %s starts no session and counts as a failed one", async (_, change) => {
  await addUser("racer", "the-racer-password");
  await migrate(db);
  await seedAdmin(db, admin);
  // The change lands after the login checked the password and before it stores the session.
  let changes = 0;
  const racing = {
    query: async (...query: unknown[]) => {
      if (String(query[0]).includes("insert into sessions") && changes++ === 0) await db.query(change);
      return (db.query as (...query: unknown[]) => unknown)(...query);
    },
  } as unknown as Pool;
  http = createServer(createApp(racing)).listen(0);
  url = `http://localhost:${(http.address() as AddressInfo).port}`;

  expect(await logIn("racer", "the-racer-password")).toEqual({ ...invalidLogin, setCookie: "", cookie: "" });
  expect(changes).toBe(1);
  expect((await db.query("select 1 from sessions")).rows).toEqual([]);
  expect((await db.query("select username, client_address from login_attempts")).rows).toEqual([
    { username: "racer", client_address: "203.0.113.1" },
  ]);
  // Undone, the same login works and clears the count.
  await db.query("update users set active = true, password_hash = $1 where username = 'racer'", [
    await hashPassword("the-racer-password"),
  ]);
  expect((await logIn("racer", "the-racer-password")).status).toBe(200);
  expect((await db.query("select 1 from login_attempts")).rows).toEqual([]);
});

/** An admin's change of the user `id`, with the admin's session in `cookie`. */
async function changeUser(cookie: string, id: string, body: unknown) {
  const response = await fetch(`${url}/users/${id}`, {
    method: "PUT",
    headers: { "content-type": "application/json", cookie },
    body: JSON.stringify(body),
  });
  return { status: response.status, body: await response.json() };
}

/** Waits until `count` connections to the test's database wait for a lock: really blocked, no guessing with a sleep. */
async function blockedOnLocks(count: number) {
  await vi.waitFor(async () => {
    const { rows } = await db.query("select count(*) from pg_stat_activity where datname = $1 and wait_event_type = 'Lock'", [name]);
    expect(Number(rows[0].count)).toBe(count);
  // Well within the test's own timeout, so a failure names the count it saw.
  }, { timeout: 3000, interval: 20 });
}

/**
 * Holds the rows of the users `usernames` locked while the requests `starts` begin, in that order,
 * each once the one before waits for the lock; then lets them all go at once.
 */
async function lockedTogether(usernames: string[], ...starts: (() => Promise<unknown>)[]) {
  const holding = await db.connect();
  const running: Promise<unknown>[] = [];
  try {
    await holding.query("begin");
    // The lock an admin's change takes, no stronger: a login that takes no lock of its own does not wait for it.
    await holding.query("select from users where username = any($1) for no key update", [usernames]);
    for (const start of starts) {
      running.push(start());
      await blockedOnLocks(running.length);
    }
  } finally {
    // Also when a wait failed: no open transaction or row lock stays behind in the pool.
    await holding.query("rollback").catch(() => {});
    await Promise.allSettled(running);
    holding.release();
  }
}

test.each([
  ["a password reset by an admin", "the login", true],
  ["a password reset by an admin", "the reset", false],
  ["a deactivation", "the login", true],
  ["a deactivation", "the deactivation", false],
  ["their own password change", "the login", true],
  ["their own password change", "the password change", false],
])("a login at the same moment as %s leaves no valid session, when %s goes first", async (change, _, loginFirst) => {
  await addUser("racer", "the-racer-password");
  await start(admin);
  const adminCookie = (await logIn("seeded-admin", "seeded-password-1")).cookie;
  const racerCookie = (await logIn("racer", "the-racer-password")).cookie;
  const { id } = (await db.query("select id from users where username = 'racer'")).rows[0];
  const sessionsBefore = (await db.query("select id from sessions where user_id = $1", [id])).rows.map((row) => row.id);
  const changing = {
    "a password reset by an admin": () => changeUser(adminCookie, id, { password: "reset-by-an-admin" }),
    "a deactivation": () => changeUser(adminCookie, id, { active: false }),
    "their own password change": () =>
      updateProfile(racerCookie, { currentPassword: "the-racer-password", newPassword: "a-new-password-1" }),
  }[change]!;
  let login!: ReturnType<typeof logIn>;
  let changed!: ReturnType<typeof changing>;
  const starts = [() => (login = logIn("racer", "the-racer-password")), () => (changed = changing())];
  await lockedTogether(["racer"], ...(loginFirst ? starts : starts.reverse()));
  expect((await changed).status).toBe(200);
  // A login that goes first gets a session that the change then ends; one that goes second waits
  // for the change and sees it. Neither session counts, not even once the user is active again.
  expect((await login).status).toBe(loginFirst ? 200 : 401);
  expect((await db.query("select 1 from sessions where user_id = $1 and id <> all($2)", [id, sessionsBefore])).rows).toEqual([]);
  expect((await changeUser(adminCookie, id, { active: true })).status).toBe(200);
  expect(await me((await login).cookie)).toEqual({ status: 401, body: { code: "not_authenticated" } });
});

test.each([
  ["demote", { isAdmin: false }],
  ["deactivate", { active: false }],
])("two admins who %s each other at the same moment: one of them succeeds and an active admin remains", async (_, change) => {
  await start(admin);
  await addUser("second-admin", "second-admin-password", { isAdmin: true });
  const first = (await logIn("seeded-admin", "seeded-password-1")).cookie;
  const second = (await logIn("second-admin", "second-admin-password")).cookie;
  const ids = Object.fromEntries((await db.query("select username, id from users")).rows.map((row) => [row.username, row.id]));
  let firstChange!: ReturnType<typeof changeUser>;
  let secondChange!: ReturnType<typeof changeUser>;
  await lockedTogether(
    ["seeded-admin", "second-admin"],
    () => (firstChange = changeUser(first, ids["second-admin"], change)),
    () => (secondChange = changeUser(second, ids["seeded-admin"], change)),
  );
  const answers = [await firstChange, await secondChange].sort((a, b) => a.status - b.status);
  expect(answers.map(({ status }) => status)).toEqual([200, 403]);
  expect(answers[1].body).toEqual({ code: "forbidden" });
  expect((await db.query("select 1 from users where is_admin and active")).rows).toHaveLength(1);
});
