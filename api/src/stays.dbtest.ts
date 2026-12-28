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
const stay = (arrivalDate: string, departureDate: string, name = "De Berk") => ({
  type: "camping",
  place: { name, lat: 52.36, lon: 4.8852, osm: null, address: null, mapsQuery: null },
  arrivalDate,
  departureDate,
});

/** What the API answers for the stay `id` with this in it: its one option has its type and place, and `facts` or none. */
const answer = (id: string, sent: Omit<ReturnType<typeof stay>, "place"> & { place: object }, facts: object = {}) => ({
  id,
  ...sent,
  options: [{ id: expect.any(String), chosen: true, type: sent.type, place: sent.place, priceCents: null, notes: null, url: null, availability: null, ...facts }],
});

/** Stays as the list gives them: with the picture stored for each, none in these tests. */
const listed = (...stays: object[]) => stays.map((each) => ({ ...each, picture: null }));

/** The owner's session and the address of a new trip of theirs. */
async function ownerWithTrip() {
  const owner = await userWithSession("owner");
  return { owner, path: `/trips/${(await owner("POST", "/trips", summer)).body.id}` };
}

test("a trip starts without stays; stays are added, and listed by arrival date whatever the order they were added in", async () => {
  const { owner, path } = await ownerWithTrip();
  expect(await owner("GET", `${path}/stays`)).toEqual({ status: 200, body: [] });

  const later = await owner("POST", `${path}/stays`, stay("2026-07-10", "2026-07-14", "  Later "));
  expect(later).toEqual({ status: 201, body: answer(later.body.id, stay("2026-07-10", "2026-07-14", "Later")) });
  const earlier = await owner("POST", `${path}/stays`, { ...stay("2026-07-05", "2026-07-10", "Earlier"), type: "bnb" });
  expect(earlier.status).toBe(201);

  expect((await owner("GET", `${path}/stays`)).body).toEqual(listed(earlier.body, later.body));
  // Moved to the end of the trip, the earlier one is listed last.
  const moved = await owner("PUT", `${path}/stays/${earlier.body.id}`, { ...stay("2026-07-14", "2026-07-18", "Earlier"), type: "hotel" });
  expect(moved).toEqual({ status: 200, body: answer(earlier.body.id, { ...stay("2026-07-14", "2026-07-18", "Earlier"), type: "hotel" }) });
  expect((await owner("GET", `${path}/stays`)).body).toEqual(listed(later.body, moved.body));

  expect(await owner("DELETE", `${path}/stays/${later.body.id}`)).toEqual({ status: 204, body: null });
  expect((await owner("GET", `${path}/stays`)).body).toEqual(listed(moved.body));
  expect(await owner("DELETE", `${path}/stays/${later.body.id}`)).toEqual({ status: 404, body: { code: "not_found" } });
});

test("a stay keeps its address and its text for Google Maps through a save, and loses them when changed without them", async () => {
  const { owner, path } = await ownerWithTrip();
  const plain = stay("2026-07-05", "2026-07-08");
  const found = { ...plain, place: { ...plain.place, osm: { type: "N", id: 1000000001 }, address: `Dorpsstraat 1, 't Zand`, mapsQuery: `Camping "De Berk" & zo, Dorpsstraat 1, 't Zand` } };
  const added = await owner("POST", `${path}/stays`, found);
  expect(added).toEqual({ status: 201, body: answer(added.body.id, found) });
  expect((await owner("GET", `${path}/stays`)).body).toEqual(listed(answer(added.body.id, found)));
  const address = `${path}/stays/${added.body.id}`;
  expect(await owner("PUT", address, { ...found, place: { ...found.place, osm: null } })).toEqual({ status: 400, body: { code: "validation_failed", field: "mapsQuery", reason: "invalid" } });
  expect(await owner("PUT", address, plain)).toEqual({ status: 200, body: answer(added.body.id, plain) });
  await expect(db.query("update stay_options set maps_query = 'x'")).rejects.toMatchObject({ constraint: "stay_options_maps_query_found" });
});

