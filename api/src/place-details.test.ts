import { mkdtempSync, readdirSync } from "node:fs";
import * as fs from "node:fs/promises";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { OsmRef } from "@holiday-planner/shared";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { createDetailsGateway, detailsSettings, type DetailsCache, type Fetched } from "./place-details.ts";
import { createPictureStore, type PictureStore } from "./pictures.ts";

// Nominatim and Wikidata of the test's own: they answer what the test tells them to and keep what they were asked.
let services: Server;
let base: string;
let asked: IncomingMessage[];
let nominatim: (request: IncomingMessage, response: ServerResponse) => void;
let wikidata: (request: IncomingMessage, response: ServerResponse) => void;
let commons: (request: IncomingMessage, response: ServerResponse) => void;
let media: (request: IncomingMessage, response: ServerResponse) => void;
const json = (body: unknown, status = 200) => (_request: IncomingMessage, response: ServerResponse) =>
  void response.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));

// In the shape the real services answer with, for the Rijksmuseum (checked on 2026-11-27).
const rijksmuseumTags = {
  website: "https://www.rijksmuseum.nl/nl",
  opening_hours: "Mo-Su 09:00-17:00",
  wikidata: "Q190804",
  wikipedia: "nl:Rijksmuseum",
  wheelchair: "yes",
  fee: "yes",
};
const lookup = (extratags: Record<string, unknown>) => [
  { place_id: 1, osm_type: "way", osm_id: 29989787, class: "tourism", type: "museum", display_name: "Rijksmuseum, Amsterdam", extratags },
];
/**
 * Wikidata with one item, as its API answers: wbgetentities gives the descriptions in the languages
 * asked, wbgetclaims the official websites (P856), each `[value, rank]` or a value of normal rank.
 * `id` is the item it is known as: another than the one asked for when that one was merged into it.
 */
const entity =
  (descriptions: Record<string, string>, websites: (unknown | [unknown, string])[] = [], id = "Q190804") =>
  (request: IncomingMessage, response: ServerResponse) => {
    const asking = new URL(request.url!, "http://x").searchParams;
    const languages = asking.get("languages")?.split("|") ?? [];
    const claim = (website: unknown) => {
      const [value, rank] = Array.isArray(website) ? website : [website, "normal"];
      return { rank, mainsnak: { snaktype: "value", property: "P856", datavalue: { value, type: "string" } } };
    };
    json(
      asking.get("action") === "wbgetclaims"
        ? { claims: { P856: websites.map(claim) } }
        : {
            entities: {
              [id]: {
                type: "item",
                id,
                descriptions: Object.fromEntries(
                  Object.entries(descriptions).filter(([language]) => languages.includes(language)).map(([language, value]) => [language, { language, value }]),
                ),
              },
            },
          },
    )(request, response);
  };
const rijksmuseumEntity = entity(
  { nl: "nationaal museum in Amsterdam", en: "national museum in Amsterdam, Netherlands", de: "Museum in Amsterdam" },
  ["https://www.rijksmuseum.nl/en"],
);
const rijksmuseum = { type: "W", id: 29989787 } as const;

