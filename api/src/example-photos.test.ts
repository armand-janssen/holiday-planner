import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { createPhotoSearch, defaultWords, examplePhotoSettings, normalWords, townFinder } from "./example-photos.ts";

// Pixabay's API (/api/) and its media hosts (/cdn/...) of the test's own; /elsewhere stands for any other host.
let server: Server;
let base: string;
let asked: IncomingMessage[];
let api: (request: IncomingMessage, response: ServerResponse) => void;
let cdn: (request: IncomingMessage, response: ServerResponse) => void;
let clock: number;

const KEY = "secret-pixabay-key";
const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1]);
const sendJpeg = (_request: IncomingMessage, response: ServerResponse) => void response.writeHead(200, { "content-type": "image/jpeg" }).end(jpeg);

// A hit in the shape Pixabay's documentation gives (https://pixabay.com/api/docs/), on this test's hosts.
const hit = (id: number, changes: Record<string, unknown> = {}) => ({
  id,
  pageURL: `https://pixabay.com/photos/beach-${id}/`,
  type: "photo",
  tags: "beach, sea",
  previewURL: `${base}/cdn/photo/${id}_150.jpg`,
  previewWidth: 150,
  previewHeight: 99,
  webformatURL: `${base}/cdn/get/${id}_640.jpg`,
  largeImageURL: `${base}/cdn/get/${id}_1280.jpg`,
  user_id: 48777,
  user: `Fotograaf ${id}`,
  ...changes,
});
const hits =
  (list: unknown[], headers: Record<string, string> = {}) =>
  (_request: IncomingMessage, response: ServerResponse) =>
    void response
      .writeHead(200, { "content-type": "application/json", ...headers })
      .end(JSON.stringify({ total: list.length, totalHits: list.length, hits: list }));

beforeEach(async () => {
  asked = [];
  clock = Date.UTC(2026, 6, 1);
  cdn = sendJpeg;
  server = createServer((request, response) => {
    asked.push(request);
    if (request.url?.startsWith("/api/")) return api(request, response);
    if (request.url?.startsWith("/cdn/")) return cdn(request, response);
    sendJpeg(request, response);
  });
  // 127.0.0.1 for both: looking up "localhost" now and then takes 5 seconds on macOS, and a server on
  // all addresses can get a port that another process holds on 127.0.0.1.
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  api = hits([hit(1), hit(2)]);
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  server.closeAllConnections();
  server.close();
  vi.restoreAllMocks();
});

const gateway = (changes: Partial<Parameters<typeof createPhotoSearch>[0]> = {}) =>
  createPhotoSearch({ apiKey: KEY, searchUrl: `${base}/api/`, mediaUrls: [`${base}/cdn`], timeoutMs: 5000, now: () => clock, ...changes });
const searches = () => asked.filter((request) => request.url?.startsWith("/api/")).length;
const logged = () => vi.mocked(console.error).mock.calls.flat().map(String).join("\n");
const dataUrl = `data:image/jpeg;base64,${jpeg.toString("base64")}`;

test("the default words are the category or stay type in English and the town at the place, never anything of its name", () => {
  // The Rijksmuseum, a museum in Amsterdam.
  expect(defaultWords("museum", "Amsterdam")).toBe("museum Amsterdam");
  expect(defaultWords("bed and breakfast", "Haarlem")).toBe("bed and breakfast Haarlem");
  // No town known: the category alone.
  expect(defaultWords("campsite", null)).toBe("campsite");
  // A kind that says nothing ("other").
  expect(defaultWords("", "Zaandam")).toBe("Zaandam");
  expect(defaultWords("", null)).toBe("travel");
  expect(defaultWords("museum", "x".repeat(150))).toHaveLength(100);
});

