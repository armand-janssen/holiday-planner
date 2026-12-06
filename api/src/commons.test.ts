import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { commonsSettings, fetchCommonsPicture, plainText, PICTURE_MAX_BYTES } from "./commons.ts";

// Commons' API (/commons/w/api.php) and its media host (/media/...) of the test's own.
let server: Server;
let base: string;
let asked: IncomingMessage[];
let media: (request: IncomingMessage, response: ServerResponse) => void;
let api: (request: IncomingMessage, response: ServerResponse) => void;

const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1]);
const sendJpeg = (_request: IncomingMessage, response: ServerResponse) => void response.writeHead(200, { "content-type": "image/jpeg" }).end(jpeg);

// In the shape the real API answers with (formatversion=2), for the Rijksmuseum's picture (checked on 2026-11-28).
const imageinfo = (overrides: Record<string, unknown> = {}, metadata: Record<string, unknown> = {}) => ({
  batchcomplete: true,
  query: {
    pages: [
      {
        pageid: 49956045,
        ns: 6,
        title: "File:Rijksmuseum in Amsterdam.jpg",
        imageinfo: [
          {
            thumburl: `${base}/media/thumb/960px-Rijksmuseum_in_Amsterdam.jpg`,
            url: `${base}/media/Rijksmuseum_in_Amsterdam.jpg`,
            descriptionurl: "https://commons.wikimedia.org/wiki/File:Rijksmuseum_in_Amsterdam.jpg",
            extmetadata: {
              Artist: { value: '<a href="//commons.wikimedia.org/wiki/User:A,Ocram" title="User:A,Ocram">Marco Almbauer</a>', source: "commons-desc-page" },
              LicenseShortName: { value: "CC BY-SA 3.0", source: "commons-desc-page" },
              LicenseUrl: { value: "https://creativecommons.org/licenses/by-sa/3.0", source: "commons-desc-page" },
              ...metadata,
            },
            ...overrides,
          },
        ],
      },
    ],
  },
});
const answer = (body: unknown) => (_request: IncomingMessage, response: ServerResponse) =>
  void response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(body));

beforeEach(() => {
  asked = [];
  media = sendJpeg;
  api = (request, response) => answer(imageinfo())(request, response);
  server = createServer((request, response) => {
    asked.push(request);
    (request.url?.startsWith("/commons/") ? api : media)(request, response);
  }).listen(0);
  base = `http://localhost:${(server.address() as AddressInfo).port}`;
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  server.closeAllConnections();
  server.close();
  vi.restoreAllMocks();
});

const settings = (changes: Partial<ReturnType<typeof commonsSettings>> = {}) => ({
  commonsUrl: `${base}/commons`,
  mediaUrls: [base],
  userAgent: "holiday-planner/1.0 (ops@example.org)",
  ...changes,
});
const fetchPicture = (changes: Partial<ReturnType<typeof commonsSettings>> = {}, signal = AbortSignal.timeout(5000)) =>
  fetchCommonsPicture("Rijksmuseum in Amsterdam.jpg", settings(changes), signal);
const media_asked = () => asked.filter((request) => request.url?.startsWith("/media/"));

test("a file's thumbnail comes with its credit: the author as text, the licence, its address and the file's page on Commons", async () => {
  expect(await fetchPicture()).toEqual({
    bytes: jpeg,
    type: "image/jpeg",
    credit: {
      author: "Marco Almbauer",
      licence: "CC BY-SA 3.0",
      licenceUrl: "https://creativecommons.org/licenses/by-sa/3.0",
      page: "https://commons.wikimedia.org/wiki/File:Rijksmuseum_in_Amsterdam.jpg",
    },
  });
  expect(media_asked().map((request) => request.url)).toEqual(["/media/thumb/960px-Rijksmuseum_in_Amsterdam.jpg"]);
});

