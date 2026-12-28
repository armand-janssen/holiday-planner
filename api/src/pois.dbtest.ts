import { randomBytes } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { POI_ICONS } from "@holiday-planner/shared";
import { Pool } from "pg";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { createApp } from "./app.ts";
import { migrate } from "./migrate.ts";
import { assignPois, savePoi } from "./pois.ts";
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
const museum = { place: { name: "Rijksmuseum", lat: 52.36, lon: 4.8852, osm: { type: "W", id: 29989787 }, address: "Museumstraat 1, 1071 XX Amsterdam", mapsQuery: `Rijks & "zo" #1, Museumstraat 1, 1071 XX Amsterdam` }, category: "museum", url: "https://www.rijksmuseum.nl/nl", notes: "Nachtwacht.\nOp maandag rustig.", source: "search", stayId: null, day: null, dayOrder: null };
const parking = { place: { name: "P+R", lat: 52.3, lon: 4.9, osm: null, address: null, mapsQuery: null }, category: "parking", url: null, notes: null, source: "map-click", stayId: null, day: null, dayOrder: null };
const notFound = { status: 404, body: { code: "not_found" } };

/** The owner's session and the address of a new trip of theirs. */
async function ownerWithTrip() {
  const owner = await userWithSession("owner");
  return { owner, path: `/trips/${(await owner("POST", "/trips", summer)).body.id}` };
}

test("a trip starts without POIs; POIs are added, listed in the order they were added, changed and deleted", async () => {
  const { owner, path } = await ownerWithTrip();
  expect(await owner("GET", `${path}/pois`)).toEqual({ status: 200, body: [] });

  const first = await owner("POST", `${path}/pois`, { ...museum, place: { ...museum.place, name: " Rijksmuseum " }, url: ` ${museum.url} ` });
  expect(first).toEqual({ status: 201, body: { id: first.body.id, ...museum } });
  // Without url, notes and stay.
  const second = await owner("POST", `${path}/pois`, { place: parking.place, category: "parking", source: "map-click" });
  expect(second).toEqual({ status: 201, body: { id: second.body.id, ...parking } });
  expect((await owner("GET", `${path}/pois`)).body).toEqual([first.body, second.body]);

  // A change replaces everything, also the location (a dragged marker) and what is left out.
  const moved = { ...parking, place: { name: "Uitzicht", lat: 46.5, lon: 8.1, osm: null, address: null, mapsQuery: null }, category: "viewpoint", notes: "<b>mooi</b>", source: "coordinates" };
  expect(await owner("PUT", `${path}/pois/${first.body.id}`, moved)).toEqual({ status: 200, body: { id: first.body.id, ...moved } });
  expect((await owner("GET", `${path}/pois`)).body).toEqual([{ id: first.body.id, ...moved }, second.body]);

  expect(await owner("DELETE", `${path}/pois/${first.body.id}`)).toEqual({ status: 204, body: null });
  expect(await owner("DELETE", `${path}/pois/${first.body.id}`)).toEqual(notFound);
  expect(await owner("PUT", `${path}/pois/${first.body.id}`, museum)).toEqual(notFound);
  expect((await owner("GET", `${path}/pois`)).body).toEqual([second.body]);
});