test("the price, note, website and availability are kept with the stay's option, and a change without them empties them", async () => {
  const { owner, path } = await ownerWithTrip();
  const sent = stay("2026-07-05", "2026-07-08");
  const facts = { priceCents: 9_999_999, notes: "Pitch 12\nCall first", url: "https://example.com/book", availability: "asked" };
  const added = await owner("POST", `${path}/stays`, { ...sent, ...facts });
  expect(added).toEqual({ status: 201, body: answer(added.body.id, sent, facts) });
  expect((await owner("GET", `${path}/stays`)).body).toEqual(listed(added.body));
  const address = `${path}/stays/${added.body.id}`;
  const free = { priceCents: 0, notes: null, url: null, availability: "full" };
  const changed = await owner("PUT", address, { ...sent, ...free });
  expect(changed).toEqual({ status: 200, body: answer(added.body.id, sent, free) });
  // The same option, not a new one.
  expect(changed.body.options[0].id).toBe(added.body.options[0].id);
  expect(await owner("PUT", address, sent)).toEqual({ status: 200, body: answer(added.body.id, sent) });
  await expect(db.query("update stay_options set price_cents = -1")).rejects.toMatchObject({ constraint: "stay_options_price_in_range" });
});

test("a listed stay says which picture is stored for it: its place's own, else an example photo, else none", async () => {
  const { owner, path } = await ownerWithTrip();
  const atPlace = (name: string, id: number) => ({ ...stay("2026-07-04", "2026-07-05", name), place: { name, lat: 52.36, lon: 4.8852, osm: { type: "W", id }, address: null, mapsQuery: null } });
  const both = await owner("POST", `${path}/stays`, atPlace("Both", 1));
  const example = await owner("POST", `${path}/stays`, { ...atPlace("Example", 2), arrivalDate: "2026-07-05", departureDate: "2026-07-06" });
  const detailsOnly = await owner("POST", `${path}/stays`, { ...atPlace("Details only", 3), arrivalDate: "2026-07-06", departureDate: "2026-07-07" });
  const none = await owner("POST", `${path}/stays`, stay("2026-07-07", "2026-07-08", "None"));
  // What a view of the places stored: a picture for the first, details without one for the third.
  const picture = JSON.stringify({ file: "a.jpg", type: "image/jpeg", author: "A", licence: "CC0", licenceUrl: null, page: null });
  await db.query("insert into place_details (osm_type, osm_id, picture) values ('W', 1, $1), ('W', 3, null)", [picture]);
  await db.query("insert into example_photos (option_id, file, type, photographer, page, pixabay_id) select chosen_option_id, 'x.jpg', 'image/jpeg', 'B', null, 1 from stays where id in ($1, $2)", [
    both.body.id,
    example.body.id,
  ]);
  // No gateway to the outside is given to the app: the answer is what is stored.
  const answered = (await owner("GET", `${path}/stays`)).body as { id: string; picture: unknown }[];
  expect(answered.map(({ id, picture }) => ({ id, picture }))).toEqual([
    { id: both.body.id, picture: "place" },
    { id: example.body.id, picture: "example" },
    { id: detailsOnly.body.id, picture: null },
    { id: none.body.id, picture: null },
  ]);
});

test.each(["Asia/Tokyo", "America/New_York"])(
  "a stay's dates come back as the calendar dates that were sent, with the API in %s",
  async (timeZone) => {
    vi.stubEnv("TZ", timeZone);
    const { owner, path } = await ownerWithTrip();
    const dates = { arrivalDate: "2026-07-04", departureDate: "2026-07-18" };
    expect(await owner("POST", `${path}/stays`, stay("2026-07-04", "2026-07-18"))).toMatchObject({ status: 201, body: dates });
    expect((await owner("GET", `${path}/stays`)).body).toMatchObject([dates]);
    const stored = await db.query("select pg_typeof(arrival_date)::text as type, departure_date::text as day from stays");
    expect(stored.rows).toEqual([{ type: "date", day: "2026-07-18" }]);
  },
);

