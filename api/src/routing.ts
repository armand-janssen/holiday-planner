import { fromLonLat, roundCoordinates, toLonLat, validCoordinates, type Coordinates, type TravelProfile } from "@holiday-planner/shared";
import type { Db } from "./auth.ts";

// The routing gateway: every call to OpenRouteService is made here, and nothing of its own answer
// leaves this file. It knows nothing about travel modes: a route is what OpenRouteService gives
// for a profile, as it is.

/** The OpenRouteService profiles the app asks routes and matrices for. */
export type Profile = TravelProfile;

/** The distance and the travel time between two points, as OpenRouteService calculated them. */
export type Travel = { distanceMeters: number; durationSeconds: number };

/** A route as OpenRouteService calculated it: the distance, the travel time and the line to draw. */
export type Route = Travel & { geometry: Coordinates[] };

/** What OpenRouteService has for two points: their route, or that none exists (a place in the sea, an island without a road). */
export type Routed = Route | "no_route";

/** The area reachable from a place: the outline first, then the holes in it, each a ring of points. */
export type Area = Coordinates[][];

/** Route between two points for a profile, matrix from one point to many, and the area reachable from one point, each for a profile. */
export type Router = {
  /**
   * The route, "no_route" when OpenRouteService says there is none, or "unavailable" when it
   * fails, is too slow, or this minute's calls (or `user`'s share of them) are used up. With
   * `cachedOnly`, OpenRouteService is not asked: what is not in the cache is "unavailable".
   */
  route(from: Coordinates, to: Coordinates, profile: Profile, cachedOnly?: boolean, user?: string): Promise<Routed | "unavailable">;
  /**
   * The distance and travel time from `from` to each of `to`, in that order, without a line:
   * each is its result, "no_route", or "unavailable". Only the pairs that are not cached are asked
   * for, in one call to OpenRouteService; with `cachedOnly` none is.
   */
  matrix(from: Coordinates, to: Coordinates[], profile: Profile, cachedOnly?: boolean, user?: string): Promise<(Travel | "no_route" | "unavailable")[]>;
  /** The area reachable from `from` within `minutes`, "no_route" when OpenRouteService has none from there, or "unavailable" as for a route. */
  isochrone(from: Coordinates, profile: Profile, minutes: number, user?: string): Promise<Area | "no_route" | "unavailable">;
};

/** What the cache has for two points: `geometry` is null when only a matrix has answered for them. */
export type Cached = (Travel & { geometry: Coordinates[] | null }) | "no_route";

/** Where the gateway keeps the answers it got, so it asks for each only once. */
export type RouteCache = {
  get(from: Coordinates, to: Coordinates, profile: Profile): Promise<Cached | null>;
  /** Keeps an answer: a route with its line, or a matrix result without one. */
  put(from: Coordinates, to: Coordinates, profile: Profile, result: Route | Travel | "no_route"): Promise<void>;
};

/**
 * The route cache in the database: one entry per from-point, to-point (both rounded to 5 decimals)
 * and profile. Entries never expire. That no route exists is an entry without a distance. A
 * matrix result is an entry without a line: a route for the same points adds the line and
 * replaces its numbers, and a matrix result never replaces anything.
 */
export function createRouteCache(db: Db): RouteCache {
  const key = (from: Coordinates, to: Coordinates, profile: Profile) => {
    const [start, end] = [roundCoordinates(from), roundCoordinates(to)];
    return [start.lat, start.lon, end.lat, end.lon, profile];
  };
  return {
    async get(from, to, profile) {
      const found = await db.query<Exclude<Cached, string> | { distanceMeters: null }>(
        `select distance_m as "distanceMeters", duration_s as "durationSeconds", geometry from route_cache
         where from_lat = $1 and from_lon = $2 and to_lat = $3 and to_lon = $4 and profile = $5`,
        key(from, to, profile),
      );
      const entry = found.rows.at(0);
      return !entry ? null : entry.distanceMeters === null ? "no_route" : entry;
    },
    async put(from, to, profile, result) {
      // Two requests for the same new route both get here: the first one's answer is kept.
      // Only a line is new to an entry that has none.
      await db.query(
        `insert into route_cache (from_lat, from_lon, to_lat, to_lon, profile, distance_m, duration_s, geometry)
         values ($1, $2, $3, $4, $5, $6, $7, $8)
         on conflict (from_lat, from_lon, to_lat, to_lon, profile) do update
           set distance_m = excluded.distance_m, duration_s = excluded.duration_s, geometry = excluded.geometry, calculated_at = now()
           where route_cache.geometry is null and excluded.geometry is not null`,
        result === "no_route"
          ? [...key(from, to, profile), null, null, null]
          : [...key(from, to, profile), result.distanceMeters, result.durationSeconds, "geometry" in result ? JSON.stringify(result.geometry) : null],
      );
    },
  };
}