test("a refused POI is not saved: body, category, coordinates, name, url, notes, stay and source", async () => {
  const { owner, path } = await ownerWithTrip();
  const { id } = (await owner("POST", `${path}/pois`, museum)).body;
  const invalid = (field: string, reason: string) => ({ status: 400, body: { code: "validation_failed", field, reason } });
  const refused: [unknown, unknown][] = [
    ["Rijksmuseum", { status: 400, body: { code: "invalid_request" } }],
    [{ ...museum, category: "casino" }, invalid("category", "invalid")],
    [{ ...museum, category: "a\u0000b" }, invalid("category", "invalid")],
    [{ ...museum, place: undefined }, { status: 400, body: { code: "invalid_coordinates" } }],
    [{ ...museum, place: { ...museum.place, lon: 181 } }, { status: 400, body: { code: "invalid_coordinates" } }],
    [{ ...museum, place: { ...museum.place, name: "" } }, invalid("name", "required")],
    [{ ...museum, place: { ...museum.place, address: "x".repeat(201) } }, invalid("address", "too_long")],
    [{ ...museum, place: { ...museum.place, address: "a\u0000b" } }, invalid("address", "invalid_characters")],
    [{ ...museum, place: { ...museum.place, mapsQuery: "x".repeat(201) } }, invalid("mapsQuery", "too_long")],
    [{ ...museum, place: { ...museum.place, osm: null } }, invalid("mapsQuery", "invalid")],
    [{ ...museum, url: "javascript:alert(1)" }, invalid("url", "invalid")],
    [{ ...museum, url: "data:text/html,x" }, invalid("url", "invalid")],
    [{ ...museum, url: "//example.com" }, invalid("url", "invalid")],
    [{ ...museum, url: "museum.html" }, invalid("url", "invalid")],
    [{ ...museum, url: `https://example.com/${"x".repeat(481)}` }, invalid("url", "too_long")],
    [{ ...museum, notes: "n".repeat(2001) }, invalid("notes", "too_long")],
    [{ ...museum, stayId: "x" }, invalid("stayId", "invalid")],
    // No such stay anywhere.
    [{ ...museum, stayId: "999999" }, invalid("stayId", "invalid")],
    [{ ...museum, source: "drag" }, invalid("source", "invalid")],
  ];
  for (const [body, refusal] of refused) {
    expect(await owner("POST", `${path}/pois`, body)).toEqual(refusal);
    expect(await owner("PUT", `${path}/pois/${id}`, body)).toEqual(refusal);
  }
  expect((await owner("GET", `${path}/pois`)).body).toEqual([{ id, ...museum }]);
});

const categories = [
  ["museum", "Museum", "Museum"],
  ["sight", "Bezienswaardigheid", "Sight"],
  ["town", "Stad of dorp", "Town or village"],
  ["nature", "Natuur", "Nature"],
  ["viewpoint", "Uitzichtpunt", "Viewpoint"],
  ["beach", "Strand", "Beach"],
  ["activity", "Activiteit", "Activity"],
  ["restaurant", "Restaurant", "Restaurant"],
  ["cafe", "Café", "Café"],
  ["winery", "Wijnhuis", "Winery"],
  ["supermarket", "Supermarkt", "Supermarket"],
  ["shop", "Winkel", "Shop"],
  ["parking", "Parkeerplaats", "Parking"],
  ["other", "Anders", "Other"],
] as const;

test("whoever is logged in gets the categories in their order, 'other' last, and nobody else does", async () => {
  const user = await userWithSession("someone");
  const { status, body } = await user("GET", "/poi-categories");
  expect(status).toBe(200);
  // Without a trip; each with an icon of its own, and nothing the pages do not show.
  expect(body).toEqual(categories.map(([code, nl, en]) => ({ code, names: { nl, en }, icon: expect.any(String), disabled: false })));
  const icons = body.map(({ icon }: { icon: string }) => icon);
  expect(new Set(icons).size).toBe(14);
  for (const icon of icons) expect(POI_ICONS).toContain(icon);
  const anonymous = await fetch(`${url}/poi-categories`);
  expect([anonymous.status, await anonymous.json()]).toEqual([401, { code: "not_authenticated" }]);
});

test("a POI can get every category, when it is added and when it is changed", async () => {
  const { owner, path } = await ownerWithTrip();
  const { id } = (await owner("POST", `${path}/pois`, museum)).body;
  for (const [category] of categories) {
    expect(await owner("POST", `${path}/pois`, { ...parking, category })).toMatchObject({ status: 201, body: { category } });
    expect(await owner("PUT", `${path}/pois/${id}`, { ...museum, category })).toEqual({ status: 200, body: { id, ...museum, category } });
  }
});

test("a POI saved before places had an address has none and no text for Google Maps, and gets both when it is changed", async () => {
  const { owner, path } = await ownerWithTrip();
  // As the version before wrote it.
  const { rows } = await db.query(
    "insert into pois (trip_id, name, lat, lon, category, source, osm_type, osm_id) values ($1, 'Rijksmuseum', 52.36, 4.8852, 'museum', 'search', 'W', 29989787) returning id::text",
    [path.split("/")[2]],
  );
  const old = { ...museum.place, name: "Rijksmuseum", address: null, mapsQuery: null };
  expect((await owner("GET", `${path}/pois`)).body).toMatchObject([{ id: rows[0].id, place: old }]);
  expect((await owner("PUT", `${path}/pois/${rows[0].id}`, { ...museum, place: old })).body.place).toEqual(old);
  expect((await owner("PUT", `${path}/pois/${rows[0].id}`, museum)).body.place).toEqual(museum.place);
  // The database itself keeps the text with the object it was found as.
  await expect(db.query("update pois set osm_type = null, osm_id = null")).rejects.toMatchObject({ constraint: "pois_maps_query_found" });
});