beforeEach(async () => {
  asked = [];
  nominatim = json(lookup(rijksmuseumTags));
  wikidata = rijksmuseumEntity;
  commons = commonsAnswer();
  media = sendJpeg;
  services = createServer((request, response) => {
    asked.push(request);
    const handler = { wikidata, commons, media }[request.url?.split("/")[1] ?? ""] ?? nominatim;
    handler(request, response);
  });
  // One address for the server and its requests: listening on all of them, the server can get a
  // port another process holds on 127.0.0.1, and a request may then go to that other process.
  await new Promise<void>((resolve) => services.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${(services.address() as AddressInfo).port}`;
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  services.closeAllConnections();
  services.close();
  vi.restoreAllMocks();
});

/** The gateway, asked by Robin unless the test names who asks. */
const gateway = (settings: Partial<Parameters<typeof createDetailsGateway>[0]> = {}, cache?: DetailsCache) => {
  const created = createDetailsGateway({ nominatimUrl: `${base}/nominatim/`, wikidataUrl: `${base}/wikidata`, wait: async () => {}, ...settings }, cache);
  return { ...created, details: (osm: OsmRef, language: string, refresh = false, user = "robin") => created.details(osm, language, refresh, user) };
};

/** A cache in memory, with what it was given. */
function memoryCache(entries: [string, Fetched, number?][] = []) {
  const kept = new Map(entries.map(([key, fetched, fetchedAt = 0]) => [key, { ...fetched, fetchedAt }]));
  const put = vi.fn(async (osm: { type: string; id: number }, fetched: Fetched, fetchedAt: number) => {
    const before = kept.get(`${osm.type}${osm.id}`)?.picture?.file ?? null;
    kept.set(`${osm.type}${osm.id}`, { ...fetched, fetchedAt });
    return before !== fetched.picture?.file ? before : null;
  });
  const forget = async (osm: { type: string; id: number }, file: string) => {
    if (kept.get(`${osm.type}${osm.id}`)?.picture?.file === file) kept.delete(`${osm.type}${osm.id}`);
  };
  return { get: async (osm: { type: string; id: number }) => kept.get(`${osm.type}${osm.id}`) ?? null, put, forget, removeUnused: async (): Promise<string[]> => [], kept };
}

test("a place with a Wikidata item gets the description in the language asked for, its website and its opening hours", async () => {
  expect(await gateway().details(rijksmuseum, "nl")).toEqual({
    description: "nationaal museum in Amsterdam",
    website: "https://www.rijksmuseum.nl/nl",
    openingHours: "Mo-Su 09:00-17:00",
    picture: null,
  });
  expect(await gateway().details(rijksmuseum, "en")).toMatchObject({ description: "national museum in Amsterdam, Netherlands" });
});

test("the description is in English when there is none in the language asked for, and none when there is neither", async () => {
  wikidata = (entity({ en: "national museum" }));
  expect(await gateway().details(rijksmuseum, "nl")).toMatchObject({ description: "national museum" });
  wikidata = (entity({ fr: "musée national" }));
  expect(await gateway().details(rijksmuseum, "nl")).toMatchObject({ description: null });
});

test("Nominatim is asked for the object with its extra tags, then Wikidata for the item's descriptions in the UI languages", async () => {
  await gateway().details(rijksmuseum, "nl");
  const [first, second] = asked.map((request) => new URL(request.url!, "http://x"));
  expect(first!.pathname).toBe("/nominatim/lookup");
  expect(Object.fromEntries(first!.searchParams)).toEqual({ osm_ids: "W29989787", extratags: "1", format: "json" });
  expect(second!.pathname).toBe("/wikidata/w/api.php");
  expect(Object.fromEntries(second!.searchParams)).toEqual({
    action: "wbgetentities", ids: "Q190804", props: "descriptions", languages: "nl|en", format: "json",
  });
  // OpenStreetMap has a website: Wikidata's is not asked for.
  expect(asked).toHaveLength(2);
});

test("Wikidata's official website is asked for only when OpenStreetMap has none, as the one statement", async () => {
  nominatim = json(lookup({ ...rijksmuseumTags, website: undefined }));
  expect(await gateway().details(rijksmuseum, "nl")).toMatchObject({ website: "https://www.rijksmuseum.nl/en" });
  const third = new URL(asked[2]!.url!, "http://x");
  expect(Object.fromEntries(third.searchParams)).toEqual({ action: "wbgetclaims", entity: "Q190804", property: "P856", format: "json" });
});

test("a deprecated official website is skipped: it is known to be wrong", async () => {
  nominatim = json(lookup({ ...rijksmuseumTags, website: undefined }));
  wikidata = entity({}, [["https://old.example", "deprecated"], "https://new.example"]);
  expect(await gateway().details(rijksmuseum, "nl")).toMatchObject({ website: "https://new.example" });
  wikidata = entity({}, [["https://old.example", "deprecated"]]);
  expect(await gateway().details(rijksmuseum, "nl")).toMatchObject({ website: null });
});

test("an item merged into another is answered under the other's id, and its descriptions and website are used", async () => {
  nominatim = json(lookup({ ...rijksmuseumTags, website: undefined }));
  wikidata = entity({ en: "merged museum" }, ["https://merged.example"], "Q42");
  expect(await gateway().details(rijksmuseum, "en")).toMatchObject({ description: "merged museum", website: "https://merged.example" });
  expect(new URL(asked.at(-1)!.url!, "http://x").searchParams.get("entity")).toBe("Q42");
});

test("an item Wikidata no longer has leaves what OpenStreetMap knows, and that is cached", async () => {
  wikidata = json({ entities: { Q190804: { id: "Q190804", missing: "" } } });
  const cache = memoryCache();
  expect(await gateway({}, cache).details(rijksmuseum, "nl")).toEqual({ description: null, website: "https://www.rijksmuseum.nl/nl", openingHours: "Mo-Su 09:00-17:00", picture: null });
  expect(cache.put).toHaveBeenCalledTimes(1);
});

test.each([
  ["Wikidata's error status", () => (wikidata = json({}, 503))],
  ["a Wikidata answer without the item", () => (wikidata = json({ entities: {} }))],
  ["a Wikidata answer with two other items", () => (wikidata = json({ entities: { Q1: { id: "Q1" }, Q2: { id: "Q2" } } }))],
  ["a Wikidata answer that is not JSON", () => (wikidata = (_request, response) => void response.end("<html>"))],
])("on %s what OpenStreetMap knows is shown, but not cached: Wikidata is asked again next time", async (_what, arrange) => {
  arrange();
  const cache = memoryCache();
  expect(await gateway({}, cache).details(rijksmuseum, "nl")).toEqual({ description: null, website: "https://www.rijksmuseum.nl/nl", openingHours: "Mo-Su 09:00-17:00", picture: null });
  expect(cache.put).not.toHaveBeenCalled();
});

test("an answer larger than 1 MB is not read: no details", async () => {
  nominatim = json(lookup({ ...rijksmuseumTags, note: "x".repeat(1_100_000) }));
  expect(await gateway().details(rijksmuseum, "nl")).toEqual({ description: null, website: null, openingHours: null, picture: null });
});

test("every request names the app, with the contact address only when one is set", async () => {
  await gateway().details(rijksmuseum, "nl");
  await gateway({ contact: "beheer@example.org" }).details(rijksmuseum, "nl");
  expect(asked.map((request) => request.headers["user-agent"])).toEqual([
    "holiday-planner/1.0", "holiday-planner/1.0",
    "holiday-planner/1.0 (beheer@example.org)", "holiday-planner/1.0 (beheer@example.org)",
  ]);
});

test("the settings default to the public services and no contact address", () => {
  expect(detailsSettings({})).toEqual({ nominatimUrl: "https://nominatim.openstreetmap.org", wikidataUrl: "https://www.wikidata.org", contact: "" });
  expect(detailsSettings({ NOMINATIM_URL: "http://fake/nominatim", WIKIDATA_URL: "http://fake/wikidata", PLACE_DETAILS_CONTACT: " (a@b.example)\r\n" }))
    .toEqual({ nominatimUrl: "http://fake/nominatim", wikidataUrl: "http://fake/wikidata", contact: "a@b.example" });
});

test("a place without a Wikidata item has only what OpenStreetMap's tags say, and Wikidata is not asked", async () => {
  nominatim = json(lookup({ "contact:website": "https://camping.example", opening_hours: "Apr-Oct" }));
  expect(await gateway().details(rijksmuseum, "nl")).toEqual({ description: null, website: "https://camping.example", openingHours: "Apr-Oct", picture: null });
  nominatim = json(lookup({ wikidata: "not an item", opening_hours: "24/7" }));
  expect(await gateway().details(rijksmuseum, "nl")).toEqual({ description: null, website: null, openingHours: "24/7", picture: null });
  expect(asked.every((request) => request.url!.startsWith("/nominatim/"))).toBe(true);
});

test("an object OpenStreetMap does not know, or one without tags, has no details", async () => {
  nominatim = json([]);
  expect(await gateway().details(rijksmuseum, "nl")).toEqual({ description: null, website: null, openingHours: null, picture: null });
  nominatim = json([{ osm_type: "node", osm_id: 1 }]);
  expect(await gateway().details(rijksmuseum, "nl")).toEqual({ description: null, website: null, openingHours: null, picture: null });
});

test("a website is kept only when it is an http or https address; else Wikidata's official website is used", async () => {
  for (const unsafe of ["javascript:alert(1)", "data:text/html,x", "www.rijksmuseum.nl", "//rijksmuseum.nl", `https://x.example/${"a".repeat(500)}`, "https://x.example/a\tb", "https://x.example/\u0000", 7]) {
    nominatim = json(lookup({ ...rijksmuseumTags, website: unsafe }));
    wikidata = (entity({}, ["javascript:alert(2)", "https://www.rijksmuseum.nl/en"]));
    expect(await gateway().details(rijksmuseum, "nl"), String(unsafe)).toMatchObject({ website: "https://www.rijksmuseum.nl/en" });
  }
  nominatim = json(lookup({ ...rijksmuseumTags, website: "ftp://rijksmuseum.nl" }));
  wikidata = (entity({}, ["javascript:alert(2)"]));
  expect(await gateway().details(rijksmuseum, "nl")).toMatchObject({ website: null });
});