test("a stay needs a type, a place and two real dates with at least one night between them", async () => {
  const { owner, path } = await ownerWithTrip();
  const good = stay("2026-07-05", "2026-07-06");
  const invalid = (field: string, reason: string) => ({ status: 400, body: { code: "validation_failed", field, reason } });
  const refused: [unknown, unknown][] = [
    ["De Berk", { status: 400, body: { code: "invalid_request" } }],
    [{ ...good, type: undefined }, invalid("type", "required")],
    [{ ...good, type: "tent" }, invalid("type", "invalid")],
    [{ ...good, type: "b&b" }, invalid("type", "invalid")],
    [{ ...good, place: undefined }, { status: 400, body: { code: "invalid_coordinates" } }],
    [{ ...good, place: "De Berk" }, { status: 400, body: { code: "invalid_coordinates" } }],
    [{ ...good, place: { ...good.place, lat: 91 } }, { status: 400, body: { code: "invalid_coordinates" } }],
    [{ ...good, place: { ...good.place, name: " " } }, invalid("name", "required")],
    [{ ...good, arrivalDate: undefined }, invalid("arrivalDate", "required")],
    [{ ...good, arrivalDate: "2026-02-30" }, invalid("arrivalDate", "invalid")],
    [{ ...good, departureDate: "" }, invalid("departureDate", "required")],
    [{ ...good, departureDate: "2026-07-06T10:00:00Z" }, invalid("departureDate", "invalid")],
    [{ ...good, departureDate: "2026-07-05" }, invalid("departureDate", "not_after_arrival")],
    [{ ...good, departureDate: "2026-07-04" }, invalid("departureDate", "not_after_arrival")],
  ];
  const { id } = (await owner("POST", `${path}/stays`, stay("2026-07-10", "2026-07-12"))).body;
  for (const [body, refusal] of refused) {
    expect(await owner("POST", `${path}/stays`, body)).toEqual(refusal);
    expect(await owner("PUT", `${path}/stays/${id}`, body)).toEqual(refusal);
  }
  expect((await owner("GET", `${path}/stays`)).body).toEqual(listed(answer(id, stay("2026-07-10", "2026-07-12"))));
  // One night is enough.
  expect((await owner("POST", `${path}/stays`, good)).status).toBe(201);
});

test("a stay outside the trip dates or overlapping another stay is refused; touching another stay and gaps are fine", async () => {
  const { owner, path } = await ownerWithTrip();
  const outside = { status: 409, body: { code: "stay_outside_trip" } };
  const overlaps = { status: 409, body: { code: "stay_overlaps" } };
  expect(await owner("POST", `${path}/stays`, stay("2026-07-03", "2026-07-06"))).toEqual(outside);
  expect(await owner("POST", `${path}/stays`, stay("2026-07-17", "2026-07-19"))).toEqual(outside);

  const middle = (await owner("POST", `${path}/stays`, stay("2026-07-08", "2026-07-12"))).body;
  expect(await owner("POST", `${path}/stays`, stay("2026-07-11", "2026-07-13"))).toEqual(overlaps);
  expect(await owner("POST", `${path}/stays`, stay("2026-07-04", "2026-07-09"))).toEqual(overlaps);
  expect(await owner("POST", `${path}/stays`, stay("2026-07-09", "2026-07-10"))).toEqual(overlaps);
  expect((await owner("GET", `${path}/stays`)).body).toEqual(listed(middle));

  // From the trip's first day until the day the other arrives, and after a gap until the trip's last day.
  const first = await owner("POST", `${path}/stays`, stay("2026-07-04", "2026-07-08"));
  const last = await owner("POST", `${path}/stays`, stay("2026-07-14", "2026-07-18"));
  expect([first.status, last.status]).toEqual([201, 201]);

  // A change is held to the same rules, and a stay never overlaps itself.
  const lastPath = `${path}/stays/${last.body.id}`;
  expect(await owner("PUT", lastPath, { ...stay("2026-07-14", "2026-07-18"), type: "hotel" })).toMatchObject({ status: 200 });
  expect(await owner("PUT", lastPath, stay("2026-07-15", "2026-07-17"))).toMatchObject({ status: 200 });
  expect(await owner("PUT", lastPath, stay("2026-07-11", "2026-07-17"))).toEqual(overlaps);
  expect(await owner("PUT", lastPath, stay("2026-07-15", "2026-07-19"))).toEqual(outside);
  // Arriving on the day the other departs.
  expect(await owner("PUT", lastPath, stay("2026-07-12", "2026-07-17"))).toMatchObject({ status: 200 });
  expect((await owner("GET", `${path}/stays`)).body.map((each: { arrivalDate: string }) => each.arrivalDate)).toEqual([
    "2026-07-04",
    "2026-07-08",
    "2026-07-12",
  ]);
});