test("a POI is assigned to a stay of its own trip or to none, and that can be changed; a stay of another trip is refused", async () => {
  const { owner, path } = await ownerWithTrip();
  const otherPath = `/trips/${(await owner("POST", "/trips", summer)).body.id}`;
  const stayId = (await owner("POST", `${path}/stays`, berk)).body.id;
  const laterStayId = (await owner("POST", `${path}/stays`, { ...berk, arrivalDate: "2026-07-10", departureDate: "2026-07-12" })).body.id;
  const otherStayId = (await owner("POST", `${otherPath}/stays`, berk)).body.id;
  const refused = { status: 400, body: { code: "validation_failed", field: "stayId", reason: "invalid" } };

  const added = await owner("POST", `${path}/pois`, { ...museum, stayId });
  expect(added).toEqual({ status: 201, body: { id: added.body.id, ...museum, stayId } });
  const poiPath = `${path}/pois/${added.body.id}`;
  expect((await owner("PUT", poiPath, { ...museum, stayId: laterStayId })).body.stayId).toBe(laterStayId);
  expect((await owner("PUT", poiPath, { ...museum, stayId: null })).body.stayId).toBeNull();
  expect((await owner("PUT", poiPath, { ...museum, stayId })).body.stayId).toBe(stayId);

  // The owner owns both trips: still refused, when adding and when changing.
  expect(await owner("POST", `${path}/pois`, { ...museum, stayId: otherStayId })).toEqual(refused);
  expect(await owner("PUT", poiPath, { ...museum, stayId: otherStayId })).toEqual(refused);
  expect((await owner("GET", `${path}/pois`)).body).toEqual([{ id: added.body.id, ...museum, stayId }]);
  expect((await owner("GET", `${otherPath}/pois`)).body).toEqual([]);
});

test("removing a stay keeps its POIs and makes them unassigned; POIs of other stays stay where they are", async () => {
  const { owner, path } = await ownerWithTrip();
  const stayId = (await owner("POST", `${path}/stays`, berk)).body.id;
  const keptStayId = (await owner("POST", `${path}/stays`, { ...berk, arrivalDate: "2026-07-10", departureDate: "2026-07-12" })).body.id;
  const first = (await owner("POST", `${path}/pois`, { ...museum, stayId })).body;
  const second = (await owner("POST", `${path}/pois`, { ...parking, stayId })).body;
  const elsewhere = (await owner("POST", `${path}/pois`, { ...parking, stayId: keptStayId })).body;

  expect((await owner("DELETE", `${path}/stays/${stayId}`)).status).toBe(204);
  expect((await owner("GET", `${path}/pois`)).body).toEqual([{ ...first, stayId: null }, { ...second, stayId: null }, elsewhere]);
  // Still POIs of this trip.
  expect((await db.query("select count(*)::int as pois from pois where trip_id = $1", [path.split("/")[2]])).rows).toEqual([{ pois: 3 }]);
});

test("a POI belongs to the trip in the address: through another trip it does not exist", async () => {
  const { owner, path } = await ownerWithTrip();
  const otherPath = `/trips/${(await owner("POST", "/trips", summer)).body.id}`;
  const { id } = (await owner("POST", `${path}/pois`, museum)).body;
  expect(await owner("PUT", `${otherPath}/pois/${id}`, parking)).toEqual(notFound);
  expect(await owner("DELETE", `${otherPath}/pois/${id}`)).toEqual(notFound);
  expect((await owner("GET", `${path}/pois`)).body).toEqual([{ id, ...museum }]);
  // An id is written one way, and a single POI has no address to read it from.
  for (const address of [`${path}/pois/0${id}`, `${path}/pois/${id}/`, `${path}/pois/abc`, `${path}/pois/999999`]) {
    expect(await owner("PUT", address, parking)).toEqual(notFound);
    expect(await owner("DELETE", address)).toEqual(notFound);
  }
  expect(await owner("GET", `${path}/pois/${id}`)).toEqual(notFound);
  expect(await owner("POST", `${path}/pois/${id}`, parking)).toEqual(notFound);
  expect((await owner("GET", `${path}/pois`)).body).toEqual([{ id, ...museum }]);
});