test("texts from the services come without control characters and cut to a length", async () => {
  nominatim = json(lookup({ ...rijksmuseumTags, opening_hours: `Mo 09:00-17:00\n${"x".repeat(300)}` }));
  wikidata = (entity({ nl: `<b>museum</b>\u0000 ${"y".repeat(600)}` }));
  const details = await gateway().details(rijksmuseum, "nl");
  expect(details.openingHours).toBe(`Mo 09:00-17:00 ${"x".repeat(240)}`);
  // Plain text, as it came: the page shows it as text, never as HTML.
  expect(details.description).toBe(`<b>museum</b>  ${"y".repeat(485)}`);
});

test.each([
  ["Nominatim's error status", () => (nominatim = json({ error: "secret" }, 500))],
  ["Nominatim's refusal", () => (nominatim = json({ error: "blocked" }, 403))],
  ["a lookup answer that is not JSON", () => (nominatim = (_request, response) => void response.end("<html>"))],
  ["a lookup answer that is no list", () => (nominatim = json({ error: { code: 400 } }))],
  ["a dropped connection", () => (nominatim = (request) => void request.socket.destroy())],
])("%s gives no details, and nothing is cached", async (_what, arrange) => {
  arrange();
  const cache = memoryCache();
  expect(await gateway({}, cache).details(rijksmuseum, "nl")).toEqual({ description: null, website: null, openingHours: null, picture: null });
  expect(cache.put).not.toHaveBeenCalled();
});

test("a service that does not answer in time gives no details within the time limit; a slow Wikidata leaves what OpenStreetMap knows", async () => {
  nominatim = () => {};
  const started = Date.now();
  expect(await gateway({ timeoutMs: 100 }).details(rijksmuseum, "nl")).toEqual({ description: null, website: null, openingHours: null, picture: null });
  nominatim = json(lookup(rijksmuseumTags));
  wikidata = () => {};
  expect(await gateway({ timeoutMs: 100 }).details(rijksmuseum, "nl")).toEqual({ description: null, website: "https://www.rijksmuseum.nl/nl", openingHours: "Mo-Su 09:00-17:00", picture: null });
  expect(Date.now() - started).toBeLessThan(2000);
});

test("a configured address that is no address gives no details, not a failing API", async () => {
  expect(await gateway({ nominatimUrl: "not a url" }).details(rijksmuseum, "nl")).toEqual({ description: null, website: null, openingHours: null, picture: null });
});

test("what is cached is answered without asking the services; what was fetched is cached, also nothing known", async () => {
  const cache = memoryCache([["W29989787", { descriptions: { en: "from the cache" }, website: null, openingHours: null, picture: null }]]);
  expect(await gateway({}, cache).details(rijksmuseum, "nl")).toEqual({ description: "from the cache", website: null, openingHours: null, picture: null });
  expect(asked).toHaveLength(0);
  nominatim = json([]);
  await gateway({}, cache).details({ type: "N", id: 5 }, "nl");
  expect(cache.kept.get("N5")).toMatchObject({ descriptions: {}, website: null, openingHours: null });
  await gateway({}, cache).details({ type: "N", id: 5 }, "nl");
  expect(asked).toHaveLength(1);
});

test("a refresh fetches anew and replaces the cached details; a refresh that fails keeps them", async () => {
  let clock = 50_000_000;
  const cache = memoryCache([["W29989787", { descriptions: { en: "old" }, website: null, openingHours: null, picture: null }, clock - 10 * 60_000]]);
  const details = gateway({ now: () => clock }, cache);
  expect(await details.details(rijksmuseum, "nl", true)).toMatchObject({ description: "nationaal museum in Amsterdam" });
  expect(cache.kept.get("W29989787")).toMatchObject({ descriptions: { nl: "nationaal museum in Amsterdam" }, openingHours: "Mo-Su 09:00-17:00", fetchedAt: clock });
  clock += 10 * 60_000;
  nominatim = json({}, 500);
  expect(await details.details(rijksmuseum, "nl", true)).toMatchObject({ description: "nationaal museum in Amsterdam" });
  expect(asked.filter((request) => request.url!.startsWith("/nominatim/"))).toHaveLength(2);
});

test("a refresh of details fetched less than 10 minutes ago answers them without asking the services", async () => {
  let clock = 50_000_000;
  const cache = memoryCache([["W29989787", { descriptions: { en: "recent" }, website: null, openingHours: null, picture: null }, clock - 9 * 60_000]]);
  const details = gateway({ now: () => clock }, cache);
  for (let time = 0; time < 5; time++) expect(await details.details(rijksmuseum, "en", true)).toMatchObject({ description: "recent" });
  expect(asked).toHaveLength(0);
  clock += 60_000;
  expect(await details.details(rijksmuseum, "en", true)).toMatchObject({ description: "national museum in Amsterdam, Netherlands" });
});

test("\"nothing known\" is asked again after 7 days; known details are not", async () => {
  let clock = 50_000_000;
  const week = 7 * 24 * 60 * 60_000;
  nominatim = json([]);
  const cache = memoryCache([
    ["N5", { descriptions: {}, website: null, openingHours: null, picture: null }, clock - week + 1],
    ["N6", { descriptions: { en: "known" }, website: null, openingHours: null, picture: null }, clock - 10 * week],
  ]);
  const details = gateway({ now: () => clock }, cache);
  await details.details({ type: "N", id: 5 }, "en");
  expect(await details.details({ type: "N", id: 6 }, "en")).toMatchObject({ description: "known" });
  expect(asked).toHaveLength(0);
  clock += 1;
  await details.details({ type: "N", id: 5 }, "en");
  expect(asked).toHaveLength(1);
  expect(cache.kept.get("N5")).toMatchObject({ fetchedAt: clock });
});

test("lookups of the same object at the same time share one", async () => {
  const cache = memoryCache();
  const details = gateway({}, cache);
  const answers = await Promise.all([1, 2, 3].map(() => details.details(rijksmuseum, "nl", true)));
  expect(answers.map((answer) => answer.description)).toEqual(Array(3).fill("nationaal museum in Amsterdam"));
  expect(asked.filter((request) => request.url!.startsWith("/nominatim/"))).toHaveLength(1);
});