test("the town at a place is asked of the geocoder once, within its own short time limit; 'no town' is remembered for 10 minutes", async () => {
  const town = vi.fn(async ({ lat }: { lat: number }) => (lat > 52.3 ? "Amsterdam" : null));
  const townAt = townFinder(town, () => clock);
  expect(await townAt({ lat: 52.36, lon: 4.8852 })).toBe("Amsterdam");
  expect(await townAt({ lat: 52.36, lon: 4.8852 })).toBe("Amsterdam");
  expect(await townAt({ lat: 52, lon: 4.53 })).toBeNull();
  expect(await townAt({ lat: 52, lon: 4.53 })).toBeNull();
  clock += 10 * 60 * 1000 - 1;
  expect(await townAt({ lat: 52, lon: 4.53 })).toBeNull();
  expect(town).toHaveBeenCalledTimes(2);
  clock += 1;
  expect(await townAt({ lat: 52, lon: 4.53 })).toBeNull();
  // A town found is kept for good.
  expect(await townAt({ lat: 52.36, lon: 4.8852 })).toBe("Amsterdam");
  expect(town.mock.calls).toEqual([
    [{ lat: 52.36, lon: 4.8852 }, 2000],
    [{ lat: 52, lon: 4.53 }, 2000],
    [{ lat: 52, lon: 4.53 }, 2000],
  ]);
  // A geocoder that throws is no town, not an error.
  expect(await townFinder(async () => Promise.reject(new Error("down")))({ lat: 1, lon: 1 })).toBeNull();
});

test("the settings: off without a key, Pixabay's own hosts by default, and a time limit above zero", () => {
  expect(examplePhotoSettings({})).toEqual({
    apiKey: "",
    searchUrl: "https://pixabay.com/api/",
    mediaUrls: ["https://pixabay.com/", "https://cdn.pixabay.com/"],
    timeoutMs: 8000,
  });
  expect(examplePhotoSettings({ PIXABAY_API_KEY: " k ", PIXABAY_TIMEOUT_SECONDS: "2" })).toMatchObject({ apiKey: "k", timeoutMs: 2000 });
  expect(() => examplePhotoSettings({ PIXABAY_TIMEOUT_SECONDS: "0" })).toThrow("PIXABAY_TIMEOUT_SECONDS");
});

test("without a key the feature is off: nothing is asked", async () => {
  const off = gateway({ apiKey: "" });
  expect(off.available).toBe(false);
  expect(await off.search("1", "beach", "en", "u1")).toBe("off");
  expect(await off.download("1", 1)).toBe("off");
  expect(asked).toEqual([]);
});

test("a search asks Pixabay for 9 photos with the words and the key, and answers each with its thumbnail as data", async () => {
  expect(await gateway().search("1", "museum Amsterdam", "nl", "u1")).toEqual([
    { id: 1, photographer: "Fotograaf 1", preview: dataUrl },
    { id: 2, photographer: "Fotograaf 2", preview: dataUrl },
  ]);
  const url = new URL(asked[0]!.url!, base);
  expect(Object.fromEntries(url.searchParams)).toEqual({
    key: KEY,
    q: "museum Amsterdam",
    lang: "nl",
    image_type: "photo",
    orientation: "horizontal",
    safesearch: "true",
    per_page: "9",
  });
  // The thumbnails were asked without the key.
  expect(
    asked
      .slice(1)
      .map((request) => request.url)
      .sort(),
  ).toEqual(["/cdn/photo/1_150.jpg", "/cdn/photo/2_150.jpg"]);
});

test("at most 9 results are read; a result without an id or photographer, or whose thumbnail cannot be had, is left out; names are plain text", async () => {
  api = hits([
    hit(1, { user: "Anna\u0007 <b>de</b>   Vries" }),
    hit(2, { id: "2" }),
    hit(3, { user: "" }),
    hit(4, { previewURL: `${base}/elsewhere/4.jpg` }),
    hit(5, { user: "x".repeat(300) }),
    ...[6, 7, 8, 9, 10, 11, 12].map((id) => hit(id)),
  ]);
  const photos = await gateway().search("1", "beach", "en", "u1");
  expect(Array.isArray(photos) && photos.map(({ id, photographer }) => [id, photographer.length > 20 ? photographer.length : photographer])).toEqual([
    [1, "Anna de Vries"],
    [5, 100],
    [6, "Fotograaf 6"],
    [7, "Fotograaf 7"],
    [8, "Fotograaf 8"],
    [9, "Fotograaf 9"],
    [10, "Fotograaf 10"],
    [11, "Fotograaf 11"],
  ]);
  // The thumbnail on another host was never asked for.
  expect(asked.some((request) => request.url?.startsWith("/elsewhere"))).toBe(false);
});