test("the trip dates cannot be changed so that a stay falls outside them", async () => {
  const { owner, path } = await ownerWithTrip();
  await owner("POST", `${path}/stays`, stay("2026-07-06", "2026-07-08"));
  await owner("POST", `${path}/stays`, stay("2026-07-10", "2026-07-16"));
  const refused = { status: 409, body: { code: "stays_outside_trip" } };
  expect(await owner("PUT", path, { ...summer, startDate: "2026-07-07" })).toEqual(refused);
  expect(await owner("PUT", path, { ...summer, endDate: "2026-07-15" })).toEqual(refused);
  expect(await owner("PUT", path, { ...summer, name: "Herfst", startDate: "2026-09-01", endDate: "2026-09-30" })).toEqual(refused);
  expect((await owner("GET", path)).body).toMatchObject(summer);
  // Exactly around the stays is allowed, and so is any other change.
  const tight = { ...summer, name: "Krap", startDate: "2026-07-06", endDate: "2026-07-16" };
  expect(await owner("PUT", path, tight)).toMatchObject({ status: 200, body: tight });
});

test("a stay belongs to the trip in the address: through another trip it does not exist", async () => {
  const { owner, path } = await ownerWithTrip();
  const otherPath = `/trips/${(await owner("POST", "/trips", summer)).body.id}`;
  const { id } = (await owner("POST", `${path}/stays`, stay("2026-07-06", "2026-07-08"))).body;
  const notFound = { status: 404, body: { code: "not_found" } };
  expect(await owner("PUT", `${otherPath}/stays/${id}`, stay("2026-07-10", "2026-07-12"))).toEqual(notFound);
  expect(await owner("DELETE", `${otherPath}/stays/${id}`)).toEqual(notFound);
  expect(await owner("PUT", `${path}/stays/0${id}`, stay("2026-07-10", "2026-07-12"))).toEqual(notFound);
  expect(await owner("PUT", `${path}/stays/999999`, stay("2026-07-10", "2026-07-12"))).toEqual(notFound);
  // Not found comes first: dates that would be refused say nothing about a stay that is not there.
  expect(await owner("PUT", `${path}/stays/999999`, stay("2026-07-06", "2026-07-08"))).toEqual(notFound);
  expect(await owner("PUT", `${otherPath}/stays/${id}`, stay("2026-06-01", "2026-06-02"))).toEqual(notFound);
  expect(await owner("POST", `${path}/stays/${id}`, stay("2026-07-10", "2026-07-12"))).toEqual(notFound);
  expect(await owner("GET", `${path}/stays/`)).toEqual(notFound);
  expect((await owner("GET", `${path}/stays`)).body).toEqual(listed(answer(id, stay("2026-07-06", "2026-07-08"))));
  expect((await owner("GET", `${otherPath}/stays`)).body).toEqual([]);
});

test("for someone else the trip's stays do not exist, whatever they send, and without a session nothing answers", async () => {
  const { owner, path } = await ownerWithTrip();
  const other = await userWithSession("other");
  const { id } = (await owner("POST", `${path}/stays`, stay("2026-07-06", "2026-07-08"))).body;
  const notFound = { status: 404, body: { code: "not_found" } };
  expect(await other("GET", `${path}/stays`)).toEqual(notFound);
  expect(await other("POST", `${path}/stays`, stay("2026-07-10", "2026-07-12"))).toEqual(notFound);
  // The same answer for a body that the owner would be refused: nothing is learnt from it.
  expect(await other("POST", `${path}/stays`, { type: "tent" })).toEqual(notFound);
  expect(await other("PUT", `${path}/stays/${id}`, stay("2026-07-10", "2026-07-12"))).toEqual(notFound);
  expect(await other("DELETE", `${path}/stays/${id}`)).toEqual(notFound);
  for (const [method, address] of [["GET", `${path}/stays`], ["POST", `${path}/stays`], ["PUT", `${path}/stays/${id}`], ["DELETE", `${path}/stays/${id}`]]) {
    const anonymous = await fetch(url + address, { method, headers: { "content-type": "application/json" }, body: method === "GET" ? undefined : "{}" });
    expect([anonymous.status, await anonymous.json()]).toEqual([401, { code: "not_authenticated" }]);
  }
  expect((await owner("GET", `${path}/stays`)).body).toEqual(listed(answer(id, stay("2026-07-06", "2026-07-08"))));
});