test("lookups start at least a second apart, as Nominatim's usage policy asks", async () => {
  let clock = 10_000;
  const waited: number[] = [];
  // How many lookups had gone out when a lookup waited for its turn.
  const sentBefore: number[] = [];
  const lookups = () => asked.filter((request) => request.url!.startsWith("/nominatim/")).length;
  const details = gateway({ now: () => clock, wait: async (ms) => void (waited.push(ms), sentBefore.push(lookups())) });
  await details.details(rijksmuseum, "nl");
  clock += 300;
  await details.details({ type: "N", id: 1 }, "nl");
  clock += 2000;
  await details.details({ type: "N", id: 2 }, "nl");
  expect(waited).toEqual([700]);
  // The second lookup waited before it went out.
  expect(sentBefore).toEqual([1]);
  expect(lookups()).toBe(3);
});

test("lookups that come at once each wait their turn, and one whose turn would leave it less than a second gives no details without asking", async () => {
  const waited: number[] = [];
  const details = gateway({ now: () => 10_000, wait: async (ms) => void waited.push(ms), timeoutMs: 3500 });
  const answers = await Promise.all([1, 2, 3, 4].map((id) => details.details({ type: "N", id }, "nl")));
  // The fourth would start 3 s from now: only 0.5 s left of the 3.5 s it may take.
  expect(waited).toEqual([1000, 2000]);
  expect(answers[3]).toEqual({ description: null, website: null, openingHours: null, picture: null });
  expect(asked.filter((request) => request.url!.startsWith("/nominatim/"))).toHaveLength(3);
});

test("the wait for a turn counts inside the time limit: a lookup never takes much longer than it", async () => {
  const timeout = vi.spyOn(AbortSignal, "timeout");
  const details = gateway({ now: () => 10_000, timeoutMs: 3500 });
  await Promise.all([1, 2, 3].map((id) => details.details({ type: "N", id }, "nl")));
  expect(timeout.mock.calls.map(([ms]) => ms)).toEqual([3500, 2500, 1500]);
});

test("details fetched at a time after now were fetched on a clock that has been put back since: they count as old", async () => {
  const clock = 50_000_000;
  nominatim = json([]);
  const cache = memoryCache([
    ["N5", { descriptions: {}, website: null, openingHours: null, picture: null }, clock + 60_000],
    ["W29989787", { descriptions: { en: "future" }, website: null, openingHours: null, picture: null }, clock + 60_000],
  ]);
  const details = gateway({ now: () => clock }, cache);
  await details.details({ type: "N", id: 5 }, "en");
  expect(asked).toHaveLength(1);
  expect(await details.details(rijksmuseum, "en")).toMatchObject({ description: "future" });
  expect(asked).toHaveLength(1);
  nominatim = json(lookup(rijksmuseumTags));
  expect(await details.details(rijksmuseum, "en", true)).toMatchObject({ description: "national museum in Amsterdam, Netherlands" });
});

test("a clock put back does not leave the turns in its future: lookups go on at once", async () => {
  let clock = 10_000 + 7 * 24 * 60 * 60_000;
  const waited: number[] = [];
  const details = gateway({ now: () => clock, wait: async (ms) => void waited.push(ms) });
  await details.details({ type: "N", id: 1 }, "nl");
  clock = 10_000;
  await details.details({ type: "N", id: 2 }, "nl");
  expect(waited).toEqual([]);
  expect(asked.filter((request) => request.url!.startsWith("/nominatim/"))).toHaveLength(2);
});

test("a failed lookup is remembered for 10 minutes: views and refreshes then ask nothing and take no turn", async () => {
  let clock = 50_000_000;
  const waited: number[] = [];
  nominatim = json({}, 500);
  const details = gateway({ now: () => clock, wait: async (ms) => void waited.push(ms) });
  expect(await details.details(rijksmuseum, "nl")).toEqual({ description: null, website: null, openingHours: null, picture: null });
  clock += 9 * 60_000;
  expect(await details.details(rijksmuseum, "nl")).toEqual({ description: null, website: null, openingHours: null, picture: null });
  expect(await details.details(rijksmuseum, "nl", true)).toEqual({ description: null, website: null, openingHours: null, picture: null });
  expect(asked).toHaveLength(1);
  // Another object still has its turn at once: the remembered failure took none.
  await details.details({ type: "N", id: 1 }, "nl");
  expect(waited).toEqual([]);
  nominatim = json(lookup(rijksmuseumTags));
  clock += 60_000;
  expect(await details.details(rijksmuseum, "nl")).toMatchObject({ description: "nationaal museum in Amsterdam" });
});

test("what OpenStreetMap knew when Wikidata failed is remembered for 10 minutes, and asked again after", async () => {
  let clock = 50_000_000;
  wikidata = json({}, 403);
  const details = gateway({ now: () => clock });
  const half = { description: null, website: "https://www.rijksmuseum.nl/nl", openingHours: "Mo-Su 09:00-17:00", picture: null };
  expect(await details.details(rijksmuseum, "nl")).toEqual(half);
  clock += 9 * 60_000;
  expect(await details.details(rijksmuseum, "nl")).toEqual(half);
  expect(asked).toHaveLength(2);
  wikidata = rijksmuseumEntity;
  clock += 60_000;
  expect(await details.details(rijksmuseum, "nl")).toMatchObject({ description: "nationaal museum in Amsterdam" });
  expect(asked).toHaveLength(4);
});

test("a failure remembered at a time after now was on a clock that has been put back: it is asked again", async () => {
  let clock = 50_000_000 + 7 * 24 * 60 * 60_000;
  nominatim = json({}, 500);
  const details = gateway({ now: () => clock });
  await details.details(rijksmuseum, "nl");
  clock = 50_000_000;
  await details.details(rijksmuseum, "nl");
  expect(asked).toHaveLength(2);
});

test("at most 1000 failures are remembered: the oldest is forgotten first", async () => {
  const clock = 50_000_000;
  nominatim = json({}, 500);
  const details = gateway({ now: () => clock, timeoutMs: 2_000_000 });
  for (let id = 1; id <= 1001; id++) await details.details({ type: "N", id }, "nl");
  expect(asked).toHaveLength(1001);
  await details.details({ type: "N", id: 1001 }, "nl");
  await details.details({ type: "N", id: 2 }, "nl");
  expect(asked).toHaveLength(1001);
  await details.details({ type: "N", id: 1 }, "nl");
  expect(asked).toHaveLength(1002);
});