test("a thumbnail that is too large or no picture leaves its result out; none at all is a failure, not 'nothing found'", async () => {
  cdn = (request, response) => {
    if (request.url === "/cdn/photo/1_150.jpg") return void response.writeHead(200).end(Buffer.concat([jpeg, Buffer.alloc(200_000)]));
    if (request.url === "/cdn/photo/2_150.jpg") return void response.writeHead(200).end("<html>no picture</html>");
    sendJpeg(request, response);
  };
  api = hits([hit(1), hit(2), hit(3)]);
  expect(await gateway().search("1", "beach", "en", "u1")).toEqual([{ id: 3, photographer: "Fotograaf 3", preview: dataUrl }]);
  api = hits([hit(1), hit(2)]);
  expect(await gateway().search("1", "dunes", "en", "u1")).toBe("failed");
});

test("no results is an empty list", async () => {
  api = hits([]);
  expect(await gateway().search("1", "nothing at all", "en", "u1")).toEqual([]);
});

test("the same words are answered from the cache for 24 hours: case and spaces make no other search", async () => {
  const search = gateway();
  await search.search("1", "Museum  Amsterdam", "en", "u1");
  await search.search("2", " museum amsterdam ", "en", "u1");
  expect(searches()).toBe(1);
  // Another language is another search.
  await search.search("1", "museum amsterdam", "nl", "u1");
  expect(searches()).toBe(2);
  clock += 24 * 60 * 60 * 1000 - 1;
  await search.search("1", "museum amsterdam", "en", "u1");
  expect(searches()).toBe(2);
  clock += 1;
  await search.search("1", "museum amsterdam", "en", "u1");
  expect(searches()).toBe(3);
  expect(normalWords(" A  b ", "en")).toBe("en:a b");
});

test("at most 100 searches a minute go out: the next is 'busy' without asking, until the minute is over", async () => {
  const search = gateway();
  // Ten users, ten searches each: each within the user's own share.
  for (let count = 0; count < 100; count++) expect(await search.search("1", `beach ${count}`, "en", `u${count % 10}`)).not.toBe("busy");
  expect(await search.search("1", "one more", "en", "someone else")).toBe("busy");
  expect(searches()).toBe(100);
  // A cached answer asks nothing, so it is still given.
  expect(await search.search("1", "beach 1", "en", "u1")).toHaveLength(2);
  clock += 60_000;
  expect(await search.search("1", "one more", "en", "someone else")).toHaveLength(2);
});

test("one user gets at most 10 searches a minute; others still get theirs", async () => {
  const search = gateway();
  for (let count = 0; count < 10; count++) expect(await search.search("1", `beach ${count}`, "en", "eager")).toHaveLength(2);
  expect(await search.search("1", "beach 10", "en", "eager")).toBe("busy");
  expect(searches()).toBe(10);
  expect(await search.search("1", "beach 10", "en", "calm")).toHaveLength(2);
  // A cached answer is no search: the eager user still gets it.
  expect(await search.search("1", "beach 3", "en", "eager")).toHaveLength(2);
  clock += 60_000;
  expect(await search.search("1", "beach 11", "en", "eager")).toHaveLength(2);
});

test("a cached search asks nothing at all: not Pixabay, not its media hosts", async () => {
  const search = gateway();
  const first = await search.search("1", "beach", "en", "u1");
  const before = asked.length;
  expect(await search.search("2", "Beach", "en", "u2")).toEqual(first);
  expect(asked.length).toBe(before);
  // And the photos are on offer in the second trip too.
  expect(await search.download("2", 1)).toMatchObject({ pixabayId: 1 });
});

test("an answer with a thumbnail missing is shown but not cached: the next search asks again", async () => {
  cdn = (request, response) => (request.url === "/cdn/photo/2_150.jpg" ? void response.writeHead(404).end() : sendJpeg(request, response));
  const search = gateway();
  expect(await search.search("1", "beach", "en", "u1")).toEqual([{ id: 1, photographer: "Fotograaf 1", preview: dataUrl }]);
  expect(await search.download("1", 1)).toMatchObject({ pixabayId: 1 });
  cdn = sendJpeg;
  expect(await search.search("1", "beach", "en", "u1")).toHaveLength(2);
  expect(searches()).toBe(2);
  // Complete now: cached.
  expect(await search.search("1", "beach", "en", "u1")).toHaveLength(2);
  expect(searches()).toBe(2);
});