test("Commons is asked for the one file's address at a standard thumbnail width and only the credit's metadata, naming the app", async () => {
  await fetchPicture();
  const query = Object.fromEntries(new URL(asked[0]!.url!, "http://x").searchParams);
  expect(asked[0]!.url).toMatch(/^\/commons\/w\/api\.php\?/);
  expect(query).toEqual({
    action: "query",
    prop: "imageinfo",
    iiprop: "url|extmetadata",
    iiurlwidth: "960",
    iiextmetadatafilter: "Artist|LicenseShortName|LicenseUrl",
    titles: "File:Rijksmuseum in Amsterdam.jpg",
    format: "json",
    formatversion: "2",
  });
  for (const request of asked) expect(request.headers["user-agent"]).toBe("holiday-planner/1.0 (ops@example.org)");
});

test("no cookie, key or credential is sent, not even one a redirect set", async () => {
  media = (request, response) => {
    if (request.url === "/media/thumb/960px-Rijksmuseum_in_Amsterdam.jpg") {
      return void response.writeHead(302, { location: "/media/moved.jpg", "set-cookie": "session=abc" }).end();
    }
    sendJpeg(request, response);
  };
  expect(await fetchPicture()).not.toBeNull();
  for (const request of asked) {
    expect(request.headers.cookie).toBeUndefined();
    expect(request.headers.authorization).toBeUndefined();
  }
  // Exactly these, on every hop: a header added to them fails here.
  const sent = (accept: string) => ({
    host: new URL(base).host,
    connection: "keep-alive",
    "user-agent": "holiday-planner/1.0 (ops@example.org)",
    accept,
    "accept-language": "*",
    "sec-fetch-mode": "cors",
    "accept-encoding": "gzip, deflate",
  });
  expect(asked.map((request) => [request.url!.split("?")[0], request.headers])).toEqual([
    ["/commons/w/api.php", sent("application/json")],
    ["/media/thumb/960px-Rijksmuseum_in_Amsterdam.jpg", sent("image/jpeg, image/png, image/webp")],
    ["/media/moved.jpg", sent("image/jpeg, image/png, image/webp")],
  ]);
});

test("a redirect on the allowed host but outside the allowed path is not followed", async () => {
  media = (request, response) =>
    request.url!.startsWith("/media/thumb/") ? void response.writeHead(302, { location: "/elsewhere/stolen.jpg" }).end() : sendJpeg(request, response);
  expect(await fetchPicture({ mediaUrls: [`${base}/media`] })).toBeNull();
  expect(asked.map((request) => request.url)).not.toContain("/elsewhere/stolen.jpg");
  // A way out of the path by dots is no way out: the address is read as the browser would.
  media = (request, response) =>
    request.url!.startsWith("/media/thumb/") ? void response.writeHead(302, { location: "/media/../elsewhere/x.jpg" }).end() : sendJpeg(request, response);
  expect(await fetchPicture({ mediaUrls: [`${base}/media/`] })).toBeNull();
  expect(asked.map((request) => request.url)).not.toContain("/elsewhere/x.jpg");
  // A path that only starts with the same letters is another path.
  api = answer(imageinfo({ thumburl: `${base}/mediathek/x.jpg` }));
  expect(await fetchPicture({ mediaUrls: [`${base}/media`] })).toBeNull();
});

test.each([
  ["no author", { Artist: undefined }],
  ["no licence", { LicenseShortName: undefined }],
  ["an author that is only markup", { Artist: { value: "<span></span>" } }],
  ["a licence that is no text", { LicenseShortName: { value: 3 } }],
])("a file with %s is no picture, and its bytes are not asked for", async (_what, metadata) => {
  api = answer(imageinfo({}, metadata));
  expect(await fetchPicture()).toBeNull();
  expect(media_asked()).toEqual([]);
});

test("a file Commons does not have is no picture", async () => {
  api = answer({ batchcomplete: true, query: { pages: [{ ns: 6, title: "File:Gone.jpg", missing: true }] } });
  expect(await fetchPicture()).toBeNull();
});

test("an answer that is no answer about a file is a failing Commons, not \"no picture\"", async () => {
  api = answer({ error: { code: "internal_api_error" } });
  await expect(fetchPicture()).rejects.toThrow();
});