test("a refresh that comes back incomplete keeps the cached details: the card does not lose its description", async () => {
  const clock = 50_000_000;
  const cache = memoryCache([["W29989787", { descriptions: { nl: "bewaard" }, website: null, openingHours: null, picture: null }, clock - 60 * 60_000]]);
  wikidata = json({}, 503);
  expect(await gateway({ now: () => clock }, cache).details(rijksmuseum, "nl", true)).toEqual({ description: "bewaard", website: null, openingHours: null, picture: null });
  expect(cache.put).not.toHaveBeenCalled();
});

test("a claims answer without claims is a failing Wikidata, not \"no website\"", async () => {
  nominatim = json(lookup({ ...rijksmuseumTags, website: undefined }));
  const cache = memoryCache();
  wikidata = (request, response) =>
    new URL(request.url!, "http://x").searchParams.get("action") === "wbgetclaims"
      ? json({ error: { code: "no-such-entity" } })(request, response)
      : rijksmuseumEntity(request, response);
  expect(await gateway({}, cache).details(rijksmuseum, "nl")).toMatchObject({ description: "nationaal museum in Amsterdam", website: null });
  expect(cache.put).not.toHaveBeenCalled();
});

test("a preferred official website comes before the others", async () => {
  nominatim = json(lookup({ ...rijksmuseumTags, website: undefined }));
  wikidata = entity({}, ["https://normal.example", ["https://preferred.example", "preferred"]]);
  expect(await gateway().details(rijksmuseum, "nl")).toMatchObject({ website: "https://preferred.example" });
});

test("an item merged into one whose id is no Wikidata id is a failing Wikidata: that id is never asked for", async () => {
  nominatim = json(lookup({ ...rijksmuseumTags, website: undefined }));
  wikidata = entity({ en: "odd" }, ["https://odd.example"], "Q1&x=y");
  const cache = memoryCache();
  expect(await gateway({}, cache).details(rijksmuseum, "en")).toEqual({ description: null, website: null, openingHours: "Mo-Su 09:00-17:00", picture: null });
  expect(asked).toHaveLength(2);
  expect(cache.put).not.toHaveBeenCalled();
});

test("a failure that is asked again after 10 minutes and fails again is remembered for another 10 minutes", async () => {
  let clock = 50_000_000;
  nominatim = json({}, 500);
  const details = gateway({ now: () => clock });
  await details.details(rijksmuseum, "nl");
  clock += 10 * 60_000;
  await details.details(rijksmuseum, "nl");
  clock += 9 * 60_000;
  await details.details(rijksmuseum, "nl");
  expect(asked).toHaveLength(2);
});

test("a lookup refused because its turn was too far away asked nothing and is not remembered: the next view asks", async () => {
  let clock = 10_000;
  const details = gateway({ now: () => clock, timeoutMs: 1500 });
  await Promise.all([1, 2, 3].map((id) => details.details({ type: "N", id }, "nl")));
  // The second and third would both have started 1 s from now (a refused lookup takes no turn), with 0.5 s left: refused without asking.
  expect(asked.filter((request) => request.url!.startsWith("/nominatim/")).map((request) => request.url)).toEqual([
    "/nominatim/lookup?osm_ids=N1&extratags=1&format=json",
  ]);
  clock += 5000;
  expect(await details.details({ type: "N", id: 3 }, "nl")).toEqual({ description: "nationaal museum in Amsterdam", website: "https://www.rijksmuseum.nl/nl", openingHours: "Mo-Su 09:00-17:00", picture: null });
  expect(asked.filter((request) => request.url!.startsWith("/nominatim/lookup?osm_ids=N3"))).toHaveLength(1);
});

test("a lookup whose turn leaves it exactly a second is asked", async () => {
  const waited: number[] = [];
  const details = gateway({ now: () => 10_000, wait: async (ms) => void waited.push(ms), timeoutMs: 3000 });
  const answers = await Promise.all([1, 2, 3].map((id) => details.details({ type: "N", id }, "nl")));
  // The third starts 2 s from now with 1 s left of the 3 s.
  expect(waited).toEqual([1000, 2000]);
  expect(answers[2]).toMatchObject({ description: "nationaal museum in Amsterdam" });
  expect(asked.filter((request) => request.url!.startsWith("/nominatim/lookup?osm_ids=N3"))).toHaveLength(1);
});

test("a lookup whose turn would leave it less than a second is refused, asks nothing and is not remembered", async () => {
  let clock = 10_000;
  const waited: number[] = [];
  const details = gateway({ now: () => clock, wait: async (ms) => void waited.push(ms), timeoutMs: 2500 });
  const answers = await Promise.all([1, 2, 3].map((id) => details.details({ type: "N", id }, "nl")));
  // The third would start 2 s from now with 0.5 s left: too little to look anything up.
  expect(waited).toEqual([1000]);
  expect(answers[2]).toEqual({ description: null, website: null, openingHours: null, picture: null });
  expect(asked.filter((request) => request.url!.startsWith("/nominatim/lookup?osm_ids=N3"))).toHaveLength(0);
  clock += 5000;
  expect(await details.details({ type: "N", id: 3 }, "nl")).toMatchObject({ description: "nationaal museum in Amsterdam" });
});

test("one user holds at most 2 of the waiting turns: another user still gets one, and a refused lookup is asked once the user has a turn free", async () => {
  // Every wait goes on only when the test releases it.
  const waits: (() => void)[] = [];
  const wait = () => new Promise<void>((resolve) => void waits.push(resolve));
  const release = async (count: number) => {
    await vi.waitFor(() => expect(waits).toHaveLength(count));
    for (const go of waits.splice(0)) go();
  };
  const lookedUp = () => asked.filter((request) => request.url!.startsWith("/nominatim/")).map((request) => /osm_ids=(\w+)/.exec(request.url!)![1]);
  const details = gateway({ now: () => 10_000, wait, timeoutMs: 20_000 });
  // Robin: the first goes out at once, the next two wait for their turns, the fourth is refused without asking.
  const robin = [1, 2, 3, 4].map((id) => details.details({ type: "N", id }, "nl", false, "robin"));
  expect(await robin[3]).toEqual({ description: null, website: null, openingHours: null, picture: null });
  // Sanne still gets a turn.
  const sanne = details.details({ type: "N", id: 5 }, "nl", false, "sanne");
  await release(3);
  await Promise.all([...robin, sanne]);
  // Released at once, they reach the services in any order.
  expect(lookedUp().sort()).toEqual(["N1", "N2", "N3", "N5"]);
  expect(await sanne).toMatchObject({ description: "nationaal museum in Amsterdam" });
  // Robin's turns are no longer waiting, and the refusal was not remembered: the fourth is asked now.
  const again = details.details({ type: "N", id: 4 }, "nl", false, "robin");
  await release(1);
  expect(await again).toMatchObject({ description: "nationaal museum in Amsterdam" });
  expect(lookedUp()).toContain("N4");
});