test("deleting a trip removes its stays, and leaves those of other trips", async () => {
  const { owner, path } = await ownerWithTrip();
  const otherPath = `/trips/${(await owner("POST", "/trips", summer)).body.id}`;
  await owner("POST", `${path}/stays`, stay("2026-07-06", "2026-07-08"));
  await owner("POST", `${path}/stays`, stay("2026-07-10", "2026-07-12"));
  const kept = (await owner("POST", `${otherPath}/stays`, stay("2026-07-06", "2026-07-08"))).body;
  expect((await db.query("select 1 from stays")).rows).toHaveLength(3);
  expect(await owner("DELETE", path)).toEqual({ status: 204, body: null });
  expect((await db.query("select id::text from stays")).rows).toEqual([{ id: kept.id }]);
  expect(await owner("GET", `${path}/stays`)).toEqual({ status: 404, body: { code: "not_found" } });
});

test("the database itself refuses a stay without a night, one that is not on earth, and two that share a night in one trip", async () => {
  const { owner, path } = await ownerWithTrip();
  await owner("POST", "/trips", summer);
  const insert = (trip: number, arrivalDate: string, departureDate: string, lat = 52.36) =>
    db.query(
      `with stay as (insert into stays (trip_id, arrival_date, departure_date)
         select id, $3, $4 from trips order by id offset $1 limit 1 returning id, chosen_option_id)
       insert into stay_options (id, stay_id, type, name, lat, lon) select chosen_option_id, id, 'hotel', 'De Berk', $2, 4.8852 from stay`,
      [trip, lat, arrivalDate, departureDate],
    );
  await expect(insert(0, "2026-07-06", "2026-07-06")).rejects.toThrow("stays_at_least_one_night");
  await expect(insert(0, "2026-07-06", "2026-07-08", 90.5)).rejects.toThrow("stay_options_on_earth");
  await insert(0, "2026-07-06", "2026-07-08");
  await expect(insert(0, "2026-07-07", "2026-07-09")).rejects.toThrow("stays_no_overlap");
  await expect(insert(0, "2026-07-05", "2026-07-07")).rejects.toThrow("stays_no_overlap");
  // Touching is fine, and so are the same nights in another trip.
  await insert(0, "2026-07-08", "2026-07-10");
  await insert(0, "2026-07-04", "2026-07-06");
  await insert(1, "2026-07-06", "2026-07-08");
  expect((await owner("GET", `${path}/stays`)).body).toHaveLength(3);
});

test("of stays for the same nights sent at the same moment, one is saved", async () => {
  const { owner, path } = await ownerWithTrip();
  const answers = await Promise.all(
    Array.from({ length: 8 }, (_, index) => owner("POST", `${path}/stays`, stay("2026-07-06", "2026-07-10", `Stay ${index}`))),
  );
  expect(answers.map((answer) => answer.status).sort()).toEqual([201, ...Array(7).fill(409)]);
  expect(answers.filter((answer) => answer.status === 409).map((answer) => answer.body.code)).toEqual(Array(7).fill("stay_overlaps"));
  expect((await owner("GET", `${path}/stays`)).body).toHaveLength(1);
  // Longer than the usual 5 s: the test makes a user and logs in, which is two argon2id hashes of
  // 19 MiB each, next to the other test files doing the same. Idle that takes 0.2 s, on a busy
  // machine it was measured at 2 s, and once it passed 5 s. Nothing here waits on a lock for long.
}, 20_000);

test("a stay and a change of the trip dates that excludes it, sent at the same moment: one of the two is refused", async () => {
  const { owner, path } = await ownerWithTrip();
  for (let round = 0; round < 10; round++) {
    const [added, shortened] = await Promise.all([
      owner("POST", `${path}/stays`, stay("2026-07-14", "2026-07-18")),
      owner("PUT", path, { ...summer, endDate: "2026-07-12" }),
    ]);
    // Never both: that would leave a stay outside its trip.
    expect([[201, 409], [409, 200]]).toContainEqual([added.status, shortened.status]);
    expect((added.status === 201 ? shortened : added).body.code).toBe(added.status === 201 ? "stays_outside_trip" : "stay_outside_trip");
    // Back to the start for the next round.
    if (added.status === 201) await owner("DELETE", `${path}/stays/${added.body.id}`);
    else await owner("PUT", path, summer);
  }
});