test("for someone else the trip's POIs do not exist, whatever they send, and without a session nothing answers", async () => {
  const { owner, path } = await ownerWithTrip();
  const { id } = (await owner("POST", `${path}/pois`, museum)).body;
  const other = await userWithSession("other");
  const requests: [string, string, unknown?][] = [
    ["GET", `${path}/pois`],
    ["POST", `${path}/pois`, parking],
    ["POST", `${path}/pois`, { category: "winery" }],
    ["POST", `${path}/pois`, "not an object"],
    ["PUT", `${path}/pois/${id}`, parking],
    ["PUT", `${path}/pois/${id}`, { url: "javascript:alert(1)" }],
    ["DELETE", `${path}/pois/${id}`],
    ["DELETE", `${path}/pois/999999`],
    ["PUT", `${path}/pois/stay`, { poiIds: [id], stayId: null }],
    ["PUT", `${path}/pois/stay`, { poiIds: "x" }],
  ];
  for (const [method, address, body] of requests) {
    expect(await other(method, address, body), `${method} ${address}`).toEqual(notFound);
    const anonymous = await fetch(url + address, { method, headers: { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
    expect([anonymous.status, await anonymous.json()]).toEqual([401, { code: "not_authenticated" }]);
  }
  expect((await owner("GET", `${path}/pois`)).body).toEqual([{ id, ...museum }]);
});

test("several POIs get one stay, or none, in one request; nothing else of them and no other POI changes", async () => {
  const { owner, path } = await ownerWithTrip();
  const stayId = (await owner("POST", `${path}/stays`, berk)).body.id;
  const laterId = (await owner("POST", `${path}/stays`, { ...berk, arrivalDate: "2026-07-10", departureDate: "2026-07-12" })).body.id;
  const added = [];
  for (const body of [museum, { ...parking, stayId: laterId }, { ...museum, stayId }, parking]) added.push((await owner("POST", `${path}/pois`, body)).body);
  const [first, second, third, other] = added;
  const assign = (poiIds: string[], stay: string | null) => owner("PUT", `${path}/pois/stay`, { poiIds, stayId: stay });

  expect(await assign([third.id, first.id, second.id], stayId)).toEqual({ status: 204, body: null });
  expect((await owner("GET", `${path}/pois`)).body).toEqual([{ ...first, stayId }, { ...second, stayId }, third, other]);
  expect((await assign([second.id, first.id], null)).status).toBe(204);
  expect((await owner("GET", `${path}/pois`)).body).toEqual([first, { ...second, stayId: null }, third, other]);
});

test("when one POI or the stay is not of the trip, or a list is refused, no POI is assigned", async () => {
  const { owner, path } = await ownerWithTrip();
  const otherPath = `/trips/${(await owner("POST", "/trips", summer)).body.id}`;
  const stayId = (await owner("POST", `${path}/stays`, berk)).body.id;
  const otherStayId = (await owner("POST", `${otherPath}/stays`, berk)).body.id;
  const own = (await owner("POST", `${path}/pois`, museum)).body;
  const foreign = (await owner("POST", `${otherPath}/pois`, museum)).body;
  const refused = (field: string, reason: string) => ({ status: 400, body: { code: "validation_failed", field, reason } });
  for (const [body, answer] of [
    [{ poiIds: [own.id, "999999"], stayId }, refused("poiIds", "invalid")],
    [{ poiIds: [own.id, foreign.id], stayId }, refused("poiIds", "invalid")],
    [{ poiIds: [own.id, own.id], stayId }, refused("poiIds", "invalid")],
    [{ poiIds: [], stayId }, refused("poiIds", "required")],
    [{ poiIds: [own.id], stayId: "999999" }, refused("stayId", "invalid")],
    [{ poiIds: [own.id], stayId: otherStayId }, refused("stayId", "invalid")],
    [{ poiIds: [own.id] }, refused("stayId", "required")],
    ["not an object", { status: 400, body: { code: "invalid_request" } }],
  ] as const) {
    expect(await owner("PUT", `${path}/pois/stay`, body), JSON.stringify(body)).toEqual(answer);
  }
  expect(await owner("POST", `${path}/pois/stay`, { poiIds: [own.id], stayId })).toEqual(notFound);
  expect((await owner("GET", `${path}/pois`)).body).toEqual([own]);
  expect((await owner("GET", `${otherPath}/pois`)).body).toEqual([foreign]);
  // The trip deleted after the access check.
  expect(await assignPois(db, "999999", { poiIds: [own.id], stayId: null })).toBe("not_found");
});

test("assigning while the stays are removed at the same moment never fails halfway: all POIs are assigned, or none", async () => {
  const { owner, path } = await ownerWithTrip();
  const tripId = path.split("/")[2];
  const poiIds: string[] = [];
  for (let index = 0; index < 20; index++) poiIds.push((await owner("POST", `${path}/pois`, museum)).body.id);
  for (let round = 0; round < 10; round++) {
    const from = (await owner("POST", `${path}/stays`, berk)).body.id;
    const to = (await owner("POST", `${path}/stays`, { ...berk, arrivalDate: "2026-07-10", departureDate: "2026-07-12" })).body.id;
    // In the other order than they were added: two that lock the POIs in another order must not wait for each other.
    expect(await assignPois(db, tripId, { poiIds: [...poiIds].reverse(), stayId: from })).toBe("assigned");
    const [answer, ...removed] = await Promise.all([
      owner("PUT", `${path}/pois/stay`, { poiIds: [...poiIds].reverse(), stayId: to }),
      owner("DELETE", `${path}/stays/${from}`),
      owner("DELETE", `${path}/stays/${to}`),
    ]);
    expect(removed.map(({ status }) => status)).toEqual([204, 204]);
    expect([204, 400]).toContain(answer.status);
    // Both stays are gone: whichever came first, every POI is there without a stay.
    expect((await owner("GET", `${path}/pois`)).body.map((poi: { stayId: string | null }) => poi.stayId)).toEqual(poiIds.map(() => null));
  }
}, 20_000);

test("assigning waits for a stay or a POI that is being removed, and is then refused with nothing changed", async () => {
  const { owner, path } = await ownerWithTrip();
  const tripId = path.split("/")[2];
  const stayId = (await owner("POST", `${path}/stays`, berk)).body.id;
  const [kept, gone] = [(await owner("POST", `${path}/pois`, museum)).body, (await owner("POST", `${path}/pois`, parking)).body];
  for (const [remove, id, answer] of [["pois", gone.id, "invalid_pois"], ["stays", stayId, "invalid_stay"]] as const) {
    const other = await db.connect();
    try {
      await other.query("begin");
      await other.query(`delete from ${remove} where id = $1`, [id]);
      const assigning = assignPois(db, tripId, { poiIds: remove === "pois" ? [kept.id, gone.id] : [kept.id], stayId });
      await vi.waitFor(async () => expect((await db.query("select 1 from pg_stat_activity where datname = $1 and wait_event_type = 'Lock'", [name])).rowCount).toBe(1));
      await other.query("commit");
      expect(await assigning).toBe(answer);
    } finally {
      other.release();
    }
    expect((await owner("GET", `${path}/pois`)).body[0]).toEqual(kept);
  }
});

test("removing a stay while its POIs are being assigned waits for that, and neither ends in a deadlock", async () => {
  const { owner, path } = await ownerWithTrip();
  const stayId = (await owner("POST", `${path}/stays`, berk)).body.id;
  const poi = (await owner("POST", `${path}/pois`, { ...museum, stayId })).body;
  const waiting = (count: number) =>
    vi.waitFor(async () => expect((await db.query("select 1 from pg_stat_activity where datname = $1 and wait_event_type = 'Lock'", [name])).rowCount).toBe(count));
  const other = await db.connect();
  let answers: Promise<{ status: number }[]>;
  try {
    // The POI is held, so the assignment stops halfway, and the removal starts while it has what it locked first.
    await other.query("begin");
    await other.query("select from pois where id = $1 for update", [poi.id]);
    const assigning = owner("PUT", `${path}/pois/stay`, { poiIds: [poi.id], stayId });
    await waiting(1);
    answers = Promise.all([assigning, owner("DELETE", `${path}/stays/${stayId}`)]);
    await waiting(2);
    await other.query("commit");
  } finally {
    other.release();
  }
  expect((await answers).map(({ status }) => status)).toEqual([204, 204]);
  expect((await owner("GET", `${path}/pois`)).body).toEqual([{ ...poi, stayId: null }]);
  expect((await db.query("select from stay_options")).rowCount).toBe(0);
});

test("deleting a trip removes its POIs and stays, and leaves those of other trips", async () => {
  const { owner, path } = await ownerWithTrip();
  const otherPath = `/trips/${(await owner("POST", "/trips", summer)).body.id}`;
  const stayId = (await owner("POST", `${path}/stays`, berk)).body.id;
  await owner("POST", `${path}/pois`, { ...museum, stayId });
  await owner("POST", `${path}/pois`, parking);
  const kept = (await owner("POST", `${otherPath}/pois`, parking)).body;
  expect((await owner("DELETE", path)).status).toBe(204);
  expect(await owner("GET", `${path}/pois`)).toEqual(notFound);
  expect((await db.query("select id::text from pois")).rows).toEqual([{ id: kept.id }]);
  expect((await owner("GET", `${otherPath}/pois`)).body).toEqual([kept]);
});

test("a POI saved for a trip that is gone (deleted after the access check) is not found, not a failure", async () => {
  const { owner, path } = await ownerWithTrip();
  const input = { ...museum, stayId: null } as Parameters<typeof savePoi>[2];
  expect(await savePoi(db, "999999", input)).toBe("not_found");
  // Also with a stay: the trip that is gone is what counts.
  expect(await savePoi(db, "999999", { ...input, stayId: "1" })).toBe("not_found");
  expect(await savePoi(db, path.split("/")[2], input)).toMatchObject({ place: museum.place });
  expect((await db.query("select count(*)::int as pois from pois")).rows).toEqual([{ pois: 1 }]);
  expect((await owner("GET", `${path}/pois`)).body).toHaveLength(1);
});

test("the database itself refuses a POI at a stay of another trip, one that is not on earth, one without a trip and one of a category that does not exist", async () => {
  const { owner, path } = await ownerWithTrip();
  const tripId = path.split("/")[2];
  const otherTripId = (await owner("POST", "/trips", summer)).body.id;
  const stayId = (await owner("POST", `${path}/stays`, berk)).body.id;
  const insert = (trip: string | null, stay: string | null, lat = 52.36, category = "other") =>
    db.query("insert into pois (trip_id, stay_id, name, lat, lon, category, source) values ($1, $2, 'x', $3, 4.9, $4, 'search')", [trip, stay, lat, category]);
  await expect(insert(otherTripId, stayId)).rejects.toMatchObject({ constraint: "pois_stay_of_same_trip" });
  await expect(insert(tripId, "999999")).rejects.toMatchObject({ constraint: "pois_stay_of_same_trip" });
  await expect(insert(tripId, null, 91)).rejects.toMatchObject({ constraint: "pois_on_earth" });
  await expect(insert(null, null)).rejects.toThrow(/null value/);
  await expect(insert("999999", null)).rejects.toMatchObject({ constraint: "pois_trip_id_fkey" });
  await expect(insert(tripId, null, 52.36, "casino")).rejects.toMatchObject({ constraint: "pois_category_fkey" });
  await insert(tripId, stayId);
  await insert(tripId, null);
  // Nor can a category go while a POI has it.
  await expect(db.query("delete from poi_categories where code = 'other'")).rejects.toMatchObject({ constraint: "pois_category_fkey" });
  // A POI cannot be moved to another trip while it keeps its stay.
  await expect(db.query("update pois set trip_id = $1 where stay_id is not null", [otherTripId])).rejects.toMatchObject({ constraint: "pois_stay_of_same_trip" });
  // Removing the stay empties only the stay: the POI keeps its trip.
  await db.query("delete from stays where id = $1", [stayId]);
  expect((await db.query("select trip_id::text, stay_id from pois")).rows).toEqual([
    { trip_id: tripId, stay_id: null },
    { trip_id: tripId, stay_id: null },
  ]);
});
