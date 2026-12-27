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

const summer = { name: "Zomer", startDate: "2026-07-04", endDate: "2026-07-18", travelMode: "camper" };
const berk = { type: "camping", place: { name: "De Berk", lat: 52.36, lon: 4.8852, osm: null, address: null, mapsQuery: null }, arrivalDate: "2026-07-05", departureDate: "2026-07-08" };
const museum = { place: { name: "Rijksmuseum", lat: 52.36, lon: 4.8852, osm: null, address: null, mapsQuery: null }, category: "museum", url: "https://www.rijksmuseum.nl/nl", notes: "Nachtwacht.\nOp maandag rustig.", source: "search", stayId: null };
const notFound = { status: 404, body: { code: "not_found" } };

/** The owner's session and the address of a new trip of theirs. */
async function ownerWithTrip() {
  const owner = await userWithSession("owner");
  return { owner, path: `/trips/${(await owner("POST", "/trips", summer)).body.id}` };
}


/** The owner's session, a trip with the stay De Berk (5 to 8 July) and a later stay, and the address of each. */
async function ownerWithStays() {
  const { owner, path } = await ownerWithTrip();
  const stayId = (await owner("POST", `${path}/stays`, berk)).body.id;
  const laterStayId = (await owner("POST", `${path}/stays`, { ...berk, arrivalDate: "2026-07-10", departureDate: "2026-07-12" })).body.id;
  /** Adds a POI to a stay (or none) and answers its id. */
  const addPoi = async (stay: string | null, name = "Rijksmuseum") =>
    (await owner("POST", `${path}/pois`, { ...museum, place: { ...museum.place, name }, stayId: stay })).body.id as string;
  /** The day and position of each POI, by id. */
  const days = async () =>
    Object.fromEntries(((await owner("GET", `${path}/pois`)).body as { id: string; day: string | null; dayOrder: number | null }[]).map((poi) => [poi.id, [poi.day, poi.dayOrder]]));
  return { owner, path, stayId, laterStayId, addPoi, days };
}

const outsideStay = { status: 400, body: { code: "validation_failed", field: "day", reason: "outside_stay" } };

test("a POI of a stay is put on one of its days, at the end of that day, or on no day", async () => {
  const { owner, path, stayId, addPoi, days } = await ownerWithStays();
  const [first, second, third] = [await addPoi(stayId), await addPoi(stayId), await addPoi(stayId)];
  // A new POI has no day.
  expect(await days()).toEqual({ [first]: [null, null], [second]: [null, null], [third]: [null, null] });

  const planned = await owner("PUT", `${path}/pois/${first}/day`, { day: "2026-07-06" });
  expect(planned).toEqual({ status: 200, body: { id: first, ...museum, stayId, day: "2026-07-06", dayOrder: 1 } });
  await owner("PUT", `${path}/pois/${second}/day`, { day: "2026-07-06" });
  // The arrival and the departure day are days of the stay too.
  expect((await owner("PUT", `${path}/pois/${third}/day`, { day: "2026-07-05" })).status).toBe(200);
  expect((await owner("PUT", `${path}/pois/${third}/day`, { day: "2026-07-08" })).status).toBe(200);
  // Moved to a day: at its end.
  await owner("PUT", `${path}/pois/${third}/day`, { day: "2026-07-06" });
  expect(await days()).toEqual({ [first]: ["2026-07-06", 1], [second]: ["2026-07-06", 2], [third]: ["2026-07-06", 3] });
  // Put on the day it is on already: it keeps its place.
  await owner("PUT", `${path}/pois/${first}/day`, { day: "2026-07-06" });
  expect((await days())[first]).toEqual(["2026-07-06", 1]);

  expect(await owner("PUT", `${path}/pois/${second}/day`, { day: null })).toMatchObject({ status: 200, body: { day: null, dayOrder: null } });
  expect(await days()).toEqual({ [first]: ["2026-07-06", 1], [second]: [null, null], [third]: ["2026-07-06", 3] });
});

test("a day outside the stay, or a day for a POI without a stay, is refused; so is a day that is not a date", async () => {
  const { owner, path, stayId, addPoi, days } = await ownerWithStays();
  const poi = await addPoi(stayId);
  const loose = await addPoi(null);
  for (const day of ["2026-07-04", "2026-07-09", "2026-07-11"]) expect(await owner("PUT", `${path}/pois/${poi}/day`, { day })).toEqual(outsideStay);
  expect(await owner("PUT", `${path}/pois/${loose}/day`, { day: "2026-07-06" })).toEqual(outsideStay);
  // A POI without a stay can be put on no day: it has none.
  expect((await owner("PUT", `${path}/pois/${loose}/day`, { day: null })).status).toBe(200);
  expect(await owner("PUT", `${path}/pois/${poi}/day`, {})).toEqual({ status: 400, body: { code: "validation_failed", field: "day", reason: "required" } });
  for (const day of ["2026-02-30", "6 juli", "2026-07-06T00:00:00Z", 20260706, ""]) {
    expect(await owner("PUT", `${path}/pois/${poi}/day`, { day }), String(day)).toEqual({ status: 400, body: { code: "validation_failed", field: "day", reason: "invalid" } });
  }
  expect(await owner("PUT", `${path}/pois/${poi}/day`, "2026-07-06")).toEqual({ status: 400, body: { code: "invalid_request" } });
  expect(await owner("PUT", `${path}/pois/999999/day`, { day: null })).toEqual(notFound);
  // An id is written one way.
  expect(await owner("PUT", `${path}/pois/0${poi}/day`, { day: null })).toEqual(notFound);
  expect(await days()).toEqual({ [poi]: [null, null], [loose]: [null, null] });
});