/** Where the gateway keeps the areas it got, by rounded location, profile and minutes. */
export type AreaCache = {
  get(from: Coordinates, profile: Profile, minutes: number): Promise<Area | "no_route" | null>;
  put(from: Coordinates, profile: Profile, minutes: number, result: Area | "no_route"): Promise<void>;
};

/** The area cache in the database: one entry per location (rounded to 5 decimals), profile and minutes. Entries never expire; no area is an entry without one. */
export function createAreaCache(db: Db): AreaCache {
  const key = (from: Coordinates, profile: Profile, minutes: number) => {
    const { lat, lon } = roundCoordinates(from);
    return [lat, lon, profile, minutes];
  };
  return {
    async get(from, profile, minutes) {
      const found = await db.query<{ area: Area | null }>(
        "select area from isochrone_cache where lat = $1 and lon = $2 and profile = $3 and minutes = $4",
        key(from, profile, minutes),
      );
      const entry = found.rows.at(0);
      return !entry ? null : (entry.area ?? "no_route");
    },
    async put(from, profile, minutes, result) {
      // Two requests for the same new area both get here: the first one's answer is kept.
      await db.query(
        "insert into isochrone_cache (lat, lon, profile, minutes, area) values ($1, $2, $3, $4, $5) on conflict do nothing",
        [...key(from, profile, minutes), result === "no_route" ? null : JSON.stringify(result)],
      );
    },
  };
}

// OpenRouteService leaves a value that is zero out of its answer: left out is 0, anything else must be a real amount.
const amount = (value: unknown) =>
  value === undefined ? 0 : typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null;

/**
 * The route in OpenRouteService's GeoJSON answer. Throws, saying what is missing, when it is not
 * a usable route. A route of no distance may come without a line: it is then the line between
 * `ends`, the two points asked for.
 */
function readRoute(answer: unknown, ends: [Coordinates, Coordinates]): Route {
  const feature = (answer as { features?: unknown } | null)?.features;
  const { properties, geometry } = ((Array.isArray(feature) ? feature[0] : null) ?? {}) as {
    properties?: { summary?: { distance?: unknown; duration?: unknown } | null } | null;
    geometry?: { type?: unknown; coordinates?: unknown } | null;
  };
  const summary = properties?.summary;
  if (typeof summary !== "object" || summary === null) throw new Error("an answer without a summary");
  const distanceMeters = amount(summary.distance);
  const durationSeconds = amount(summary.duration);
  if (distanceMeters === null || durationSeconds === null) throw new Error("an answer without a usable distance and duration");
  const points = geometry?.type === "LineString" && Array.isArray(geometry.coordinates) ? (geometry.coordinates as unknown[]) : [];
  const onEarth = (point: unknown): point is [number, number] => Array.isArray(point) && validCoordinates(point[1], point[0]);
  if (!points.every(onEarth)) throw new Error("an answer with a point that is not on earth");
  if (points.length >= 2) return { distanceMeters, durationSeconds, geometry: points.map(fromLonLat) };
  if (distanceMeters > 0) throw new Error("an answer without a line");
  return { distanceMeters, durationSeconds, geometry: ends };
}

/**
 * The one row of OpenRouteService's matrix answer for `count` destinations. A pair it has no
 * route for is null in both tables: its source turns the -1 of an unreachable pair into null
 * (`constructMetric` in ors-api's JSONIndividualMatrixResponse.java), and a point with no road
 * near it gets no error but that same -1 (`resolveLocations` in ors-engine's
 * MatrixSearchContextBuilder.java). Throws, saying what is wrong, when the answer is anything else.
 */