// The picture of a place: Wikidata's statement P18 names a Commons file; Commons gives its credit and the bytes.
const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1]);
const sendJpeg = (_request: IncomingMessage, response: ServerResponse) => void response.writeHead(200, { "content-type": "image/jpeg" }).end(jpeg);
function commonsAnswer(metadata: Record<string, unknown> = { Artist: { value: "<a href=\"//x\">Marco Almbauer</a>" }, LicenseShortName: { value: "CC BY-SA 3.0" } }) {
  return (_request: IncomingMessage, response: ServerResponse) =>
    json({
      query: {
        pages: [
          {
            title: "File:Rijksmuseum in Amsterdam.jpg",
            imageinfo: [
              {
                thumburl: `${base}/media/960px-Rijksmuseum.jpg`,
                descriptionurl: "https://commons.wikimedia.org/wiki/File:Rijksmuseum_in_Amsterdam.jpg",
                extmetadata: { LicenseUrl: { value: "https://creativecommons.org/licenses/by-sa/3.0" }, ...metadata },
              },
            ],
          },
        ],
      },
    })(_request, response);
}
/** Wikidata as `rijksmuseumEntity`, whose item has the statement P18 with `files` (each `[value, rank]` or of normal rank). */
const withPicture =
  (files: (unknown | [unknown, string])[] = ["Rijksmuseum in Amsterdam.jpg"]) =>
  (request: IncomingMessage, response: ServerResponse) => {
    if (new URL(request.url!, "http://x").searchParams.get("property") !== "P18") return rijksmuseumEntity(request, response);
    const claim = (file: unknown) => {
      const [value, rank] = Array.isArray(file) ? file : [file, "normal"];
      return { rank, mainsnak: { snaktype: "value", property: "P18", datavalue: { value, type: "string" } } };
    };
    json({ claims: { P18: files.map(claim) } })(request, response);
  };
const credit = {
  author: "Marco Almbauer",
  licence: "CC BY-SA 3.0",
  licenceUrl: "https://creativecommons.org/licenses/by-sa/3.0",
  page: "https://commons.wikimedia.org/wiki/File:Rijksmuseum_in_Amsterdam.jpg",
};
const pictureFolder = () => mkdtempSync(join(tmpdir(), "place-pictures-"));
const pictureGateway = (
  { store = createPictureStore(pictureFolder()), cache = memoryCache(), ...settings }: Partial<Parameters<typeof createDetailsGateway>[0]> & { store?: PictureStore; cache?: ReturnType<typeof memoryCache> } = {},
) => ({
  cache,
  store,
  details: gateway({ commons: { commonsUrl: `${base}/commons`, mediaUrls: [base] }, pictures: store, ...settings }, cache),
});
const askedFor = (service: string) => asked.filter((request) => request.url!.startsWith(`/${service}/`));

test("a place whose Wikidata item has a picture gets it from Commons, stored, with its credit in the details", async () => {
  wikidata = withPicture();
  const dir = pictureFolder();
  const { cache, details } = pictureGateway({ store: createPictureStore(dir) });
  expect(await details.details(rijksmuseum, "nl")).toEqual({
    description: "nationaal museum in Amsterdam",
    website: "https://www.rijksmuseum.nl/nl",
    openingHours: "Mo-Su 09:00-17:00",
    picture: credit,
  });
  const kept = cache.kept.get("W29989787")!.picture!;
  expect(kept).toEqual({ ...credit, file: expect.stringMatching(/\.jpg$/), type: "image/jpeg" });
  expect(readdirSync(dir)).toEqual([kept.file]);
  const served = await details.picture(rijksmuseum);
  expect(served).toMatchObject({ type: "image/jpeg", file: kept.file });
  expect(await served!.bytes()).toEqual(jpeg);
});

test("the picture is the item's statement P18, asked for as the one statement after its descriptions, then Commons and its media host", async () => {
  wikidata = withPicture([["Old.jpg", "deprecated"], "Rijksmuseum in Amsterdam.jpg", ["Best.jpg", "preferred"]]);
  await pictureGateway().details.details(rijksmuseum, "nl");
  const urls = asked.map((request) => new URL(request.url!, "http://x"));
  expect(urls.map((url) => url.pathname)).toEqual(["/nominatim/lookup", "/wikidata/w/api.php", "/wikidata/w/api.php", "/commons/w/api.php", "/media/960px-Rijksmuseum.jpg"]);
  expect(Object.fromEntries(urls[2]!.searchParams)).toEqual({ action: "wbgetclaims", entity: "Q190804", property: "P18", format: "json" });
  expect(urls[3]!.searchParams.get("titles")).toBe("File:Best.jpg");
});

test.each([
  ["no picture statement", []],
  ["a file name that would ask for two files", ["A.jpg|B.jpg"]],
  ["a file name that is no text", [42]],
])("an item with %s has no picture, and Commons is not asked", async (_what, files) => {
  wikidata = withPicture(files);
  const { cache, details } = pictureGateway();
  expect(await details.details(rijksmuseum, "nl")).toMatchObject({ description: "nationaal museum in Amsterdam", picture: null });
  expect(askedFor("commons")).toEqual([]);
  expect(cache.put).toHaveBeenCalledTimes(1);
});

test("a picture whose licence cannot be read is not stored; the details are, and Commons is not asked again", async () => {
  wikidata = withPicture();
  commons = commonsAnswer({ Artist: { value: "Marco Almbauer" } });
  const dir = pictureFolder();
  const { cache, details } = pictureGateway({ store: createPictureStore(dir) });
  expect(await details.details(rijksmuseum, "nl")).toMatchObject({ description: "nationaal museum in Amsterdam", picture: null });
  expect(readdirSync(dir)).toEqual([]);
  expect(askedFor("media")).toEqual([]);
  expect(cache.kept.get("W29989787")).toMatchObject({ picture: null });
  await details.details(rijksmuseum, "nl");
  expect(askedFor("commons")).toHaveLength(1);
});