test("the order of a day is the full list of its POIs: positions are renumbered from it; any other list is refused", async () => {
  const { owner, path, stayId, laterStayId, addPoi, days } = await ownerWithStays();
  const [first, second, third, otherDay, noDay] = [await addPoi(stayId), await addPoi(stayId), await addPoi(stayId), await addPoi(stayId), await addPoi(stayId)];
  for (const poi of [first, second, third]) await owner("PUT", `${path}/pois/${poi}/day`, { day: "2026-07-06" });
  await owner("PUT", `${path}/pois/${otherDay}/day`, { day: "2026-07-07" });
  // A gap, as left by a POI that went to another day.
  await owner("PUT", `${path}/pois/${second}/day`, { day: null });
  await owner("PUT", `${path}/pois/${second}/day`, { day: "2026-07-06" });
  expect(await days()).toMatchObject({ [first]: ["2026-07-06", 1], [third]: ["2026-07-06", 3], [second]: ["2026-07-06", 4] });

  const dayPath = `${path}/stays/${stayId}/days/2026-07-06`;
  const ordered = await owner("PUT", dayPath, { poiIds: [third, first, second] });
  expect(ordered.status).toBe(200);
  expect(ordered.body.map((poi: { id: string; dayOrder: number }) => [poi.id, poi.dayOrder])).toEqual([[third, 1], [first, 2], [second, 3]]);
  expect(await days()).toEqual({ [first]: ["2026-07-06", 2], [second]: ["2026-07-06", 3], [third]: ["2026-07-06", 1], [otherDay]: ["2026-07-07", 1], [noDay]: [null, null] });

  const refused = { status: 400, body: { code: "validation_failed", field: "poiIds", reason: "invalid" } };
  for (const poiIds of [[third, first], [third, first, second, otherDay], [third, first, noDay], [third, first, first], [third, first, second, second], [], "1,2,3", [1, 2, 3], ["01"]]) {
    expect(await owner("PUT", dayPath, { poiIds }), JSON.stringify(poiIds)).toEqual(refused);
  }
  expect(await owner("PUT", dayPath, {})).toEqual({ status: 400, body: { code: "validation_failed", field: "poiIds", reason: "required" } });
  // A day of another stay, a day outside the stay and a stay that does not exist.
  expect(await owner("PUT", `${path}/stays/${laterStayId}/days/2026-07-06`, { poiIds: [third, first, second] })).toEqual(outsideStay);
  expect(await owner("PUT", `${path}/stays/${stayId}/days/2026-07-09`, { poiIds: [] })).toEqual(outsideStay);
  expect(await owner("PUT", `${path}/stays/999999/days/2026-07-06`, { poiIds: [] })).toEqual(notFound);
  // A day is written one way.
  for (const day of ["2026-7-6", "2026-07-06/", "2026-02-30", "x"]) expect(await owner("PUT", `${path}/stays/${stayId}/days/${day}`, { poiIds: [] })).toEqual(notFound);
  // So is an id.
  expect(await owner("PUT", `${path}/stays/0${stayId}/days/2026-07-08`, { poiIds: [] })).toEqual(notFound);
  // An empty day has an empty order.
  expect(await owner("PUT", `${path}/stays/${stayId}/days/2026-07-08`, { poiIds: [] })).toEqual({ status: 200, body: [] });
  expect(await days()).toMatchObject({ [first]: ["2026-07-06", 2], [second]: ["2026-07-06", 3], [third]: ["2026-07-06", 1] });
});

test("a POI that gets another stay or none, through its own save or because its stay is removed, has no day", async () => {
  const { owner, path, stayId, laterStayId, addPoi, days } = await ownerWithStays();
  const [moved, unassigned, kept, removed] = [await addPoi(stayId), await addPoi(stayId), await addPoi(stayId), await addPoi(laterStayId)];
  for (const poi of [moved, unassigned, kept]) await owner("PUT", `${path}/pois/${poi}/day`, { day: "2026-07-06" });
  await owner("PUT", `${path}/pois/${removed}/day`, { day: "2026-07-11" });

  expect((await owner("PUT", `${path}/pois/${moved}`, { ...museum, stayId: laterStayId })).body).toMatchObject({ stayId: laterStayId, day: null, dayOrder: null });
  expect((await owner("PUT", `${path}/pois/${unassigned}`, { ...museum, stayId: null })).body).toMatchObject({ stayId: null, day: null, dayOrder: null });
  // Changed while staying at its stay: it keeps its day.
  expect((await owner("PUT", `${path}/pois/${kept}`, { ...museum, notes: "Open", stayId })).body).toMatchObject({ day: "2026-07-06", dayOrder: 3 });
  expect((await owner("DELETE", `${path}/stays/${laterStayId}`)).status).toBe(204);
  expect(await days()).toEqual({ [moved]: [null, null], [unassigned]: [null, null], [kept]: ["2026-07-06", 3], [removed]: [null, null] });
});