function readMatrix(answer: unknown, count: number): (Travel | "no_route")[] {
  const { distances, durations } = (answer ?? {}) as { distances?: unknown; durations?: unknown };
  const row = (table: unknown) => {
    const only = Array.isArray(table) && table.length === 1 ? (table[0] as unknown) : null;
    if (!Array.isArray(only) || only.length !== count) throw new Error(`an answer without one row of ${count} values`);
    return only as unknown[];
  };
  const [meters, seconds] = [row(distances), row(durations)];
  const real = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value) && value >= 0;
  return meters.map((distanceMeters, index) => {
    const durationSeconds = seconds[index];
    if (distanceMeters === null && durationSeconds === null) return "no_route";
    if (!real(distanceMeters) || !real(durationSeconds)) throw new Error("an answer with a value that is no distance or duration");
    return { distanceMeters, durationSeconds };
  });
}

/**
 * The area in OpenRouteService's isochrone answer: a GeoJSON Polygon of [lon, lat] rings. Throws,
 * saying what is wrong, when it is not a usable area. An answer without any area is "no_route":
 * ors-engine's ConcaveBallsIsochroneMapBuilder gives an empty map when nothing is reachable, and
 * GeoJSONIsochronesResponse in ors-api makes no feature of it.
 */
function readArea(answer: unknown): Area | "no_route" {
  const features = (answer as { features?: unknown } | null)?.features;
  if (Array.isArray(features) && features.length === 0) return "no_route";
  const geometry = ((Array.isArray(features) ? features[0] : null) as { geometry?: { type?: unknown; coordinates?: unknown } | null } | null)?.geometry;
  const rings = geometry?.type === "Polygon" && Array.isArray(geometry.coordinates) ? (geometry.coordinates as unknown[]) : [];
  const onEarth = (point: unknown): point is [number, number] => Array.isArray(point) && validCoordinates(point[1], point[0]);
  // A closed ring has at least 4 points: the first one comes again at the end.
  const isRing = (ring: unknown): ring is [number, number][] => Array.isArray(ring) && ring.length >= 4 && ring.every(onEarth);
  if (rings.length === 0 || !rings.every(isRing)) throw new Error("an answer without a usable polygon");
  return rings.map((ring) => ring.map(fromLonLat));
}

/**
 * What OpenRouteService answers for a location with no road node near it: HTTP 500 with code 3099
 * and these words (`findEdgeMap` in ors-engine's GraphEdgeMapFinder.java throws an
 * InternalServerException with them). Code 3099 alone is any internal error, so the words decide.
 */
const NO_NODE = { status: 500, code: 3099, message: "The closest node is null." };

/**
 * The most destinations of one matrix: OpenRouteService's hosted API takes 3,500 pairs of source
 * and destination in a request (https://giscience.github.io/openrouteservice/hosted-api-restrictions).
 */
const MATRIX_DESTINATIONS = 3500;

/**
 * OpenRouteService's error codes that mean no route exists, as it answers them with HTTP 404:
 * 2009 "Route could not be found between locations" and 2010 "Point was not found" (no road
 * within its search radius of a point). The codes are in its documentation
 * (https://giscience.github.io/openrouteservice/api-reference/error-codes, "Internal Error Codes",
 * where HTTP 404 is "a given request completed successfully but found no results"); the status is
 * in its source, where RouteNotFoundException and PointNotFoundException carry StatusCode.NOT_FOUND.
 */
const NO_ROUTE_CODES = [2009, 2010];

/**
 * The most minutes of an area per profile, from ISOCHRONE_MAX_MINUTES_CAR, _BIKE and _FOOT: 60
 * each when not set. Throws, naming the setting, when one is not a multiple of 5 of at least 5.
 */
