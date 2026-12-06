import { readFileSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";

// One fake for the external services. Each service lives under its own path prefix:
//   /ors/...        OpenRouteService
//   /photon/...     Photon
//   /tiles/...      the map tile server
//   /nominatim/...  OpenStreetMap's Nominatim (the lookup of an object's tags)
//   /wikidata/...   Wikidata's API
//   /commons/...    Wikimedia Commons' API (a file's address and credit)
//   /media/...      Wikimedia's media hosts (a picture's bytes)
//   /elsewhere/...  a host outside Wikimedia's and Pixabay's that a picture redirects to: the API must never ask it
//   /pixabay/...    Pixabay's API (a search for photos)
//   /pixabay-cdn/...  Pixabay's media hosts (thumbnails and photos)
// Tests steer it through the control interface:
//   PUT  /control/behaviour/<service>  body {"behaviour": "normal" | "http_429" | "http_403" | "error" | "no_answer" | "no_route"}
//                                      ("no_answer" on pixabay: a slow search, which the API stops waiting for)
//                                      ("no_route": the directions answer their "route not found" error, a matrix answers null for every pair,
//                                       an isochrone the error for a location with no road near it)
//                                      or {"behaviour": "http_429", "requests": N}: 429 for the next N requests, then normal
//   GET  /control/requests             the number of requests received per service
//   POST /control/reset                all services normal, all counts zero

const SERVICES = ["ors", "photon", "tiles", "nominatim", "wikidata", "commons", "media", "elsewhere", "pixabay", "pixabay-cdn"] as const;
type Service = (typeof SERVICES)[number];

const BEHAVIOURS = ["normal", "http_429", "http_403", "error", "no_answer", "no_route"] as const;
type Behaviour = (typeof BEHAVIOURS)[number];

const isOneOf = <T extends string>(list: readonly T[], value: unknown): value is T =>
  list.includes(value as T);

const tile = readFileSync(new URL("../tile.png", import.meta.url));
// A real JPEG, so a browser shows it: the Rijksmuseum's picture.
const picture = readFileSync(new URL("../picture.jpg", import.meta.url));
// The same picture twice as wide (640 pixels): Pixabay's large size, so a test can tell which size was fetched.
const largePicture = readFileSync(new URL("../picture-large.jpg", import.meta.url));

function sendJson(response: ServerResponse, status: number, body: unknown) {
  response.writeHead(status, { "content-type": "application/json" });
  response.end(JSON.stringify(body));
}

const noFixedAnswer = (_request: IncomingMessage, response: ServerResponse) =>
  sendJson(response, 501, { code: "no_fixed_answer" });

// Photon's fixed places, in the shape its public instance answers with: GeoJSON, so [lon, lat].
const photonPlaces = [
  {
    type: "Feature",
    properties: {
      osm_type: "W", osm_id: 219327099, osm_key: "highway", osm_value: "cycleway", type: "street",
      name: "Museumstraat", locality: "Museumkwartier", district: "Zuid", city: "Amsterdam",
      state: "Noord-Holland", country: "Nederland", postcode: "1071 XX", countrycode: "NL",
      extent: [4.8848593, 52.3602767, 4.885619, 52.3597146],
    },
    geometry: { type: "Point", coordinates: [4.8852392, 52.3599957] },
  },
  {
    type: "Feature",
    properties: {
      osm_type: "R", osm_id: 2198573, osm_key: "place", osm_value: "island", type: "locality",
      name: "Museumsinsel", district: "Mitte", city: "Berlin", country: "Deutschland", postcode: "10178", countrycode: "DE",
    },
    geometry: { type: "Point", coordinates: [13.4019, 52.5169] },
  },
  {
    type: "Feature",
    properties: {
      osm_type: "W", osm_id: 29989787, osm_key: "tourism", osm_value: "museum", type: "house",
      name: "Rijksmuseum", street: "Museumstraat", housenumber: "1", district: "Zuid", city: "Amsterdam",
      state: "Noord-Holland", country: "Nederland", postcode: "1071 XX", countrycode: "NL",
    },
    geometry: { type: "Point", coordinates: [4.885278, 52.359998] },
  },
];

/**
 * Photon: /photon/api?q= answers the fixed places with a word in their name that starts with the search term, and
 * /photon/reverse?lat=&lon= the fixed place within about 5 km of the spot, if there is one.
 */
function photon(request: IncomingMessage, response: ServerResponse) {
  const { pathname, searchParams } = new URL(request.url ?? "/", "http://fake");
  const lang = searchParams.get("lang");
  if (lang !== null && !["default", "de", "en", "fr"].includes(lang)) {
    return sendJson(response, 400, {
      lang: [{ message: "Language is not supported. Supported are: default, de, en, fr", args: {}, value: lang }],
    });
  }
  const answer = (features: typeof photonPlaces) =>
    sendJson(response, 200, {
      type: "FeatureCollection",
      features: features.slice(0, Number(searchParams.get("limit") ?? 15)),
    });
  if (pathname === "/photon/api") {
    const term = searchParams.get("q")?.toLowerCase();
    if (!term) return sendJson(response, 400, { message: "missing search term 'q': /?q=berlin" });
    return answer(photonPlaces.filter((place) => ` ${place.properties.name.toLowerCase()}`.includes(` ${term}`)));
  }
  if (pathname === "/photon/reverse") {
    const [lat, lon] = [Number(searchParams.get("lat") ?? NaN), Number(searchParams.get("lon") ?? NaN)];
    if (Number.isNaN(lat) || Number.isNaN(lon)) return sendJson(response, 400, { message: "missing lat or lon" });
    return answer(
      photonPlaces.filter(({ geometry: { coordinates } }) => Math.hypot(coordinates[0]! - lon, coordinates[1]! - lat) < 0.05),
    );
  }
  sendJson(response, 404, { message: "not found" });
}

/**
 * Nominatim's lookup's fixed objects, with their extra tags: the Rijksmuseum with everything and
 * a Wikidata item, a campsite with a website and opening hours but no Wikidata item, and a
 * restaurant whose Wikidata item (Q500) Wikidata fails to answer. Any other
 * object is unknown: an empty list, as Nominatim answers. Two fixed objects fail: R500 with HTTP
 * 500 and R504 by never answering, so the API runs into its own time limit.
 */
const nominatimObjects: Record<string, { osm_type: string; osm_id: number; class: string; type: string; display_name: string; extratags: Record<string, string> }> = {
  W29989787: {
    osm_type: "way", osm_id: 29989787, class: "tourism", type: "museum",
    display_name: "Rijksmuseum, 1, Museumstraat, Zuid, Amsterdam, Noord-Holland, Nederland, 1071 XX, Nederland",
    extratags: {
      website: "https://www.rijksmuseum.nl/nl", opening_hours: "Mo-Su 09:00-17:00", wikidata: "Q190804",
      wikipedia: "nl:Rijksmuseum", wheelchair: "yes", fee: "yes",
    },
  },
  N1000000001: {
    osm_type: "node", osm_id: 1000000001, class: "tourism", type: "camp_site",
    display_name: "Camping De Berk, Amsterdam, Nederland",
    extratags: { website: "https://camping-de-berk.example", opening_hours: "Apr-Oct: Mo-Su 08:00-22:00" },
  },
  N1000000002: {
    osm_type: "node", osm_id: 1000000002, class: "amenity", type: "restaurant",
    display_name: "Restaurant De Kas, Amsterdam, Nederland",
    extratags: { opening_hours: "Tu-Sa 12:00-22:00", wikidata: "Q500" },
  },
  // Places whose Wikidata item has a picture the API must not store: see `commonsFiles`.
  N1000000003: { osm_type: "node", osm_id: 1000000003, class: "man_made", type: "windmill", display_name: "Molen De Gooyer, Amsterdam, Nederland", extratags: { wikidata: "Q501" } },
  N1000000004: { osm_type: "node", osm_id: 1000000004, class: "tourism", type: "attraction", display_name: "Magere Brug, Amsterdam, Nederland", extratags: { wikidata: "Q502" } },
  N1000000005: { osm_type: "node", osm_id: 1000000005, class: "tourism", type: "viewpoint", display_name: "A'DAM Lookout, Amsterdam, Nederland", extratags: { wikidata: "Q503" } },
  N1000000006: { osm_type: "node", osm_id: 1000000006, class: "tourism", type: "artwork", display_name: "Het Ei, Amsterdam, Nederland", extratags: { wikidata: "Q504" } },
};

// The picture (P18) of each Wikidata item that has one: a Commons file.
const itemPictures: Record<string, string> = {
  Q190804: "Rijksmuseum in Amsterdam.jpg",
  Q501: "Molen zonder licentie.jpg",
  Q502: "Magere Brug elders.jpg",
  Q503: "Uitzicht te groot.jpg",
  Q504: "Ei geen plaatje.jpg",
};

function nominatim(request: IncomingMessage, response: ServerResponse) {
  const { pathname, searchParams } = new URL(request.url ?? "/", "http://fake");
  if (pathname !== "/nominatim/lookup") return sendJson(response, 404, { error: "not found" });
  const ids = (searchParams.get("osm_ids") ?? "").split(",");
  if (ids.includes("R500")) return sendJson(response, 500, { error: "Internal server error" });
  if (ids.includes("R504")) return;
  const found = ids.flatMap((id) => (nominatimObjects[id] ? [{ place_id: 1, ...nominatimObjects[id] }] : []));
  // Without extratags=1, Nominatim leaves the extra tags out.
  sendJson(response, 200, searchParams.get("extratags") === "1" ? found : found.map((object) => ({ ...object, extratags: undefined })));
}

/**
 * Wikidata's API: wbgetentities answers the Rijksmuseum's descriptions in the languages asked, and
 * wbgetclaims its official website (P856) and the picture (P18) of the items in `itemPictures`.
 * Any other item is missing; Q500 fails with HTTP 500.
 */
function wikidata(request: IncomingMessage, response: ServerResponse) {
  const { pathname, searchParams } = new URL(request.url ?? "/", "http://fake");
  const action = searchParams.get("action");
  if (pathname !== "/wikidata/w/api.php" || (action !== "wbgetentities" && action !== "wbgetclaims")) return sendJson(response, 404, { error: "not found" });
  if (searchParams.get("ids") === "Q500" || searchParams.get("entity") === "Q500") return sendJson(response, 500, { error: "Internal server error" });
  if (action === "wbgetclaims") {
    const statement = (property: string, value: string) => ({ mainsnak: { snaktype: "value", property, datavalue: { value, type: "string" } }, type: "statement", rank: "normal" });
    const entity = searchParams.get("entity") ?? "";
    if (searchParams.get("property") === "P18") {
      return sendJson(response, 200, { claims: itemPictures[entity] ? { P18: [statement("P18", itemPictures[entity])] } : {} });
    }
    return sendJson(response, 200, { claims: entity === "Q190804" ? { P856: [statement("P856", "https://www.rijksmuseum.nl/")] } : {} });
  }
  const languages = (searchParams.get("languages") ?? "").split("|");
  const descriptions: Record<string, string> = {
    nl: "Nederlands rijksmuseum voor kunst en geschiedenis in Amsterdam",
    en: "national museum of art and history in Amsterdam, Netherlands",
    de: "Reichsmuseum in Amsterdam",
  };
  const entities = Object.fromEntries(
    (searchParams.get("ids") ?? "").split("|").map((id) => [
      id,
      !itemPictures[id]
        ? { id, missing: "" }
        : {
            type: "item",
            id,
            descriptions: id !== "Q190804" ? {} : Object.fromEntries(languages.filter((language) => descriptions[language]).map((language) => [language, { language, value: descriptions[language] }])),
          },
    ]),
  );
  sendJson(response, 200, { entities, success: 1 });
}

/**
 * Commons' files, by name, as its API describes them: where the bytes are (on /media), the page, the
 * author as HTML, and the licence. The Rijksmuseum's is a real picture; the others are what the API
 * must not store: no licence, bytes on another host, too many bytes, and bytes that are no picture.
 */
const commonsFiles: Record<string, { media: string; metadata: Record<string, { value: string }> }> = {
  "Rijksmuseum in Amsterdam.jpg": { media: "thumb/960px-Rijksmuseum_in_Amsterdam.jpg", metadata: {} },
  "Molen zonder licentie.jpg": { media: "thumb/960px-Molen.jpg", metadata: { LicenseShortName: { value: "" } } },
  "Magere Brug elders.jpg": { media: "elsewhere.jpg", metadata: {} },
  "Uitzicht te groot.jpg": { media: "huge.jpg", metadata: {} },
  "Ei geen plaatje.jpg": { media: "not-a-picture.jpg", metadata: {} },
};

/** Commons' API: action=query&prop=imageinfo for one file, as formatversion=2 answers it. Any other file is missing. */
function commons(request: IncomingMessage, response: ServerResponse) {
  const { pathname, searchParams } = new URL(request.url ?? "/", "http://fake");
  if (pathname !== "/commons/w/api.php" || searchParams.get("action") !== "query") return sendJson(response, 404, { error: "not found" });
  const title = searchParams.get("titles") ?? "";
  const file = commonsFiles[title.replace(/^File:/, "")];
  if (!file) return sendJson(response, 200, { batchcomplete: true, query: { pages: [{ ns: 6, title, missing: true }] } });
  // The bytes on this fake, at the address the API called it by.
  const media = `http://${request.headers.host}/media/${file.media}`;
  const page = `https://commons.wikimedia.org/wiki/File:${encodeURIComponent(title.replace(/^File:/, "").replaceAll(" ", "_"))}`;
  sendJson(response, 200, {
    batchcomplete: true,
    query: {
      pages: [
        {
          ns: 6,
          title,
          imageinfo: [
            {
              thumburl: media,
              url: media,
              descriptionurl: page,
              extmetadata: {
                Artist: { value: '<a href="//commons.wikimedia.org/wiki/User:Fotograaf">Jan &amp; Fotograaf</a>' },
                LicenseShortName: { value: "CC BY-SA 4.0" },
                LicenseUrl: { value: "https://creativecommons.org/licenses/by-sa/4.0" },
                ...file.metadata,
              },
            },
          ],
        },
      ],
    },
  });
}

/**
 * Wikimedia's media hosts: the Rijksmuseum's picture; elsewhere.jpg redirects to /elsewhere, which
 * stands for a host outside Wikimedia's (outside the media address the test stack allows); huge.jpg is 5 MB that start like a JPEG; not-a-picture.jpg is HTML that says it is a JPEG.
 */
function media(request: IncomingMessage, response: ServerResponse): void {
  const { pathname } = new URL(request.url ?? "/", "http://fake");
  if (pathname.startsWith("/media/thumb/")) return void response.writeHead(200, { "content-type": "image/jpeg" }).end(picture);
  if (pathname === "/media/elsewhere.jpg") return void response.writeHead(302, { location: `http://${request.headers.host}/elsewhere/stolen.jpg` }).end();
  if (pathname === "/media/huge.jpg") return void response.writeHead(200, { "content-type": "image/jpeg" }).end(Buffer.concat([picture, Buffer.alloc(5_000_000)]));
  if (pathname === "/media/not-a-picture.jpg") return void response.writeHead(200, { "content-type": "image/jpeg" }).end("<!doctype html><p>Not a picture</p>");
  response.writeHead(404, { "content-type": "text/plain" }).end("not found");
}

/**
 * Pixabay's photos, in the order a search answers them: most are fine; 1003's photo redirects
 * outside the media hosts (to /elsewhere), 1004's is 5 MB, 1005's is HTML that says it is a JPEG.
 * Ten, so that a search for 9 gets 9.
 */
const pixabayPhotos: { id: number; user: string; photo?: string }[] = [
  { id: 1001, user: "Anna de Vries" },
  { id: 1002, user: "Bram" },
  { id: 1003, user: "Cor", photo: "elsewhere" },
  { id: 1004, user: "Dirk", photo: "huge" },
  { id: 1005, user: "Eva", photo: "not-a-picture" },
  { id: 1006, user: "Fien" },
  { id: 1007, user: "Gert" },
  { id: 1008, user: "Hanna" },
  { id: 1009, user: "Ivo" },
  { id: 1010, user: "Jet" },
];

/**
 * Pixabay's search: /pixabay/api/?key=&q=&per_page= answers the photos above, at most per_page
 * (3 to 200, 20 when not given), in the shape of the real answer (https://pixabay.com/api/docs/),
 * with the photos on /pixabay-cdn; words with "nothing" in them find nothing. Without a key it is
 * refused, as Pixabay does. The rate limit headers say plenty is left.
 */
function pixabay(request: IncomingMessage, response: ServerResponse) {
  const { pathname, searchParams } = new URL(request.url ?? "/", "http://fake");
  if (pathname !== "/pixabay/api/") return void response.writeHead(404, { "content-type": "text/plain" }).end("not found");
  if (!searchParams.get("key")) return void response.writeHead(400, { "content-type": "text/plain" }).end("[ERROR 400] Invalid or missing API key");
  const perPage = Math.min(200, Math.max(3, Number(searchParams.get("per_page") ?? 20) || 20));
  const media = `http://${request.headers.host}/pixabay-cdn`;
  const hits = /nothing/i.test(searchParams.get("q") ?? "")
    ? []
    : pixabayPhotos.slice(0, perPage).map(({ id, user, photo }) => ({
        id,
        pageURL: `https://pixabay.com/photos/example-${id}/`,
        type: "photo",
        tags: "example",
        previewURL: `${media}/photo/${id}_150.jpg`,
        previewWidth: 150,
        previewHeight: 100,
        webformatURL: `${media}/get/${photo ?? id}_640.jpg`,
        webformatWidth: 640,
        webformatHeight: 427,
        largeImageURL: `${media}/get/${photo ?? id}_1280.jpg`,
        user_id: id,
        user,
        userImageURL: "",
      }));
  response.writeHead(200, { "content-type": "application/json", "x-ratelimit-limit": "100", "x-ratelimit-remaining": "99", "x-ratelimit-reset": "60" });
  response.end(JSON.stringify({ total: hits.length, totalHits: hits.length, hits }));
}

/**
 * Pixabay's media hosts: any photo is the fake's picture, 320 pixels wide, and 640 in the large size
 * (`_1280`); but for the three of `pixabayPhotos` that the API must not store.
 */
function pixabayCdn(request: IncomingMessage, response: ServerResponse): void {
  const { pathname } = new URL(request.url ?? "/", "http://fake");
  if (pathname.startsWith("/pixabay-cdn/get/elsewhere_")) return void response.writeHead(302, { location: `http://${request.headers.host}/elsewhere/stolen.jpg` }).end();
  if (pathname.startsWith("/pixabay-cdn/get/huge_")) return void response.writeHead(200, { "content-type": "image/jpeg" }).end(Buffer.concat([picture, Buffer.alloc(5_000_000)]));
  if (pathname.startsWith("/pixabay-cdn/get/not-a-picture_")) return void response.writeHead(200, { "content-type": "image/jpeg" }).end("<!doctype html><p>Not a picture</p>");
  if (/^\/pixabay-cdn\/get\/\d+_1280\.jpg$/.test(pathname)) return void response.writeHead(200, { "content-type": "image/jpeg" }).end(largePicture);
  if (/^\/pixabay-cdn\/(photo|get)\/\d+_\d+\.jpg$/.test(pathname)) return void response.writeHead(200, { "content-type": "image/jpeg" }).end(picture);
  response.writeHead(404, { "content-type": "text/plain" }).end("not found");
}

const isPoint = (point: unknown): point is [number, number] =>
  Array.isArray(point) && point.length === 2 && point.every((value) => typeof value === "number");

// 100 km for every degree, in metres.
const metres = (from: [number, number], to: [number, number]) => Math.round(Math.hypot(to[0] - from[0], to[1] - from[1]) * 100_000);

const matrixPath = /^\/ors\/v2\/matrix\/([a-z-]+)$/;
const isochronePath = /^\/ors\/v2\/isochrones\/([a-z-]+)$/;
// Metres a second: 90, 18 and 4.5 km/h.
const matrixSpeeds: Record<string, number> = { "cycling-regular": 5, "foot-walking": 1.25 };

/**
 * OpenRouteService's matrix: POST /ors/v2/matrix/<profile> answers a row per source with a value
 * per destination, in the shape of the real answer, for the metrics asked. The distance is that
 * of the directions; a destination south of its source takes twice as long, so that the nearest
 * place is not always the quickest. With `unreachable` every pair is null, as the real service
 * answers for a pair without a route.
 */
async function matrix(request: IncomingMessage, response: ServerResponse, profile: string, unreachable: boolean) {
  const body = ((await readJson(request)) ?? {}) as { locations?: unknown; sources?: unknown; destinations?: unknown; metrics?: unknown };
  const locations = Array.isArray(body.locations) && body.locations.length >= 2 && body.locations.every(isPoint) ? (body.locations as [number, number][]) : [];
  // Indices come as numbers or as text; left out, every location is meant.
  const picked = (indices: unknown) => (Array.isArray(indices) ? indices.map((index) => locations[typeof index === "string" && index !== "" ? Number(index) : (index as number)]) : locations);
  const [sources, destinations] = [picked(body.sources), picked(body.destinations)];
  if (locations.length === 0 || ![...sources, ...destinations].every(isPoint)) {
    return sendJson(response, 400, { error: { code: 6003, message: "Parameter has incorrect value or format." } });
  }
  const metrics = Array.isArray(body.metrics) ? body.metrics : ["duration"];
  const table = (value: (from: [number, number], to: [number, number]) => number) =>
    sources.map((from) => destinations.map((to) => (unreachable ? null : value(from!, to!))));
  const snapped = (points: typeof sources) => points.map((location) => ({ location, snapped_distance: 0 }));
  sendJson(response, 200, {
    ...(metrics.includes("duration") && { durations: table((from, to) => (metres(from, to) / (matrixSpeeds[profile] ?? 25)) * (to[1] < from[1] ? 2 : 1)) }),
    ...(metrics.includes("distance") && { distances: table(metres) }),
    destinations: snapped(destinations),
    sources: snapped(sources),
    metadata: { attribution: "openrouteservice.org | OpenStreetMap contributors", service: "matrix" },
  });
}

/**
 * OpenRouteService's isochrone: POST /ors/v2/isochrones/<profile> answers the area reachable from
 * the one location within the one range in seconds, in the shape of the real answer. The area is
 * a diamond around the location, as far as the matrix's speed for the profile goes in that time,
 * at 100 km for every degree: so it differs per profile and per range.
 */
async function isochrone(request: IncomingMessage, response: ServerResponse, profile: string) {
  const { locations, range } = ((await readJson(request)) ?? {}) as { locations?: unknown; range?: unknown };
  if (!Array.isArray(locations) || locations.length !== 1 || !isPoint(locations[0]) || !Array.isArray(range) || range.length !== 1 || typeof range[0] !== "number") {
    return sendJson(response, 400, { error: { code: 3002, message: "Parameter has incorrect value or format." } });
  }
  const [lon, lat] = locations[0];
  const seconds = range[0] as number;
  const reach = ((matrixSpeeds[profile] ?? 25) * seconds) / 100_000;
  const at = (x: number, y: number) => [Number((lon + x).toFixed(6)), Number((lat + y).toFixed(6))];
  sendJson(response, 200, {
    type: "FeatureCollection",
    bbox: [...at(-reach, -reach), ...at(reach, reach)],
    features: [
      {
        type: "Feature",
        properties: { group_index: 0, value: seconds, center: [lon, lat] },
        geometry: { type: "Polygon", coordinates: [[at(reach, 0), at(0, reach), at(-reach, 0), at(0, -reach), at(reach, 0)]] },
      },
    ],
    metadata: { attribution: "openrouteservice.org | OpenStreetMap contributors", service: "isochrones" },
  });
}

/**
 * OpenRouteService: POST /ors/v2/directions/<profile>/geojson answers a route between the two
 * points of the request, in the shape of the real answer. The route is fixed by the points alone:
 * a straight line through its middle, 100 km for every degree, at 90 km/h. The matrix and the isochrone are above.
 */
async function ors(request: IncomingMessage, response: ServerResponse, unreachable = false) {
  const { pathname } = new URL(request.url ?? "/", "http://fake");
  const matrixProfile = request.method === "POST" ? matrixPath.exec(pathname)?.[1] : undefined;
  const isochroneProfile = request.method === "POST" ? isochronePath.exec(pathname)?.[1] : undefined;
  if (!matrixProfile && !isochroneProfile && (request.method !== "POST" || !/^\/ors\/v2\/directions\/[a-z-]+\/geojson$/.test(pathname))) return noFixedAnswer(request, response);
  if (!request.headers.authorization) return sendJson(response, 403, { error: "Daily quota reached or API key unauthorized" });
  if (matrixProfile) return matrix(request, response, matrixProfile, unreachable);
  if (isochroneProfile) return isochrone(request, response, isochroneProfile);
  const points = ((await readJson(request)) as { coordinates?: unknown } | null)?.coordinates;
  if (!Array.isArray(points) || points.length !== 2 || !isPoint(points[0]) || !isPoint(points[1])) {
    return sendJson(response, 400, { error: { code: 2003, message: "Parameter 'coordinates' has incorrect value or format." } });
  }
  const [from, to] = points as [[number, number], [number, number]];
  const distance = metres(from, to);
  const bbox = [Math.min(from[0], to[0]), Math.min(from[1], to[1]), Math.max(from[0], to[0]), Math.max(from[1], to[1])];
  sendJson(response, 200, {
    type: "FeatureCollection",
    bbox,
    features: [
      {
        type: "Feature",
        bbox,
        properties: { way_points: [0, 2], summary: { distance, duration: distance / 25 } },
        geometry: { type: "LineString", coordinates: [from, [(from[0] + to[0]) / 2, (from[1] + to[1]) / 2], to] },
      },
    ],
    metadata: { attribution: "openrouteservice.org | OpenStreetMap contributors", service: "routing" },
  });
}

/** What each service answers when its behaviour is normal. */
const answers: Record<Service, (request: IncomingMessage, response: ServerResponse) => void | Promise<void>> = {
  ors,
  photon,
  nominatim,
  wikidata,
  commons,
  media,
  pixabay,
  "pixabay-cdn": pixabayCdn,
  // A real picture: if the API followed the redirect here, it would store it.
  elsewhere: (_request, response) => void response.writeHead(200, { "content-type": "image/jpeg" }).end(picture),
  tiles: (_request, response) => {
    response.writeHead(200, { "content-type": "image/png" });
    response.end(tile);
  },
};

/** The JSON body of a request, or undefined when it is not JSON. */
async function readJson(request: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(chunk as Buffer);
  try {
    return JSON.parse(Buffer.concat(chunks).toString());
  } catch {
    return undefined;
  }
}

/** The fake's request handler. Behaviour and request counts live in the handler, so each fake starts clean. */
export function createFake() {
  // `left` is the number of requests the behaviour still applies to; after that the service is normal again.
  const initial = () => ({ behaviour: "normal" as Behaviour, left: Infinity, requests: 0 });
  const state: Record<Service, ReturnType<typeof initial>> = {
    ors: initial(),
    photon: initial(),
    tiles: initial(),
    nominatim: initial(),
    wikidata: initial(),
    commons: initial(),
    media: initial(),
    elsewhere: initial(),
    pixabay: initial(),
    "pixabay-cdn": initial(),
  };

  function answer(service: Service, request: IncomingMessage, response: ServerResponse) {
    const current = state[service];
    current.requests += 1;
    const behaviour = current.behaviour;
    if (--current.left <= 0) Object.assign(current, { behaviour: "normal", left: Infinity });

    switch (behaviour) {
      case "normal":
        return answers[service](request, response);
      case "http_429":
        return sendJson(response, 429, { error: "Rate limit exceeded" });
      case "http_403":
        return sendJson(response, 403, { error: "Quota exceeded" });
      case "error":
        return sendJson(response, 500, { error: "Internal server error" });
      case "no_route":
        // A matrix without a route is a success with empty values.
        if (service === "ors" && request.method === "POST" && matrixPath.test(new URL(request.url ?? "/", "http://fake").pathname)) return ors(request, response, true);
        // What OpenRouteService answers for an isochrone from a location with no road near it.
        if (service === "ors" && request.method === "POST" && isochronePath.test(new URL(request.url ?? "/", "http://fake").pathname)) {
          return sendJson(response, 500, { error: { code: 3099, message: "The closest node is null." } });
        }
        // What OpenRouteService answers when it finds no route between the points.
        return sendJson(response, 404, { error: { code: 2009, message: "Route could not be found" } });
      case "no_answer":
        // The connection stays open and nothing is sent, so the caller runs into its own timeout.
        return;
    }
  }

  return async (request: IncomingMessage, response: ServerResponse) => {
    const [, first, second, third] = new URL(request.url ?? "/", "http://fake").pathname.split("/");

    if (isOneOf(SERVICES, first)) return answer(first, request, response);

    if (first === "control") {
      if (request.method === "GET" && second === "requests") {
        return sendJson(response, 200, Object.fromEntries(SERVICES.map((service) => [service, state[service].requests])));
      }
      if (request.method === "POST" && second === "reset") {
        for (const service of SERVICES) state[service] = initial();
        return response.writeHead(204).end();
      }
      if (request.method === "PUT" && second === "behaviour" && isOneOf(SERVICES, third)) {
        const body = (await readJson(request)) as { behaviour?: unknown; requests?: unknown } | null;
        const behaviour = body?.behaviour;
        const requests = body?.requests ?? Infinity;
        // Only "HTTP 429 for the next N requests" is in the spec, so only http_429 takes a number.
        const validRequests =
          requests === Infinity ||
          (behaviour === "http_429" && Number.isInteger(requests) && (requests as number) > 0);
        if (!isOneOf(BEHAVIOURS, behaviour) || !validRequests) {
          return sendJson(response, 400, { code: "invalid_request" });
        }
        Object.assign(state[third], { behaviour, left: requests });
        return response.writeHead(204).end();
      }
    }

    sendJson(response, 404, { code: "not_found" });
  };
}