test("the author is reduced to plain text: tags dropped, entities decoded, cut to 200 characters", () => {
  expect(plainText('<a href="//x">Jan &amp; Piet</a> &lt;script&gt; &#233;&#x00e9;', 200)).toBe("Jan & Piet <script> éé");
  expect(plainText("<script>alert(1)</script><style>b{}</style>Ann\n\t<b>Smith</b>", 200)).toBe("Ann Smith");
  expect(plainText("a\u0000b\u0085c", 200)).toBe("a b c");
  expect(plainText("x".repeat(500), 200)).toHaveLength(200);
  expect(plainText("<b>", 200)).toBeNull();
  expect(plainText(null, 200)).toBeNull();
});

test("the licence's address is kept only on a known licence host, over https; the licence's name is kept all the same", async () => {
  for (const [url, kept] of [
    ["https://creativecommons.org/licenses/by-sa/4.0", true],
    ["https://www.creativecommons.org/licenses/by/2.0", true],
    ["https://www.gnu.org/copyleft/fdl.html", true],
    ["https://gnu.org/licenses/gpl.html", true],
    ["https://commons.wikimedia.org/wiki/Commons:Licensing", true],
    ["https://creativecommons.org.evil.example/x", false],
    ["https://evil.example/licence", false],
    ["https://creativecommons.org:8443/licenses/by-sa/4.0", false],
    ["https://user:secret@creativecommons.org/licenses/by-sa/4.0", false],
    ["https://user@creativecommons.org/licenses/by-sa/4.0", false],
    ["https://:secret@creativecommons.org/licenses/by-sa/4.0", false],
  ] as const) {
    api = answer(imageinfo({}, { LicenseUrl: { value: url } }));
    expect((await fetchPicture())?.credit, url).toMatchObject({ licence: "CC BY-SA 3.0", licenceUrl: kept ? url : null });
  }
  // Commons often writes the address with http: on a known host it is linked over https.
  for (const [url, linked] of [
    ["http://creativecommons.org/licenses/by-sa/4.0", "https://creativecommons.org/licenses/by-sa/4.0"],
    ["http://www.gnu.org/licenses/fdl-1.3.html", "https://www.gnu.org/licenses/fdl-1.3.html"],
    ["http://creativecommons.org:8080/licenses/by-sa/4.0", null],
    ["http://evil.example/licence", null],
  ] as const) {
    api = answer(imageinfo({}, { LicenseUrl: { value: url } }));
    expect((await fetchPicture())?.credit, url).toMatchObject({ licenceUrl: linked });
  }
});

test.each(["%2f", "%2F", "%5c", "%5C"])("an address with an encoded slash or backslash (%s) in its path is not asked", async (encoded) => {
  media = (request, response) =>
    request.url!.startsWith("/media/thumb/") ? void response.writeHead(302, { location: `/media/x${encoded}..${encoded}elsewhere.jpg` }).end() : sendJpeg(request, response);
  expect(await fetchPicture({ mediaUrls: [`${base}/media`] })).toBeNull();
  expect(asked.filter((request) => request.url!.includes(encoded))).toEqual([]);
  api = answer(imageinfo({ thumburl: `${base}/media/a${encoded}b.jpg` }));
  expect(await fetchPicture({ mediaUrls: [`${base}/media`] })).toBeNull();
  expect(asked.filter((request) => request.url!.includes(encoded))).toEqual([]);
});

test("the file's page is kept only on commons.wikimedia.org over https, and the licence's address only when it is a web address", async () => {
  for (const [descriptionurl, page] of [
    ["https://commons.wikimedia.org/wiki/File:X.jpg", "https://commons.wikimedia.org/wiki/File:X.jpg"],
    ["http://commons.wikimedia.org/wiki/File:X.jpg", null],
    ["https://commons.wikimedia.org.evil.example/wiki/File:X.jpg", null],
    ["javascript:alert(1)", null],
  ]) {
    api = answer(imageinfo({ descriptionurl }, { LicenseUrl: { value: "javascript:alert(1)" } }));
    expect((await fetchPicture())?.credit, descriptionurl!).toMatchObject({ page, licenceUrl: null });
  }
});