test.each([
  ["a media host that fails", () => (media = (_request, response) => void response.writeHead(500).end())],
  ["a Commons that fails", () => (commons = json({}, 503))],
  ["Wikidata failing on the picture statement", () => (wikidata = (request, response) => (new URL(request.url!, "http://x").searchParams.get("property") === "P18" ? json({}, 500) : rijksmuseumEntity)(request, response))],
])("%s keeps the textual details, without a picture and not cached: asked again after 10 minutes", async (_what, arrange) => {
  wikidata = withPicture();
  arrange();
  let clock = 50_000_000;
  const { cache, details } = pictureGateway({ now: () => clock });
  expect(await details.details(rijksmuseum, "nl")).toEqual({
    description: "nationaal museum in Amsterdam",
    website: "https://www.rijksmuseum.nl/nl",
    openingHours: "Mo-Su 09:00-17:00",
    picture: null,
  });
  expect(cache.put).not.toHaveBeenCalled();
  await details.details(rijksmuseum, "nl");
  expect(askedFor("nominatim")).toHaveLength(1);
  clock += 10 * 60_000;
  wikidata = withPicture();
  media = sendJpeg;
  commons = commonsAnswer();
  expect(await details.details(rijksmuseum, "nl")).toMatchObject({ picture: credit });
});

test("a full disk keeps the textual details without a picture, and leaves no file", async () => {
  wikidata = withPicture();
  const dir = pictureFolder();
  const full = createPictureStore(dir, {
    ...fs,
    writeFile: async () => {
      throw Object.assign(new Error("ENOSPC: no space left on device"), { code: "ENOSPC" });
    },
  });
  const { details } = pictureGateway({ store: full });
  expect(await details.details(rijksmuseum, "nl")).toMatchObject({ description: "nationaal museum in Amsterdam", picture: null });
  expect(readdirSync(dir)).toEqual([]);
});

test("a picture that does not come within its own time limit leaves the details, in about that time", async () => {
  wikidata = withPicture();
  media = () => {};
  const started = Date.now();
  expect(await pictureGateway({ pictureTimeoutMs: 100 }).details.details(rijksmuseum, "nl")).toMatchObject({
    description: "nationaal museum in Amsterdam",
    picture: null,
  });
  expect(Date.now() - started).toBeLessThan(2000);
});

test("a refresh replaces the picture: the new file is stored and the old one removed", async () => {
  wikidata = withPicture();
  let clock = 50_000_000;
  const dir = pictureFolder();
  const { cache, details } = pictureGateway({ store: createPictureStore(dir), now: () => clock });
  await details.details(rijksmuseum, "nl");
  const old = cache.kept.get("W29989787")!.picture!.file;
  clock += 10 * 60_000;
  await details.details(rijksmuseum, "nl", true);
  const replacement = cache.kept.get("W29989787")!.picture!.file;
  expect(replacement).not.toBe(old);
  expect(readdirSync(dir)).toEqual([replacement]);
});

test("a refresh whose picture fails keeps the cached details with their picture", async () => {
  wikidata = withPicture();
  let clock = 50_000_000;
  const dir = pictureFolder();
  const { details } = pictureGateway({ store: createPictureStore(dir), now: () => clock });
  await details.details(rijksmuseum, "nl");
  clock += 10 * 60_000;
  media = (_request, response) => void response.writeHead(500).end();
  expect(await details.details(rijksmuseum, "nl", true)).toMatchObject({ picture: credit });
  expect(readdirSync(dir)).toHaveLength(1);
  expect(await (await details.picture(rijksmuseum))!.bytes()).toEqual(jpeg);
});

test.each([
  ["a store that cannot write", (dir: string) => createPictureStore(dir, { ...fs, writeFile: (async () => Promise.reject(Object.assign(new Error("EACCES: permission denied"), { code: "EACCES" }))) as typeof fs.writeFile })],
  ["a folder over its budget", (dir: string) => createPictureStore(dir, fs, 0)],
])("a refresh whose new picture cannot be stored, by %s, keeps the picture the place had", async (_what, failingStore) => {
  wikidata = withPicture();
  let clock = 50_000_000;
  const dir = pictureFolder();
  const working = createPictureStore(dir);
  let store = working;
  const cache = memoryCache();
  const details = gateway({
    commons: { commonsUrl: `${base}/commons`, mediaUrls: [base] },
    // The store as it is at the time of each call.
    pictures: { save: (...args) => store.save(...args), read: (name) => store.read(name), remove: (name) => store.remove(name), measure: () => store.measure(), sweep: (...args) => store.sweep(...args) },
    now: () => clock,
  }, cache);
  await details.details(rijksmuseum, "nl");
  const kept = cache.kept.get("W29989787")!.picture!;
  store = failingStore(dir);
  clock += 10 * 60_000;
  expect(await details.details(rijksmuseum, "nl", true)).toMatchObject({ description: "nationaal museum in Amsterdam", picture: credit });
  expect(cache.kept.get("W29989787")!.picture).toEqual(kept);
  expect(readdirSync(dir)).toEqual([kept.file]);
  store = working;
  expect(await (await details.picture(rijksmuseum))!.bytes()).toEqual(jpeg);
});

test("a refresh that cannot store its picture and cannot keep its details leaves the picture the place had", async () => {
  wikidata = withPicture();
  let clock = 50_000_000;
  const dir = pictureFolder();
  const working = createPictureStore(dir);
  let store = working;
  const cache = memoryCache();
  const details = gateway({
    commons: { commonsUrl: `${base}/commons`, mediaUrls: [base] },
    pictures: { save: (...args) => store.save(...args), read: (name) => store.read(name), remove: (name) => store.remove(name), measure: () => store.measure(), sweep: (...args) => store.sweep(...args) },
    now: () => clock,
  }, cache);
  await details.details(rijksmuseum, "nl");
  const kept = cache.kept.get("W29989787")!.picture!;
  store = createPictureStore(dir, fs, 0);
  cache.put.mockRejectedValueOnce(new Error("the database is down"));
  clock += 10 * 60_000;
  await expect(details.details(rijksmuseum, "nl", true)).rejects.toThrow("the database is down");
  expect(readdirSync(dir)).toEqual([kept.file]);
  store = working;
  expect(await (await details.picture(rijksmuseum))!.bytes()).toEqual(jpeg);
});

test("a picture whose details cannot be kept is removed again", async () => {
  wikidata = withPicture();
  const dir = pictureFolder();
  const cache = memoryCache();
  cache.put.mockRejectedValue(new Error("the database is down"));
  const { details } = pictureGateway({ store: createPictureStore(dir), cache });
  await expect(details.details(rijksmuseum, "nl")).rejects.toThrow("the database is down");
  expect(readdirSync(dir)).toEqual([]);
});