export function isochroneMaxMinutes(env: Record<string, string | undefined> = process.env): Record<Profile, number> {
  const setting = (name: string) => {
    const value = Number(env[name] || 60);
    if (!Number.isInteger(value) || value < 5 || value % 5 !== 0) throw new Error(`${name} must be a multiple of 5 of at least 5`);
    return value;
  };
  return {
    "driving-car": setting("ISOCHRONE_MAX_MINUTES_CAR"),
    "cycling-regular": setting("ISOCHRONE_MAX_MINUTES_BIKE"),
    "foot-walking": setting("ISOCHRONE_MAX_MINUTES_FOOT"),
  };
}

/**
 * The gateway's settings. ORS_REQUESTS_PER_MINUTE is the most calls a minute: 40 when not set,
 * the free plan's limit in the requirements (section 7). One user's share of them is
 * ORS_USER_REQUESTS_PER_MINUTE (a quarter of the budget, at least 1, when not set) and
 * ORS_USER_REQUESTS_PER_DAY (200 when not set). ORS_TIMEOUT_SECONDS is how long OpenRouteService
 * gets for a route: 10 when not set. Throws, naming the setting, when a limit is not a whole
 * number of 0 or more or the time not a number above zero.
 */
export function routingSettings(env: Record<string, string | undefined> = process.env) {
  const limit = (name: string, fallback: number) => {
    const value = Number(env[name] || fallback);
    if (!Number.isInteger(value) || value < 0) throw new Error(`${name} must be a whole number of 0 or more`);
    return value;
  };
  const requestsPerMinute = limit("ORS_REQUESTS_PER_MINUTE", 40);
  const userRequestsPerMinute = limit("ORS_USER_REQUESTS_PER_MINUTE", Math.max(1, Math.floor(requestsPerMinute / 4)));
  const userRequestsPerDay = limit("ORS_USER_REQUESTS_PER_DAY", 200);
  const seconds = Number(env.ORS_TIMEOUT_SECONDS || 10);
  if (!Number.isFinite(seconds) || seconds <= 0) throw new Error("ORS_TIMEOUT_SECONDS must be a number above zero");
  return { requestsPerMinute, userRequestsPerMinute, userRequestsPerDay, timeoutMs: seconds * 1000 };
}

/** The most users whose calls the gateway counts: past it, the one who called least recently is forgotten. */
const MAX_USERS = 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * The gateway to the OpenRouteService at `baseUrl`. The key goes to OpenRouteService only. With
 * a `cache`, what is in it is not asked for again; a route and "no route" are put in it, a
 * failure never is. `areaCache` does the same for areas.
 *
 * One route or matrix gets `timeoutMs` of OpenRouteService's time. On HTTP 429 it is asked for again, at
 * most twice, after 1 s and then 2 s (`wait`); the attempts share the time, so one route never
 * takes longer than `timeoutMs` and those 3 s.
 *
 * At most `requestsPerMinute` calls go out in any minute on the clock `now`, every attempt
 * counted and a matrix counted as one, whatever its size; when they are used up a route is unavailable at once.
 * A call made for a user also counts for that user: at most `userRequestsPerMinute` of them in any
 * minute and `userRequestsPerDay` in any 24 hours, so one user cannot spend the whole budget. A
 * cached answer costs nothing. The counts live in the memory of this one API process: a second
 * process, or a restart, starts with budgets of its own.
 */