test("redirects are followed by hand on the allowed hosts, at most 3", async () => {
  let hops = 0;
  // Three redirects: the fourth address answers.
  media = (request, response) =>
    request.url === "/media/hop3" ? sendJpeg(request, response) : void response.writeHead(302, { location: `/media/hop${++hops}` }).end();
  expect(await fetchPicture()).not.toBeNull();
  expect(hops).toBe(3);
  // Four are too many: nothing.
  hops = 0;
  media = (request, response) => void response.writeHead(302, { location: `/media/hop${++hops}` }).end();
  expect(await fetchPicture()).toBeNull();
  expect(hops).toBe(4);
});

test("a redirect to another host is not followed: that host is never asked, and there is no picture", async () => {
  const fetchSpy = vi.spyOn(globalThis, "fetch");
  media = (_request, response) => void response.writeHead(302, { location: "http://outside.invalid/stolen.jpg" }).end();
  expect(await fetchPicture()).toBeNull();
  expect(fetchSpy.mock.calls.map(([url]) => String(url))).not.toContain("http://outside.invalid/stolen.jpg");
});

test("with the real settings only https on Wikimedia's media hosts is allowed: the same host over http is never asked", async () => {
  expect(commonsSettings({})).toEqual({
    commonsUrl: "https://commons.wikimedia.org",
    mediaUrls: ["https://upload.wikimedia.org", "https://thumb.wikimedia.org"],
  });
  const fetchSpy = vi.spyOn(globalThis, "fetch");
  api = answer(imageinfo({ thumburl: "http://upload.wikimedia.org/x.jpg" }));
  expect(await fetchPicture({ mediaUrls: commonsSettings({}).mediaUrls })).toBeNull();
  expect(fetchSpy).toHaveBeenCalledTimes(1);
});

test("the settings can name other hosts", () => {
  expect(commonsSettings({ COMMONS_URL: "http://fake:3002/commons", COMMONS_MEDIA_URLS: "http://fake:3002, https://x.example" })).toEqual({
    commonsUrl: "http://fake:3002/commons",
    mediaUrls: ["http://fake:3002", "https://x.example"],
  });
});

test("without a thumbnail the original's address is used", async () => {
  api = answer(imageinfo({ thumburl: undefined }));
  await fetchPicture();
  expect(media_asked().map((request) => request.url)).toEqual(["/media/Rijksmuseum_in_Amsterdam.jpg"]);
});

test("a picture larger than the most allowed is no picture, and reading it stops", async () => {
  let sent = 0;
  media = (_request, response) => {
    response.writeHead(200, { "content-type": "image/jpeg" });
    const chunk = Buffer.concat([jpeg, Buffer.alloc(64 * 1024 - jpeg.length)]);
    const more = () => {
      while (sent <= PICTURE_MAX_BYTES * 3) {
        sent += chunk.length;
        if (!response.write(chunk)) return void response.once("drain", more);
      }
      response.end();
    };
    more();
  };
  expect(await fetchPicture()).toBeNull();
  expect(sent).toBeLessThan(PICTURE_MAX_BYTES * 3);
});

test.each([
  ["HTML", "text/html", Buffer.from("<!doctype html><p>Not found</p>")],
  ["an SVG", "image/jpeg", Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>')],
  ["a GIF", "image/jpeg", Buffer.from("GIF89a\u0001\u0000\u0001\u0000\u0000\u0000")],
])("a body that is %s is no picture, whatever its header or name says", async (_what, type, body) => {
  media = (_request, response) => void response.writeHead(200, { "content-type": type }).end(body);
  expect(await fetchPicture()).toBeNull();
});

test("a media host that fails is a failure, not \"no picture\"", async () => {
  media = (_request, response) => void response.writeHead(503).end();
  await expect(fetchPicture()).rejects.toThrow("HTTP 503");
});

test("a picture that does not come in time is a failure within the time limit", async () => {
  media = () => {};
  const started = Date.now();
  await expect(fetchPicture({}, AbortSignal.timeout(200))).rejects.toThrow();
  expect(Date.now() - started).toBeLessThan(2000);
});
