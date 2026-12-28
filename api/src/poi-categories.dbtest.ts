import { randomBytes } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import type { ManagedPoiCategory } from "@holiday-planner/shared";
import { Pool } from "pg";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { createApp } from "./app.ts";
import { photoPlace } from "./example-photos.ts";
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
  vi.restoreAllMocks();
});

const request = async (method: string, path: string, body?: unknown, cookie = "") => {
  const response = await fetch(url + path, {
    method,
    headers: { cookie, "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: response.status, body: response.status === 204 ? null : await response.json() };
};

/** A new user, logged in: sends requests with that user's session. */
async function userWithSession(username: string, isAdmin = false) {
  await createUser(db, username, username, "a-test-password");
  await db.query("update users set is_admin = $2 where username = $1", [username, isAdmin]);
  const login = await fetch(`${url}/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ username, password: "a-test-password" }),
  });
  const cookie = (login.headers.get("set-cookie") ?? "").split(";")[0];
  return (method: string, path: string, body?: unknown) => request(method, path, body, cookie);
}
type Send = Awaited<ReturnType<typeof userWithSession>>;

const pool = { names: { nl: "Zwembad", en: "Swimming pool" }, icon: "swimming" };
const theatre = { names: { nl: "Theater", en: "Theatre" }, icon: "theatre" };
const seeded = ["museum", "sight", "town", "nature", "viewpoint", "beach", "activity", "restaurant", "cafe", "winery", "supermarket", "shop", "parking", "other"];
const invalid = (field: string, reason: string) => ({ status: 400, body: { code: "validation_failed", field, reason } });
const refused = (code: string, status = 409) => ({ status, body: { code } });
const taken = (field: string) => ({ status: 409, body: { code: "name_taken", field } });

const list = async (admin: Send) => (await admin("GET", "/poi-categories/details")).body as ManagedPoiCategory[];
const codes = async (admin: Send) => (await list(admin)).map(({ code }) => code);
/** Adds a category and answers its code. */
const add = async (admin: Send, category: object = pool) => {
  const { status, body } = await admin("POST", "/poi-categories", category);
  expect(status).toBe(201);
  return (body as ManagedPoiCategory[]).at(-2)!.code;
};
/** A trip of `user`, and what saves a POI with a category in it. */
async function tripOf(user: Send) {
  const { body } = await user("POST", "/trips", { name: "Zomer", startDate: "2026-07-04", endDate: "2026-07-18", travelMode: "car" });
  const path = `/trips/${body.id}/pois`;
  const poi = (category: string) => ({ place: { name: "Plek", lat: 52.36, lon: 4.9 }, category, source: "search" });
  return {
    tripId: body.id as string,
    save: (category: string, id?: string, more = {}) => user(id ? "PUT" : "POST", id ? `${path}/${id}` : path, { ...poi(category), ...more }),
    remove: (id: string) => user("DELETE", `${path}/${id}`),
  };
}

test("an admin adds a category: it comes before 'other', and everyone gets it with what the pages show", async () => {
  const admin = await userWithSession("boss", true);
  const user = await userWithSession("someone");
  const added = await admin("POST", "/poi-categories", { names: { nl: " Zwembad ", en: "Swimming pool" }, icon: "swimming", photoWords: " indoor pool " });
  expect(added.status).toBe(201);
  const { code } = added.body.at(-2);
  // Nothing of its names: they can change.
  expect(code).toMatch(/^[0-9a-f-]{36}$/);
  expect(added.body.at(-2)).toEqual({ code, ...pool, disabled: false, photoWords: "indoor pool", pois: 0 });
  expect(await list(admin)).toEqual(added.body);
  expect(await codes(admin)).toEqual([...seeded.slice(0, -1), code, "other"]);
  expect((await user("GET", "/poi-categories")).body.at(-2)).toEqual({ code, ...pool, disabled: false });
  const { save } = await tripOf(user);
  expect(await save(code)).toMatchObject({ status: 201, body: { category: code } });
});

test("a refused category is not saved, and says at which field and why", async () => {
  const admin = await userWithSession("boss", true);
  const code = await add(admin);
  const before = await list(admin);
  const names = (nl: unknown, en: unknown) => ({ ...theatre, names: { nl, en } });
  const both: [object, object][] = [
    [names("", "Theatre"), invalid("names.nl", "required")],
    [names("Theater", "  "), invalid("names.en", "required")],
    [names(7, "Theatre"), invalid("names.nl", "required")],
    [{ ...theatre, names: "Theater" }, invalid("names.nl", "required")],
    [{ ...theatre, names: null }, invalid("names.nl", "required")],
    [names("x".repeat(41), "Theatre"), invalid("names.nl", "too_long")],
    [names("Theater", "a\u0000b"), invalid("names.en", "invalid_characters")],
    [names("The\nater", "Theatre"), invalid("names.nl", "invalid_characters")],
    // Capitals and spaces make no other name; a name of the other language does.
    [names(" STRAND ", "Theatre"), taken("names.nl")],
    [names("Theater", "town  OR village"), taken("names.en")],
    [names("Theater", "cafe\u0301"), taken("names.en")],
    [{ ...theatre, icon: "skull" }, invalid("icon", "invalid")],
    [{ ...theatre, icon: ["theatre"] }, invalid("icon", "invalid")],
    [{ ...theatre, photoWords: 7 }, invalid("photoWords", "invalid")],
    [{ ...theatre, photoWords: "x".repeat(41) }, invalid("photoWords", "too_long")],
    [{ ...theatre, photoWords: "a\u0000b" }, invalid("photoWords", "invalid_characters")],
  ];
  for (const [body, answer] of both) {
    expect(await admin("POST", "/poi-categories", body), JSON.stringify(body)).toEqual(answer);
    expect(await admin("PUT", `/poi-categories/${code}`, body), JSON.stringify(body)).toEqual(answer);
  }
  expect(await admin("POST", "/poi-categories", { icon: "theatre" })).toEqual(invalid("names.nl", "required"));
  expect(await admin("POST", "/poi-categories", { names: theatre.names })).toEqual(invalid("icon", "required"));
  expect(await admin("PUT", `/poi-categories/${code}`, { disabled: "yes" })).toEqual(invalid("disabled", "invalid"));
  for (const [method, path] of [["POST", ""], ["PUT", `/${code}`], ["POST", `/${code}/move`]] as const)
    expect(await admin(method, `/poi-categories${path}`, "text")).toEqual(refused("invalid_request", 400));
  for (const direction of [undefined, "left", 1]) expect(await admin("POST", `/poi-categories/${code}/move`, { direction })).toEqual(invalid("direction", "invalid"));
  expect(await list(admin)).toEqual(before);
  // Forty characters are allowed, and Dutch and English may be the same.
  expect((await admin("POST", "/poi-categories", names("x".repeat(40), "x".repeat(40)))).status).toBe(201);
});

test("an admin changes a category: what is left out stays, and it may keep its own names", async () => {
  const admin = await userWithSession("boss", true);
  const { save } = await tripOf(admin);
  expect((await save("beach")).status).toBe(201);
  const change = async (body: object) => {
    const { status, body: all } = await admin("PUT", "/poi-categories/beach", body);
    expect(status).toBe(200);
    expect(all).toEqual(await list(admin));
    return all[5];
  };
  const names = { nl: "Aan zee", en: "BEACH" };
  expect(await change({ names })).toEqual({ code: "beach", names, icon: "beach", disabled: false, photoWords: "beach", pois: 1 });
  expect(await change({ icon: "harbour" })).toMatchObject({ names, icon: "harbour", photoWords: "beach" });
  expect(await change({ photoWords: null })).toMatchObject({ names, icon: "harbour", photoWords: "" });
  expect(await change({})).toMatchObject({ names, icon: "harbour", photoWords: "" });
  expect(await admin("PUT", "/poi-categories/casino", { names: theatre.names })).toEqual(refused("not_found", 404));
});

test("without words of its own a category searches example photos by its English name as it is now; 'other' by none", async () => {
  const admin = await userWithSession("boss", true);
  const { save, tripId } = await tripOf(admin);
  const words = async (category: string) => (await photoPlace(db, "pois", tripId, (await save(category)).body.id))?.words;
  const code = await add(admin);
  expect(await words(code)).toBe("Swimming pool");
  await admin("PUT", `/poi-categories/${code}`, { names: { nl: "Zwembad", en: "Lido" } });
  expect(await words(code)).toBe("Lido");
  await admin("PUT", `/poi-categories/${code}`, { photoWords: "outdoor pool" });
  expect(await words(code)).toBe("outdoor pool");
  expect(await words("other")).toBe("");
});

test("an admin moves a category up and down; at an end it stays, and 'other' is always last", async () => {
  const admin = await userWithSession("boss", true);
  const move = async (code: string, direction: string) => {
    const { status, body } = await admin("POST", `/poi-categories/${code}/move`, { direction });
    expect(status).toBe(200);
    expect(body).toEqual(await list(admin));
    return body.map((category: ManagedPoiCategory) => category.code);
  };
  // Also over the place of one that was removed.
  expect((await admin("DELETE", "/poi-categories/sight")).status).toBe(200);
  const [museum, town, ...rest] = seeded.filter((code) => code !== "sight");
  expect(await move("town", "up")).toEqual([town, museum, ...rest]);
  expect(await move("town", "up")).toEqual([town, museum, ...rest]);
  expect(await move("town", "down")).toEqual([museum, town, ...rest]);
  expect(await move("parking", "down")).toEqual([museum, town, ...rest]);
  expect(await admin("POST", "/poi-categories/casino/move", { direction: "up" })).toEqual(refused("not_found", 404));
});

test("'other' gets another name and icon, and nothing else: it is not disabled, moved or deleted, and has no search words", async () => {
  const admin = await userWithSession("boss", true);
  const names = { nl: "Overig", en: "Something else" };
  expect((await admin("PUT", "/poi-categories/other", { names, icon: "church" })).status).toBe(200);
  const before = await list(admin);
  expect(before.at(-1)).toEqual({ code: "other", names, icon: "church", disabled: false, photoWords: "", pois: 0 });
  expect(await admin("PUT", "/poi-categories/other", { disabled: true })).toEqual(refused("category_fixed"));
  expect(await admin("PUT", "/poi-categories/other", { names: theatre.names, photoWords: "thing" })).toEqual(refused("category_fixed"));
  expect(await admin("POST", "/poi-categories/other/move", { direction: "up" })).toEqual(refused("category_fixed"));
  expect(await admin("DELETE", "/poi-categories/other")).toEqual(refused("category_fixed"));
  expect(await list(admin)).toEqual(before);
});

test("a disabled category is refused for a POI that does not have it; one that has it keeps it, whatever else changes", async () => {
  const admin = await userWithSession("boss", true);
  const user = await userWithSession("someone");
  const { save } = await tripOf(user);
  const inside = (await save("museum")).body;
  const outside = (await save("beach")).body;
  expect((await admin("PUT", "/poi-categories/museum", { disabled: true })).body[0]).toMatchObject({ code: "museum", disabled: true, pois: 1 });
  // Still sent to the pages, for the POIs that have it.
  expect((await user("GET", "/poi-categories")).body[0]).toMatchObject({ code: "museum", disabled: true, names: { nl: "Museum" }, icon: "museum" });
  expect(await save("museum")).toEqual(invalid("category", "invalid"));
  expect(await save("museum", outside.id)).toEqual(invalid("category", "invalid"));
  expect(await save("museum", inside.id, { notes: "Dicht" })).toMatchObject({ status: 200, body: { category: "museum", notes: "Dicht" } });
  // Once it has another one there is no way back, until the category is enabled.
  expect((await save("shop", inside.id)).status).toBe(200);
  expect(await save("museum", inside.id)).toEqual(invalid("category", "invalid"));
  expect((await admin("PUT", "/poi-categories/museum", { disabled: false })).status).toBe(200);
  expect((await save("museum", inside.id)).status).toBe(200);
  // A POI that is not there, whatever its category.
  expect(await save("casino", "999999")).toEqual(refused("not_found", 404));
});

test("a category is deleted only while no POI has it, also when it is disabled; the list says how many have it", async () => {
  const admin = await userWithSession("boss", true);
  const { save, remove } = await tripOf(await userWithSession("someone"));
  const code = await add(admin);
  const [first, second] = [(await save(code)).body.id, (await save(code)).body.id];
  // How many, and nothing of whose they are.
  expect((await list(admin)).at(-2)).toEqual({ code, ...pool, disabled: false, photoWords: "", pois: 2 });
  await admin("PUT", `/poi-categories/${code}`, { disabled: true });
  expect(await admin("DELETE", `/poi-categories/${code}`)).toEqual(refused("category_in_use"));
  for (const id of [first, second]) expect((await remove(id)).status).toBe(204);
  const deleted = await admin("DELETE", `/poi-categories/${code}`);
  expect(deleted.status).toBe(200);
  expect(deleted.body.map((category: ManagedPoiCategory) => category.code)).toEqual(seeded);
  expect(await admin("DELETE", `/poi-categories/${code}`)).toEqual(refused("not_found", 404));
  expect(await save(code)).toEqual(invalid("category", "invalid"));
});

test("only an admin manages the categories: anyone else is refused before anything is looked at", async () => {
  const admin = await userWithSession("boss", true);
  const user = await userWithSession("someone");
  const before = await list(admin);
  const requests: [string, string, unknown?][] = [
    ["GET", "/poi-categories/details"],
    ["POST", "/poi-categories", pool],
    ["POST", "/poi-categories", "text"],
    ["PUT", "/poi-categories/museum", { disabled: true }],
    ["PUT", "/poi-categories/casino", {}],
    ["POST", "/poi-categories/museum/move", { direction: "down" }],
    ["DELETE", "/poi-categories/museum"],
  ];
  for (const [method, path, body] of requests) {
    expect(await user(method, path, body), `${method} ${path}`).toEqual(refused("forbidden", 403));
    expect(await request(method, path, body), `${method} ${path}`).toEqual(refused("not_authenticated", 401));
  }
  expect(await list(admin)).toEqual(before);
  for (const [method, path] of [["GET", "/museum"], ["PUT", ""], ["PUT", "/details/x"], ["DELETE", ""], ["DELETE", "/museum/"], ["PUT", "/museum/move"]] as const)
    expect(await admin(method, `/poi-categories${path}`, method === "GET" ? undefined : {}), `${method} ${path}`).toEqual(refused("not_found", 404));
});

test("admins who change the categories at the same moment lose nothing: every place is taken once and 'other' stays last", async () => {
  const [first, second] = [await userWithSession("boss", true), await userWithSession("chief", true)];
  const answers = await Promise.all(
    Array.from({ length: 24 }, (_, index) => {
      const admin = index % 2 ? first : second;
      if (index % 4 === 0) return admin("POST", "/poi-categories", { ...pool, names: { nl: `Nieuw ${index}`, en: `New ${index}` } });
      if (index % 4 === 1) return admin("POST", "/poi-categories/beach/move", { direction: "up" });
      if (index % 4 === 2) return admin("POST", "/poi-categories/shop/move", { direction: "down" });
      return admin("PUT", "/poi-categories/town", { names: { nl: `Stad ${index}`, en: `Town ${index}` } });
    }),
  );
  expect(new Set(answers.map(({ status }) => status))).toEqual(new Set([200, 201]));
  const after = await codes(first);
  expect(after).toHaveLength(20);
  expect(new Set(after).size).toBe(20);
  expect(after.at(-1)).toBe("other");
  // Up six times from the sixth place.
  expect(after[0]).toBe("beach");
  // The same name twice: one of them is refused.
  const twins = await Promise.all([first, second].map((admin) => admin("POST", "/poi-categories", pool)));
  expect(twins.map(({ status }) => status).sort()).toEqual([201, 409]);
}, 20_000);

test("a POI saved while its category is disabled or deleted waits for that, and is then refused", async () => {
  const { save } = await tripOf(await userWithSession("someone"));
  const { id } = (await save("beach")).body;
  const changes = [
    ["museum", undefined, "update poi_categories set disabled = true where code = 'museum'"],
    ["sight", id, "update poi_categories set disabled = true where code = 'sight'"],
    ["town", undefined, "delete from poi_categories where code = 'town'"],
    ["nature", id, "delete from poi_categories where code = 'nature'"],
  ] as const;
  for (const [category, poiId, change] of changes) {
    const other = await db.connect();
    try {
      await other.query("begin");
      await other.query(change);
      const saving = save(category, poiId);
      // Only once it really waits for the other change.
      await vi.waitFor(async () => {
        const { rowCount } = await db.query("select from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'");
        expect(rowCount).toBe(1);
      }, 5000);
      await other.query("commit");
      expect(await saving, change).toEqual(invalid("category", "invalid"));
    } finally {
      other.release();
    }
  }
}, 20_000);

test("a category that a POI got after the POIs were counted is not deleted: the delete waits for that POI", async () => {
  const admin = await userWithSession("boss", true);
  const { tripId } = await tripOf(admin);
  const code = await add(admin);
  const other = await db.connect();
  try {
    await other.query("begin");
    await other.query("insert into pois (trip_id, name, lat, lon, category, source) values ($1, 'Plek', 52.36, 4.9, $2, 'search')", [tripId, code]);
    // The count does not have the POI, which is not committed yet.
    expect((await list(admin)).at(-2)).toMatchObject({ code, pois: 0 });
    const deleting = admin("DELETE", `/poi-categories/${code}`);
    await vi.waitFor(async () => {
      const { rowCount } = await db.query("select from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'");
      expect(rowCount).toBe(1);
    }, 5000);
    await other.query("commit");
    expect(await deleting).toEqual(refused("category_in_use"));
  } finally {
    other.release();
  }
  expect((await list(admin)).at(-2)).toMatchObject({ code, pois: 1 });
}, 20_000);

test("a category deleted while a POI gets it: whichever comes first, no POI is left without its category", async () => {
  const admin = await userWithSession("boss", true);
  const { save, remove } = await tripOf(await userWithSession("someone"));
  for (let round = 0; round < 10; round++) {
    const code = await add(admin);
    const [deleted, ...saved] = await Promise.all([admin("DELETE", `/poi-categories/${code}`), save(code), save(code)]);
    const found = (await list(admin)).find((category) => category.code === code);
    expect(saved.filter(({ status }) => status === 201)).toHaveLength(found?.pois ?? 0);
    expect(deleted).toEqual(found ? refused("category_in_use") : { status: 200, body: expect.any(Array) });
    for (const { status, body } of saved) if (status === 201) await remove(body.id);
    if (found) expect((await admin("DELETE", `/poi-categories/${code}`)).status).toBe(200);
  }
}, 20_000);