test("an id shown again keeps the newer of its times, so an older cached answer does not shorten its offer", async () => {
  api = (request, response) => hits([hit(1, { user: new URL(request.url!, base).searchParams.get("q")! })])(request, response);
  const search = gateway();
  await search.search("1", "old", "en", "u1");
  clock += 23 * 60 * 60 * 1000;
  await search.search("1", "new", "en", "u1");
  // The old answer, still cached, shows the same photo with its old time.
  await search.search("1", "old", "en", "u1");
  clock += 2 * 60 * 60 * 1000;
  // 25 hours after the old answer, 2 after the new one: still on offer, with the new answer's credit.
  expect(await search.download("1", 1)).toMatchObject({ pixabayId: 1, credit: { photographer: "new" } });
});

test("an id shown again by an older answer is the trip's newest, with the newer answer's credit: the next searches do not push it out", async () => {
  // "old" and "new" answer the same photo, credited to the words; "beach N" answers 9 photos of its own.
  api = (request, response) => {
    const words = new URL(request.url!, base).searchParams.get("q")!;
    const number = Number(words.split(" ")[1]);
    hits(Number.isNaN(number) ? [hit(1, { user: words })] : [...Array(9).keys()].map((index) => hit((number + 1) * 100 + index)))(request, response);
  };
  const search = gateway();
  await search.search("1", "old", "en", "u1");
  clock += 60_000;
  await search.search("1", "new", "en", "u1");
  for (let count = 1; count <= 9; count++) expect(await search.search("1", `beach ${count}`, "en", `u${count}`)).toHaveLength(9);
  // The old answer, still cached, shows the photo again, and one more search brings the trip to 91 ids.
  await search.search("1", "old", "en", "u1");
  expect(await search.search("1", "beach 10", "en", "u10")).toHaveLength(9);
  expect(await search.download("1", 1)).toMatchObject({ pixabayId: 1, credit: { photographer: "new" } });
  // The oldest id shown since is the one forgotten.
  expect(await search.download("1", 200)).toBe("unknown");
  expect(await search.download("1", 201)).toMatchObject({ pixabayId: 201 });
});

test("an offer from a time after now, set on a clock put back since, is replaced by an older answer", async () => {
  const search = gateway();
  await search.search("1", "old", "en", "u1");
  clock += 60_000;
  await search.search("1", "new", "en", "u1");
  // The clock is put back: the newer offer is in the future, and the old answer's offer stands.
  clock -= 60_000;
  await search.search("1", "old", "en", "u1");
  expect(await search.download("1", 1)).toMatchObject({ pixabayId: 1 });
});

test("an answer without a single thumbnail is not cached: the next search asks again", async () => {
  cdn = (_request, response) => void response.writeHead(404).end();
  const search = gateway();
  expect(await search.search("1", "beach", "en", "u1")).toBe("failed");
  cdn = sendJpeg;
  expect(await search.search("1", "beach", "en", "u1")).toHaveLength(2);
  expect(searches()).toBe(2);
});

test("a trip keeps the ids of its last searches only, and other trips' searches never push them out", async () => {
  // Every search answers 9 photos of its own: ids from the words' number.
  api = (request, response) => {
    const words = new URL(request.url!, base).searchParams.get("q")!;
    const first = (Number(words.split(" ")[1]) + 1) * 100;
    hits([...Array(9).keys()].map((index) => hit(first + index)))(request, response);
  };
  const search = gateway();
  await search.search("quiet", "beach 0", "en", "u1");
  for (let count = 1; count <= 11; count++) {
    expect(await search.search("busy", `beach ${count}`, "en", `u${count}`)).toHaveLength(9);
  }
  expect(await search.download("quiet", 100)).toMatchObject({ pixabayId: 100 });
  // 99 ids shown in the busy trip: the first search's are forgotten, the last ten searches' are kept.
  expect(await search.download("busy", 200)).toBe("unknown");
  expect(await search.download("busy", 300)).toMatchObject({ pixabayId: 300 });
  expect(await search.download("busy", 1208)).toMatchObject({ pixabayId: 1208 });
});

test("when Pixabay says nothing is left, nothing is asked until its window resets", async () => {
  api = hits([hit(1)], { "x-ratelimit-limit": "100", "x-ratelimit-remaining": "0", "x-ratelimit-reset": "30" });
  const search = gateway();
  expect(await search.search("1", "beach", "en", "u1")).toHaveLength(1);
  expect(await search.search("1", "dunes", "en", "u1")).toBe("busy");
  expect(searches()).toBe(1);
  clock += 30_000;
  api = hits([hit(1)], { "x-ratelimit-remaining": "99" });
  expect(await search.search("1", "dunes", "en", "u1")).toHaveLength(1);
});