test("POIs assigned to a stay together lose their day as when each gets another stay in its own save; one that has that stay already keeps its day and place", async () => {
  const { owner, path, stayId, laterStayId, addPoi, days } = await ownerWithStays();
  const [moved, kept, other, loose] = [await addPoi(stayId), await addPoi(laterStayId), await addPoi(laterStayId), await addPoi(null)];
  await owner("PUT", `${path}/pois/${moved}/day`, { day: "2026-07-06" });
  for (const poi of [other, kept]) await owner("PUT", `${path}/pois/${poi}/day`, { day: "2026-07-11" });
  expect(await owner("PUT", `${path}/pois/stay`, { poiIds: [moved, kept, loose], stayId: laterStayId })).toEqual({ status: 204, body: null });
  expect(await days()).toEqual({ [moved]: [null, null], [kept]: ["2026-07-11", 2], [other]: ["2026-07-11", 1], [loose]: [null, null] });
  // To no stay: no day either.
  expect((await owner("PUT", `${path}/pois/stay`, { poiIds: [kept], stayId: null })).status).toBe(204);
  expect((await days())[kept]).toEqual([null, null]);
});

test("when a stay's dates change, the POIs planned on a day it no longer has go to no day; the others keep theirs", async () => {
  const { owner, path, stayId, addPoi, days } = await ownerWithStays();
  const [first, last, middle] = [await addPoi(stayId), await addPoi(stayId), await addPoi(stayId)];
  await owner("PUT", `${path}/pois/${first}/day`, { day: "2026-07-05" });
  await owner("PUT", `${path}/pois/${last}/day`, { day: "2026-07-08" });
  await owner("PUT", `${path}/pois/${middle}/day`, { day: "2026-07-07" });

  expect((await owner("PUT", `${path}/stays/${stayId}`, { ...berk, arrivalDate: "2026-07-06", departureDate: "2026-07-07" })).status).toBe(200);
  expect(await days()).toEqual({ [first]: [null, null], [last]: [null, null], [middle]: ["2026-07-07", 1] });
  // A refused change moves nothing.
  expect((await owner("PUT", `${path}/stays/${stayId}`, { ...berk, arrivalDate: "2026-07-09", departureDate: "2026-07-11" })).status).toBe(409);
  expect((await days())[middle]).toEqual(["2026-07-07", 1]);
});

test("for someone else the days do not exist, and without a session nothing answers", async () => {
  const { owner, path, stayId, addPoi, days } = await ownerWithStays();
  const poi = await addPoi(stayId);
  await owner("PUT", `${path}/pois/${poi}/day`, { day: "2026-07-06" });
  const other = await userWithSession("other");
  const requests: [string, unknown][] = [
    [`${path}/pois/${poi}/day`, { day: null }],
    [`${path}/pois/${poi}/day`, { day: "x" }],
    [`${path}/stays/${stayId}/days/2026-07-06`, { poiIds: [poi] }],
    [`${path}/stays/${stayId}/days/2026-07-06`, { poiIds: "x" }],
  ];
  for (const [address, body] of requests) {
    expect(await other("PUT", address, body), address).toEqual(notFound);
    const anonymous = await fetch(url + address, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    expect([anonymous.status, await anonymous.json()]).toEqual([401, { code: "not_authenticated" }]);
  }
  expect(await days()).toEqual({ [poi]: ["2026-07-06", 1] });
});

test("POIs put on the same day at the same moment each get their own place at its end", async () => {
  const { owner, path, stayId, addPoi, days } = await ownerWithStays();
  const pois = [];
  for (let index = 0; index < 6; index++) pois.push(await addPoi(stayId));
  await Promise.all(pois.map((poi) => owner("PUT", `${path}/pois/${poi}/day`, { day: "2026-07-06" })));
  expect(Object.values(await days()).map(([, order]) => order).sort()).toEqual([1, 2, 3, 4, 5, 6]);
}, 20_000);

test("the database itself refuses a day without a stay and a day without a place in it", async () => {
  const { stayId, addPoi } = await ownerWithStays();
  const loose = await addPoi(null);
  const poi = await addPoi(stayId);
  await expect(db.query("update pois set day = '2026-07-06', day_order = 1 where id = $1", [loose])).rejects.toMatchObject({ constraint: "pois_day_with_stay" });
  await expect(db.query("update pois set day = '2026-07-06' where id = $1", [poi])).rejects.toMatchObject({ constraint: "pois_day_with_order" });
});