test("a picture whose details cannot be kept is kept when the cache cannot say whether a row names it", async () => {
  wikidata = withPicture();
  const dir = pictureFolder();
  const cache = memoryCache();
  cache.put.mockRejectedValue(new Error("the database is down"));
  // The cache answers until the write fails, and not after it.
  const get = cache.get;
  cache.get = async (osm) => (cache.put.mock.calls.length > 0 ? Promise.reject(new Error("the database is down")) : get(osm));
  const { details } = pictureGateway({ store: createPictureStore(dir), cache });
  await expect(details.details(rijksmuseum, "nl")).rejects.toThrow("the database is down");
  expect(readdirSync(dir)).toHaveLength(1);
});

test("two views that share one lookup, of which only one cannot keep the details, leave the picture the other kept", async () => {
  wikidata = withPicture();
  const dir = pictureFolder();
  const cache = memoryCache();
  cache.put.mockImplementationOnce(cache.put.getMockImplementation()!).mockRejectedValueOnce(new Error("the database is down"));
  const { details } = pictureGateway({ store: createPictureStore(dir), cache });
  const [kept, failed] = await Promise.allSettled([details.details(rijksmuseum, "nl"), details.details(rijksmuseum, "nl")]);
  expect(kept.status).toBe("fulfilled");
  expect(failed.status).toBe("rejected");
  expect(readdirSync(dir)).toEqual([cache.kept.get("W29989787")!.picture!.file]);
  expect(await (await details.picture(rijksmuseum))!.bytes()).toEqual(jpeg);
});

test("Commons is asked one picture at a time, also for lookups of different places at once", async () => {
  wikidata = withPicture();
  let busy = 0;
  let most = 0;
  media = (request, response) => {
    most = Math.max(most, ++busy);
    setTimeout(() => {
      busy -= 1;
      sendJpeg(request, response);
    }, 50);
  };
  const { details } = pictureGateway();
  const answers = await Promise.all([1, 2, 3].map((id) => details.details({ type: "W", id }, "nl")));
  expect(answers.map((answer) => answer.picture)).toEqual([credit, credit, credit]);
  expect(askedFor("media")).toHaveLength(3);
  expect(most).toBe(1);
});

test("without a picture store nothing is asked about a picture", async () => {
  wikidata = withPicture();
  expect(await gateway({}, memoryCache()).details(rijksmuseum, "nl")).toMatchObject({ picture: null });
  expect(askedFor("wikidata")).toHaveLength(1);
});

test("the picture of an object without one, or whose file is gone, is none", async () => {
  wikidata = withPicture();
  const dir = pictureFolder();
  const store = createPictureStore(dir);
  const { cache, details } = pictureGateway({ store });
  expect(await details.picture(rijksmuseum)).toBeNull();
  await details.details(rijksmuseum, "nl");
  await store.remove(cache.kept.get("W29989787")!.picture!.file);
  expect(await (await details.picture(rijksmuseum))!.bytes()).toBeNull();
});

test("details whose picture file cannot be read are forgotten, so the next view fetches them and the picture anew", async () => {
  wikidata = withPicture();
  const dir = pictureFolder();
  const store = createPictureStore(dir);
  const { cache, details } = pictureGateway({ store });
  await details.details(rijksmuseum, "nl");
  const lost = cache.kept.get("W29989787")!.picture!.file;
  // As after a restore whose pictures are older than its dump.
  await store.remove(lost);
  await (await details.picture(rijksmuseum))!.bytes();
  expect(cache.kept.has("W29989787")).toBe(false);
  expect(await details.details(rijksmuseum, "nl")).toMatchObject({ picture: credit });
  expect(askedFor("nominatim")).toHaveLength(2);
  const found = cache.kept.get("W29989787")!.picture!.file;
  expect(found).not.toBe(lost);
  expect(await (await details.picture(rijksmuseum))!.bytes()).toEqual(jpeg);
});

test.each([
  ["a full disk", (dir: string, fails: () => boolean) => createPictureStore(dir, {
    ...fs,
    writeFile: (async (...args: Parameters<typeof fs.writeFile>) => {
      if (fails()) throw Object.assign(new Error("ENOSPC: no space left on device"), { code: "ENOSPC" });
      return fs.writeFile(...args);
    }) as typeof fs.writeFile,
  })],
  ["a folder over its budget", (dir: string, fails: () => boolean) => {
    const store = createPictureStore(dir, fs, jpeg.length);
    return { ...store, save: (bytes: Uint8Array, type: "image/jpeg") => (fails() ? createPictureStore(dir, fs, 0).save(bytes, type) : store.save(bytes, type)) };
  }],
])("a picture that cannot be stored, on %s, leaves the details complete and cached: a second view asks nothing, a refresh tries the picture again", async (_what, storeIn) => {
  wikidata = withPicture();
  let failing = true;
  let clock = 50_000_000;
  const dir = pictureFolder();
  const { cache, details } = pictureGateway({ store: storeIn(dir, () => failing), now: () => clock });
  const error = vi.spyOn(console, "error");
  expect(await details.details(rijksmuseum, "nl")).toMatchObject({ description: "nationaal museum in Amsterdam", picture: null });
  expect(cache.put).toHaveBeenCalledTimes(1);
  expect(cache.kept.get("W29989787")).toMatchObject({ picture: null });
  expect(error.mock.calls.map((call) => String(call[0]))).toContain("place picture: not stored:");
  const asking = asked.length;
  await details.details(rijksmuseum, "nl");
  expect(asked).toHaveLength(asking);
  expect(readdirSync(dir)).toEqual([]);
  failing = false;
  clock += 10 * 60_000;
  expect(await details.details(rijksmuseum, "nl", true)).toMatchObject({ picture: credit });
  expect(readdirSync(dir)).toHaveLength(1);
});

test("the clean-up removes the files of the pictures the cache let go, and a failing one is only logged", async () => {
  const dir = pictureFolder();
  const store = createPictureStore(dir);
  const [first, second] = [await store.save(jpeg, "image/jpeg"), await store.save(jpeg, "image/jpeg")];
  const cache = { ...memoryCache(), removeUnused: async () => [first!] };
  await pictureGateway({ store, cache }).details.removeUnusedPictures();
  expect(readdirSync(dir)).toEqual([second]);
  const failing = { ...memoryCache(), removeUnused: async () => Promise.reject(new Error("the database is down")) };
  await expect(pictureGateway({ store, cache: failing }).details.removeUnusedPictures()).resolves.toBeUndefined();
});