test("an HTTP 429 is 'busy', and nothing is asked for a minute (or as long as Pixabay says)", async () => {
  api = (_request, response) => void response.writeHead(429, { "content-type": "text/plain" }).end("API rate limit exceeded");
  const search = gateway();
  expect(await search.search("1", "beach", "en", "u1")).toBe("busy");
  expect(await search.search("1", "dunes", "en", "u1")).toBe("busy");
  expect(searches()).toBe(1);
  clock += 59_999;
  expect(await search.search("1", "dunes", "en", "u1")).toBe("busy");
  clock += 1;
  api = hits([hit(1)]);
  expect(await search.search("1", "dunes", "en", "u1")).toHaveLength(1);
  expect(searches()).toBe(2);
});

test("a block set on a clock that was put back since does not last for ever", async () => {
  api = (_request, response) => void response.writeHead(429, { "x-ratelimit-reset": "30" }).end();
  const search = gateway();
  clock += 24 * 60 * 60 * 1000;
  expect(await search.search("1", "beach", "en", "u1")).toBe("busy");
  // The clock is reset: the block is a day away, further than any can be.
  clock -= 24 * 60 * 60 * 1000;
  api = hits([hit(1)]);
  expect(await search.search("1", "beach", "en", "u1")).toHaveLength(1);
});

test("a slow Pixabay is a time-out, a failing one a failure; neither is cached", async () => {
  api = () => {};
  const search = gateway({ timeoutMs: 200 });
  expect(await search.search("1", "beach", "en", "u1")).toBe("timeout");
  api = (_request, response) => void response.writeHead(500).end("oops");
  expect(await search.search("1", "beach", "en", "u1")).toBe("failed");
  api = (_request, response) => void response.writeHead(200).end("<html>");
  expect(await search.search("1", "beach", "en", "u1")).toBe("failed");
  api = hits([hit(1)]);
  expect(await search.search("1", "beach", "en", "u1")).toHaveLength(1);
  expect(searches()).toBe(4);
});

test("a search that is redirected is refused: the key goes nowhere else", async () => {
  api = (_request, response) => void response.writeHead(302, { location: `${base}/elsewhere/api/?key=${KEY}` }).end();
  expect(await gateway().search("1", "beach", "en", "u1")).toBe("failed");
  expect(asked.some((request) => request.url?.startsWith("/elsewhere"))).toBe(false);
});

test("the key is never logged, nor any address that carries it, whatever fails", async () => {
  const failures: ((request: IncomingMessage, response: ServerResponse) => void)[] = [
    (_request, response) => void response.writeHead(500).end(`bad key ${KEY}`),
    (_request, response) => void response.writeHead(302, { location: `${base}/elsewhere/?key=${KEY}` }).end(),
    (_request, response) => void response.writeHead(200).end("not json"),
    (_request, response) => response.destroy(),
  ];
  for (const [index, failing] of failures.entries()) {
    api = failing;
    expect(await gateway().search("1", `beach ${index}`, "en", "u1")).toBe("failed");
  }
  expect(await gateway({ searchUrl: "http://127.0.0.1:9/api/" }).search("1", "beach", "en", "u1")).toBe("failed");
  expect(vi.mocked(console.error)).toHaveBeenCalled();
  expect(logged()).not.toContain(KEY);
  expect(logged()).not.toContain("key=");
});

test("only a photo shown in this trip in the last 24 hours can be downloaded: its photo with its credit, judged by its bytes", async () => {
  api = hits([hit(1), hit(2, { pageURL: "https://evil.example/2" })]);
  const search = gateway();
  expect(await search.download("1", 1)).toBe("unknown");
  await search.search("1", "beach", "en", "u1");
  expect(await search.download("1", 1)).toEqual({
    bytes: jpeg,
    type: "image/jpeg",
    credit: { photographer: "Fotograaf 1", page: "https://pixabay.com/photos/beach-1/" },
    pixabayId: 1,
  });
  expect(asked.at(-1)!.url).toBe("/cdn/get/1_640.jpg");
  // A page that is not Pixabay's is no link.
  expect(await search.download("1", 2)).toMatchObject({ credit: { page: null } });
  // Shown in another trip, or never shown: unknown.
  expect(await search.download("2", 1)).toBe("unknown");
  expect(await search.download("1", 3)).toBe("unknown");
  clock += 24 * 60 * 60 * 1000;
  expect(await search.download("1", 1)).toBe("unknown");
});