export function createRouter(
  {
    baseUrl,
    apiKey,
    timeoutMs = 10000,
    requestsPerMinute: limit = 40,
    userRequestsPerMinute = Infinity,
    userRequestsPerDay = Infinity,
    now = Date.now,
    wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  }: {
    baseUrl: string;
    apiKey: string;
    timeoutMs?: number;
    requestsPerMinute?: number;
    userRequestsPerMinute?: number;
    userRequestsPerDay?: number;
    now?: () => number;
    wait?: (ms: number) => Promise<unknown>;
  },
  cache?: RouteCache,
  areaCache?: AreaCache,
): Router {
  // Said once, not for every route.
  if (!apiKey) console.error("ORS_API_KEY is not set: routes are unavailable");

  // When the calls of the last minute went out.
  let calls: number[] = [];
  // When the calls of the last day went out, per user, the one who called least recently first.
  // shortcut: a user forgotten past MAX_USERS starts their day again; keep the counts in the database when more than that many users route.
  const userCalls = new Map<string, number[]>();
  const spendCall = (user?: string) => {
    const time = now();
    // A call from after this moment was made on a clock that has been put back since: it no longer counts.
    calls = calls.filter((call) => call <= time && time - call < 60_000);
    if (calls.length >= limit) throw new Error(`the budget of ${limit} calls a minute is used up`);
    if (user !== undefined) {
      const own = (userCalls.get(user) ?? []).filter((call) => call <= time && time - call < DAY_MS);
      if (own.filter((call) => time - call < 60_000).length >= userRequestsPerMinute)
        throw new Error(`user ${user}'s share of ${userRequestsPerMinute} calls a minute is used up`);
      if (own.length >= userRequestsPerDay) throw new Error(`user ${user}'s share of ${userRequestsPerDay} calls a day is used up`);
      userCalls.delete(user);
      userCalls.set(user, [...own, time]);
      if (userCalls.size > MAX_USERS) userCalls.delete(userCalls.keys().next().value!);
    }
    calls.push(time);
  };

  /**
   * Posts `body` to OpenRouteService's `service` ("directions/driving-car/geojson"). Answers its
   * response when that is a success, HTTP 404 or HTTP 500 (which may say why there is no
   * result); throws, saying why, on anything else.
   */
  async function post(service: string, body: unknown, user?: string): Promise<Response> {
    // Only the configured address decides the host; the service is made of the app's own codes.
    const url = new URL(baseUrl);
    url.pathname = `${url.pathname.replace(/\/$/, "")}/v2/${service}`;
    let timeLeft = timeoutMs;
    for (const pause of [1000, 2000, null]) {
      spendCall(user);
      const started = Date.now();
      // The time limit covers reading the answer too.
      const response = await fetch(url, {
        method: "POST",
        headers: { authorization: apiKey, "content-type": "application/json" },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(Math.max(timeLeft, 1)),
      });
      if (response.ok || response.status === 404 || response.status === 500) return response;
      // Not read: the connection is given back.
      await response.body?.cancel();
      if (response.status !== 429 || pause === null) throw new Error(`HTTP ${response.status}`);
      timeLeft -= Date.now() - started;
      await wait(pause);
    }
    throw new Error("unreachable");
  }

  /** Asks OpenRouteService for a route. Throws, saying why, when that gives neither a route nor "no route". */
  async function ask(ends: [Coordinates, Coordinates], profile: Profile, user?: string): Promise<Routed> {
    // shortcut: the line comes with every point OpenRouteService has (thousands for a long route),
    // ask for a simplified geometry when the legs of long trips load slowly.
    const response = await post(`directions/${profile}/geojson`, { coordinates: ends.map(toLonLat), instructions: false }, user);
    if (response.ok) return readRoute(await response.json(), ends);
    const code = ((await response.json().catch(() => null)) as { error?: { code?: unknown } | null } | null)?.error?.code;
    if (response.status === 404 && NO_ROUTE_CODES.includes(code as number)) return "no_route";
    throw new Error(`HTTP ${response.status}`);
  }

  /** Asks OpenRouteService for the matrix from `start` to `ends`. Throws, saying why, when it gives none. */
  async function askMatrix(start: Coordinates, ends: Coordinates[], profile: Profile, user?: string) {
    const response = await post(`matrix/${profile}`, {
      locations: [start, ...ends].map(toLonLat),
      sources: [0],
      destinations: ends.map((_, index) => index + 1),
      metrics: ["distance", "duration"],
    }, user);
    if (response.ok) return readMatrix(await response.json(), ends.length);
    // A point outside OpenRouteService's map: it does not say which, so nothing is learnt from it.
    await response.body?.cancel();
    throw new Error(`HTTP ${response.status}`);
  }

  /** Asks OpenRouteService for the area reachable from `start`. Throws, saying why, when that gives neither an area nor "no route". */
  async function askIsochrone(start: Coordinates, profile: Profile, minutes: number, user?: string) {
    const response = await post(`isochrones/${profile}`, { locations: [toLonLat(start)], range: [minutes * 60] }, user);
    if (response.ok) return readArea(await response.json());
    const error = ((await response.json().catch(() => null)) as { error?: { code?: unknown; message?: unknown } | null } | null)?.error;
    if (response.status === NO_NODE.status && error?.code === NO_NODE.code && error.message === NO_NODE.message) return "no_route";
    throw new Error(`HTTP ${response.status}`);
  }

  // The routes being fetched right now: a second request for one of them waits for the same answer.
  const underway = new Map<string, Promise<Routed | "unavailable">>();

  return {
    async route(from, to, profile, cachedOnly = false, user) {
      const [start, end] = [roundCoordinates(from), roundCoordinates(to)];
      // The same spot to the metre: OpenRouteService has nothing to calculate.
      if (start.lat === end.lat && start.lon === end.lon) return { distanceMeters: 0, durationSeconds: 0, geometry: [start, end] };
      // A failing cache is the database failing, not OpenRouteService: that is not caught here.
      const cached = await cache?.get(from, to, profile);
      // A matrix result has no line: it is no route yet.
      if (cached && (cached === "no_route" || cached.geometry)) return cached as Routed;
      if (cachedOnly || !apiKey) return "unavailable";
      const key = JSON.stringify([start, end, profile]);
      const fetching =
        underway.get(key) ??
        ask([start, end], profile, user)
          .catch((error: unknown) => {
            // Logged with its cause, never passed on: OpenRouteService's own words are not for the client.
            console.error(`OpenRouteService ${profile} route failed:`, error instanceof Error ? error.message : error);
            return "unavailable" as const;
          })
          .then(async (route) => {
            if (route !== "unavailable") await cache?.put(from, to, profile, route);
            return route;
          })
          .finally(() => underway.delete(key));
      underway.set(key, fetching);
      return fetching;
    },
    async matrix(from, to, profile, cachedOnly = false, user) {
      // shortcut: matrices underway are not shared as routes are, so two cold requests for one stay each spend calls; share them when the budget runs short.
      const start = roundCoordinates(from);
      const ends = to.map(roundCoordinates);
      // shortcut: one cache query per destination, read them in one query when a stay has hundreds of POIs.
      const results: (Travel | "no_route" | "unavailable" | null)[] = await Promise.all(
        ends.map(async (end) => {
          // The same spot to the metre, as for a route.
          if (start.lat === end.lat && start.lon === end.lon) return { distanceMeters: 0, durationSeconds: 0 };
          const cached = await cache?.get(start, end, profile);
          return !cached || cached === "no_route" ? (cached ?? null) : { distanceMeters: cached.distanceMeters, durationSeconds: cached.durationSeconds };
        }),
      );
      const missing = results.flatMap((result, index) => (result === null ? [index] : []));
      let failed = cachedOnly || !apiKey;
      for (let first = 0; first < missing.length; first += MATRIX_DESTINATIONS) {
        const part = missing.slice(first, first + MATRIX_DESTINATIONS);
        const answers = failed
          ? null
          : await askMatrix(start, part.map((index) => ends[index]!), profile, user).catch((error: unknown) => {
              console.error(`OpenRouteService ${profile} matrix failed:`, error instanceof Error ? error.message : error);
              return null;
            });
        // After a failure nothing more is asked for.
        failed ||= !answers;
        await Promise.all(
          part.map((index, place) => {
            results[index] = answers?.[place] ?? "unavailable";
            return answers && cache?.put(start, ends[index]!, profile, answers[place]!);
          }),
        );
      }
      return results as (Travel | "no_route" | "unavailable")[];
    },
    async isochrone(from, profile, minutes, user) {
      // shortcut: areas underway are not shared as routes are, so two cold requests for one area each spend a call; share them when the budget runs short.
      const start = roundCoordinates(from);
      const cached = await areaCache?.get(start, profile, minutes);
      if (cached) return cached;
      if (!apiKey) return "unavailable";
      const area = await askIsochrone(start, profile, minutes, user).catch((error: unknown) => {
        console.error(`OpenRouteService ${profile} isochrone failed:`, error instanceof Error ? error.message : error);
        return "unavailable" as const;
      });
      if (area !== "unavailable") await areaCache?.put(start, profile, minutes, area);
      return area;
    },
  };
}