test("a photo is downloaded only from the media addresses, also after a redirect, and only when small enough and a picture", async () => {
  api = hits([
    hit(1, { webformatURL: `${base}/cdn/get/redirect-out.jpg` }),
    hit(2, { webformatURL: `${base}/cdn/get/redirect-in.jpg` }),
    hit(3, { webformatURL: `${base}/cdn/get/huge.jpg` }),
    hit(6, { webformatURL: `${base}/cdn/get/large.jpg` }),
    hit(4, { webformatURL: `${base}/cdn/get/page.jpg` }),
    hit(5, { webformatURL: `${base}/elsewhere/5.jpg` }),
  ]);
  cdn = (request, response) => {
    if (request.url === "/cdn/get/redirect-out.jpg") return void response.writeHead(302, { location: "/elsewhere/stolen.jpg" }).end();
    if (request.url === "/cdn/get/redirect-in.jpg") return void response.writeHead(302, { location: "/cdn/get/real.jpg" }).end();
    if (request.url === "/cdn/get/huge.jpg") return void response.writeHead(200).end(Buffer.concat([jpeg, Buffer.alloc(5_000_000)]));
    // More than a 640 pixel photo can be: 1 MB is the most.
    if (request.url === "/cdn/get/large.jpg") return void response.writeHead(200).end(Buffer.concat([jpeg, Buffer.alloc(1_000_000)]));
    if (request.url === "/cdn/get/page.jpg") return void response.writeHead(200, { "content-type": "image/jpeg" }).end("<!doctype html>");
    sendJpeg(request, response);
  };
  const search = gateway();
  await search.search("1", "beach", "en", "u1");
  expect(await search.download("1", 1)).toBe("failed");
  expect(await search.download("1", 2)).toMatchObject({ bytes: jpeg, type: "image/jpeg" });
  expect(await search.download("1", 3)).toBe("failed");
  expect(await search.download("1", 4)).toBe("failed");
  expect(await search.download("1", 5)).toBe("failed");
  expect(await search.download("1", 6)).toBe("failed");
  expect(asked.some((request) => request.url?.startsWith("/elsewhere"))).toBe(false);
});

test("a download that does not answer in time is a time-out", async () => {
  const search = gateway({ timeoutMs: 300 });
  await search.search("1", "beach", "en", "u1");
  cdn = () => {};
  expect(await search.download("1", 1)).toBe("timeout");
});

test("a header photo is downloaded in Pixabay's 1280 pixel size, up to 2 MB; an example photo stays at 640 pixels and 1 MB", async () => {
  api = hits([hit(1), hit(2, { largeImageURL: `${base}/cdn/get/large.jpg` }), hit(3, { largeImageURL: `${base}/cdn/get/too-large.jpg` })]);
  cdn = (request, response) => {
    if (request.url === "/cdn/get/large.jpg") return void response.writeHead(200).end(Buffer.concat([jpeg, Buffer.alloc(1_500_000)]));
    if (request.url === "/cdn/get/too-large.jpg") return void response.writeHead(200).end(Buffer.concat([jpeg, Buffer.alloc(2_000_000)]));
    sendJpeg(request, response);
  };
  const search = gateway();
  await search.search("1", "beach", "en", "u1");
  expect(await search.download("1", 1, "large")).toMatchObject({ bytes: jpeg, pixabayId: 1 });
  expect(asked.at(-1)!.url).toBe("/cdn/get/1_1280.jpg");
  expect(await search.download("1", 1)).toMatchObject({ bytes: jpeg });
  expect(asked.at(-1)!.url).toBe("/cdn/get/1_640.jpg");
  // More than an example photo may be, not more than a header photo may be; and over that.
  expect(await search.download("1", 2, "large")).toMatchObject({ pixabayId: 2 });
  expect(await search.download("1", 3, "large")).toBe("failed");
});

test("a result without its 1280 pixel size is not shown", async () => {
  api = hits([hit(1), hit(2, { largeImageURL: undefined })]);
  expect(((await gateway().search("1", "beach", "en", "u1")) as { id: number }[]).map(({ id }) => id)).toEqual([1]);
});
