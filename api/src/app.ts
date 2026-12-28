import type { IncomingMessage, ServerResponse } from "node:http";
import { isIP } from "node:net";
import {
  COLOR_MODES,
  HEALTH_PATH,
  LANGUAGES,
  MAX_PHOTO_WORDS,
  hasDates,
  journey,
  NO_DETAILS,
  parseCoordinates,
  PERMISSIONS,
  THEMES,
  tripAccess,
  TRAVEL_PROFILES,
  validCoordinates,
  type ApiError,
  type Coordinates,
  type ExamplePhotoState,
  type Me,
  type TravelSpeeds,
  type TravelProfile,
  type TripAction,
} from "@holiday-planner/shared";
import { idRule } from "./answers.ts";
import {
  clearLoginAttempts,
  currentUser,
  defaultLoginSettings,
  login,
  logout,
  normalizeUsername,
  sessionUser,
  updateProfile,
  type Db,
  type LoginSettings,
  type ProfileChanges,
} from "./auth.ts";
import { createClock, type Clock } from "./clock.ts";
import {
  createPhotoSearch,
  defaultWords,
  dropPhoto,
  dropUnusedPhotos,
  keepPhoto,
  photoPlace,
  storedPhoto,
  townFinder,
  type PhotoOwner,
  type PhotoSearchGateway,
} from "./example-photos.ts";
import type { Geocoder } from "./geocoding.ts";
import { optionDrives, tripLegs } from "./legs.ts";
import { PasswordChecksBusy } from "./password.ts";
import { placeOsm, type DetailsGateway } from "./place-details.ts";
import type { PictureStore } from "./pictures.ts";
import { categoryRoute, listPoiCategories } from "./poi-categories.ts";
import { listPois, poiRoute } from "./pois.ts";
import { isochroneMaxMinutes, type Router } from "./routing.ts";
import { acceptInvite, changeMember, createInvite, inviteInfo, listInvites, listMembers, removeMember, revokeInvite, signUp } from "./sharing.ts";
import { crossingRoute, listCrossings } from "./crossings.ts";
import { listStays, optionIdInput, stayRoute } from "./stays.ts";
import { accessTrip, createTrip, deleteTrip, listTrips, setHome, tripInput, updateTrip } from "./trips.ts";
import { createUser, listUsers, updateUser, type UserChanges } from "./users.ts";
import { stayTravelTimes, travelLimits, type TravelLimits } from "./travel-times.ts";
import { controlCharacters, nameProblem, newUserInput, passwordProblem, placeInput } from "./validation.ts";

const SESSION_COOKIE = "session";

function sendJson(response: ServerResponse, status: number, body: unknown, headers = {}) {
  response.writeHead(status, { "content-type": "application/json", ...headers });
  response.end(JSON.stringify(body));
}

/** Every error of the API has this one body shape. */
function sendError(response: ServerResponse, status: number, error: ApiError, headers = {}) {
  sendJson(response, status, error, headers);
}

/** The JSON body of a request, or undefined when it is not JSON or larger than any real request; `empty` when there is no body. */
async function readJson(request: IncomingMessage, empty?: unknown): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    size += (chunk as Buffer).length;
    if (size > 100_000) return undefined;
    chunks.push(chunk as Buffer);
  }
  if (size === 0) return empty;
  try {
    return JSON.parse(Buffer.concat(chunks).toString());
  } catch {
    return undefined;
  }
}

const isJson = (request: IncomingMessage) =>
  /^application\/json\s*(;|$)/i.test(request.headers["content-type"] ?? "");

/** The value of the session cookie, if the request has one. */
const sessionCookie = new RegExp(`(?:^|;\\s*)${SESSION_COOKIE}=([^;]+)`);
const sessionToken = (request: IncomingMessage) =>
  sessionCookie.exec(request.headers.cookie ?? "")?.[1];

/**
 * The client's address: the last one in the forwarding header, which is the one the web app (or
 * the proxy nearest to the API) saw itself. Without the header, or when that is not an IP
 * address, whoever connected to the API.
 */
// The header is trusted as it comes: only the web app reaches the API, and it passes the header
// on only when TRUST_PROXY says a reverse proxy in front of it sets it (web/src/proxy.ts).
// Without one, every login through the web app comes from the web app's own address.
const clientAddress = (request: IncomingMessage) => {
  const forwarded = String(request.headers["x-forwarded-for"] ?? "").split(",").at(-1)!.trim();
  return isIP(forwarded) ? forwarded : (request.socket.remoteAddress ?? "");
};

/**
 * Sends a stored picture (a place's picture or an example photo) under the address asked: with its
 * type, never to be sniffed nor to run anything, cached privately and asked again each time. A new
 * picture is a new file under a new name, so the name is the ETag, and a "not modified" never reads
 * the file. `read` gives the bytes, or null when the file is gone: then not found.
 */
async function sendPicture(request: IncomingMessage, response: ServerResponse, file: string, type: string, read: () => Promise<Buffer | null | undefined>) {
  const etag = `"${file}"`;
  const headers = { etag, "cache-control": "private, no-cache", "x-content-type-options": "nosniff" };
  if (request.headers["if-none-match"] === etag) {
    response.writeHead(304, headers);
    return response.end();
  }
  const bytes = await read();
  if (!bytes) return sendError(response, 404, { code: "not_found" });
  response.writeHead(200, { ...headers, "content-type": type, "content-length": bytes.length, "content-security-policy": "default-src 'none'" });
  return response.end(bytes);
}

/**
 * The API's request handler on top of the database `db`.
 * `testControls` adds the endpoints under /test that only the test stack may have: shift and
 * reset the clock, clear the failed-login attempts, make a session's requests under /trips wait.
 * `secureCookie` makes the session cookie HTTPS-only.
 * `geocoder` is the gateway to Photon; without one, search is unavailable and no address is suggested.
 * `router` is the gateway to OpenRouteService; without one, routes and travel times are unavailable.
 * `placeDetails` is the gateway to OpenStreetMap's, Wikidata's and Commons' details and picture of a place; without one, no place has any.
 * `photoSearch` is the gateway to Pixabay's example photos; without one, photos cannot be searched (off).
 * `pictures` is the picture store the chosen example photos are kept in; without one, none can be kept.
 * `isochroneMaxMinutes` replace the most minutes of a reachability area per profile (60 each).
 * `travelLimits` replace the most km by car that still get a walking (10) and a cycling (40) travel time.
 * `travelSpeeds` replace the highest average speed in km/h of a trip leg with a caravan (80) and a camper (100).
 * `maxAttempts`, `maxUsernameAttempts`, `attemptWindowMs` and `sessionMs` replace the default login settings.
 */
export function createApp(
  db: Db,
  {
    clock = createClock(),
    testControls = false,
    secureCookie = false,
    geocoder = { search: async () => "unavailable", reverse: async () => null, town: async () => null },
    router = { route: async () => "unavailable", matrix: async (_from, to) => to.map(() => "unavailable" as const), isochrone: async () => "unavailable" },
    placeDetails = { details: async () => NO_DETAILS, picture: async () => null, removeUnusedPictures: async () => {} },
    photoSearch = createPhotoSearch({}),
    pictures,
    isochroneMaxMinutes: maxMinutes = isochroneMaxMinutes({}),
    travelLimits: limits = travelLimits({}),
    travelSpeeds,
    ...loginSettings
  }: {
    clock?: Clock;
    testControls?: boolean;
    secureCookie?: boolean;
    geocoder?: Geocoder;
    router?: Router;
    placeDetails?: DetailsGateway;
    photoSearch?: PhotoSearchGateway;
    pictures?: PictureStore;
    isochroneMaxMinutes?: Record<TravelProfile, number>;
    travelLimits?: TravelLimits;
    travelSpeeds?: TravelSpeeds;
  } & Partial<LoginSettings> = {},
) {
  if (testControls) {
    console.warn(
      "WARNING: TEST_CONTROLS is on: anyone who can reach the API can shift its clock, lift login locks and slow down a session. Use this in the test stack only.",
    );
  }
  const settings = { ...defaultLoginSettings, ...loginSettings };
  const cookie = (value: string, extra = "") =>
    `${SESSION_COOKIE}=${value}; Path=/; HttpOnly; SameSite=Lax${secureCookie ? "; Secure" : ""}${extra}`;
  // The API decides when a session ends; the cookie only has to outlive it. 400 days is the
  // longest a browser keeps a cookie.
  const sessionStarted = (token: string) => cookie(token, "; Max-Age=34560000");

  /** A picture file no longer needed is removed; failing that is logged, never passed on. */
  const removePicture = (file: string) =>
    pictures
      ?.remove(file)
      .catch((error: unknown) => console.error(`example photo: ${file} not removed:`, error instanceof Error ? error.message : error));
  // The town at a place, for the default search words: asked once per place.
  const townAt = townFinder(
    (spot, timeoutMs) => geocoder.town(spot, timeoutMs),
    () => clock.now().getTime(),
  );
  /** After a stay, a POI or a trip was removed: their example photos go, with their files. */
  const removeUnusedPhotos = async () => {
    try {
      for (const file of await dropUnusedPhotos(db)) await removePicture(file);
    } catch (error) {
      console.error("example photos: clean-up failed:", error instanceof Error ? error.message : error);
    }
  };
  // How each failure of the photo search is answered.
  const photoRefusals = {
    off: [503, "example_photos_off"],
    busy: [429, "example_photos_busy"],
    timeout: [504, "example_photos_timeout"],
    failed: [502, "example_photos_failed"],
    unknown: [409, "example_photo_unknown"],
  } as const;

  // Test controls: how many milliseconds the requests under /trips of a session's cookie wait, as on a busy server.
  const tripDelays = new Map<string, number>();

  const handle = async (request: IncomingMessage, response: ServerResponse) => {
    // Every route matches on the path alone: a query string never changes which one answers.
    // Split by hand: `new URL` throws for `//` and tidies `/x/../trips` into `/trips`. Only the literal path counts.
    const [path = "", query] = (request.url ?? "").split(/\?(.*)/s);
    // Part of the CSRF protection: a form on another site cannot send JSON.
    const changesState = !["GET", "HEAD", "OPTIONS"].includes(request.method ?? "");
    if (changesState && !isJson(request)) {
      return sendError(response, 415, { code: "unsupported_media_type" });
    }
    /** The object in the request's body. Without one the refusal is sent and the answer is null. */
    const readObject = async () => {
      const body = (await readJson(request)) as Record<string, unknown> | null | undefined;
      if (typeof body === "object" && body !== null) return body;
      sendError(response, 400, { code: "invalid_request" });
      return null;
    };
    /** The object in the request's body, which may be left out: then an empty one. Any other body is refused, as it may have named an option. */
    const readOptionalObject = async () => {
      const body = await readJson(request, {});
      if (typeof body === "object" && body !== null && !Array.isArray(body)) return body as Record<string, unknown>;
      sendError(response, 400, { code: "invalid_request" });
      return null;
    };
    if (testControls && request.method === "POST" && path === "/test/clock/shift") {
      const seconds = ((await readJson(request)) as { seconds?: unknown } | null)?.seconds;
      if (typeof seconds !== "number" || !Number.isFinite(seconds) || seconds <= 0) {
        return sendError(response, 400, { code: "invalid_request" });
      }
      clock.shift(seconds * 1000);
      return sendJson(response, 200, { now: clock.now() });
    }
    if (testControls && request.method === "POST" && path === "/test/clock/reset") {
      clock.reset();
      return sendJson(response, 200, { now: clock.now() });
    }
    if (testControls && request.method === "POST" && path === "/test/login-attempts/clear") {
      await clearLoginAttempts(db);
      response.writeHead(204);
      return response.end();
    }
    if (testControls && request.method === "POST" && path === "/test/trips/delay") {
      const token = sessionToken(request);
      const ms = ((await readJson(request)) as { ms?: unknown } | null)?.ms;
      if (!token || typeof ms !== "number" || !Number.isInteger(ms) || ms < 0) return sendError(response, 400, { code: "invalid_request" });
      if (ms > 0) tripDelays.set(token, ms);
      else tripDelays.delete(token);
      response.writeHead(204);
      return response.end();
    }
    if (request.method === "GET" && path === HEALTH_PATH) {
      const database = await db.query("select 1").then(
        () => true,
        (error: unknown) => {
          console.error("database check failed:", error instanceof Error ? error.message : error);
          return false;
        },
      );
      // Public, so it says no more than this; a 503 lets an uptime check on the status code alone see it.
      response.writeHead(database ? 200 : 503, { "content-type": "text/plain; charset=utf-8" });
      return response.end(database ? "ok" : "unavailable");
    }
    if (request.method === "POST" && path === "/auth/login") {
      const body = (await readJson(request)) as Record<string, unknown> | null | undefined;
      if (typeof body !== "object" || body === null) {
        return sendError(response, 400, { code: "invalid_request" });
      }
      for (const field of ["username", "password"]) {
        const value = body[field];
        if (typeof value !== "string" || value === "") {
          return sendError(response, 400, { code: "validation_failed", field, reason: "required" });
        }
        // Also keeps anonymous visitors from making the API hash huge inputs.
        if (value.length > 200) {
          return sendError(response, 400, { code: "validation_failed", field, reason: "too_long" });
        }
      }
      if (controlCharacters.test(normalizeUsername(body.username as string))) {
        return sendError(response, 400, {
          code: "validation_failed",
          field: "username",
          reason: "invalid_characters",
        });
      }
      const session = await login(
        db,
        body.username as string,
        body.password as string,
        clientAddress(request),
        clock.now(),
        settings,
      );
      if (session === "locked") return sendError(response, 429, { code: "too_many_attempts" });
      if (session === "busy") return sendError(response, 503, { code: "busy" });
      if (!session) return sendError(response, 401, { code: "invalid_login" });
      return sendJson(response, 200, session.user, { "set-cookie": sessionStarted(session.token) });
    }
    if (request.method === "POST" && path === "/auth/logout") {
      const token = sessionToken(request);
      if (token) await logout(db, token);
      response.writeHead(204, { "set-cookie": cookie("", "; Max-Age=0") });
      return response.end();
    }
    if (request.method === "GET" && path === "/auth/me") {
      const token = sessionToken(request);
      const user = token ? await currentUser(db, token, clock.now(), settings.sessionMs) : null;
      if (!user) return sendError(response, 401, { code: "not_authenticated" });
      // With the settings the UI offers its choices from.
      const me: Me = { ...user, isochroneMaxMinutes: maxMinutes };
      return sendJson(response, 200, me);
    }
    if (request.method === "PUT" && path === "/auth/me") {
      // The session decides whose profile this is: the body cannot name another user.
      const token = sessionToken(request);
      if (!token || !(await currentUser(db, token, clock.now(), settings.sessionMs))) {
        return sendError(response, 401, { code: "not_authenticated" });
      }
      const body = (await readJson(request)) as Record<string, unknown> | null | undefined;
      if (typeof body !== "object" || body === null) {
        return sendError(response, 400, { code: "invalid_request" });
      }
      const invalid = (field: string, reason: string) =>
        sendError(response, 400, { code: "validation_failed", field, reason });
      const changes: ProfileChanges = {};
      if (body.name !== undefined) {
        const name = typeof body.name === "string" ? body.name.trim() : "";
        const problem = nameProblem(name);
        if (problem) return invalid("name", problem);
        changes.name = name;
      }
      // null means: follow the device.
      for (const [field, codes] of [["language", LANGUAGES], ["colorMode", COLOR_MODES]] as const) {
        const value = body[field];
        if (value === undefined) continue;
        if (value !== null && !(codes as readonly unknown[]).includes(value)) {
          return invalid(field, "invalid");
        }
        changes[field] = value as string | null;
      }
      if (body.theme !== undefined) {
        if (!(THEMES as readonly unknown[]).includes(body.theme)) return invalid("theme", "invalid");
        changes.theme = body.theme as string;
      }
      if (body.currentPassword !== undefined || body.newPassword !== undefined) {
        const current = body.currentPassword;
        if (typeof current !== "string" || current === "") return invalid("currentPassword", "required");
        if (current.length > 200) return invalid("currentPassword", "too_long");
        const problem = passwordProblem(body.newPassword);
        if (problem) return invalid("newPassword", problem);
        changes.password = { current, next: body.newPassword as string };
      }
      const user = await updateProfile(db, token, changes, clientAddress(request), clock.now(), settings);
      if (user === "locked") return sendError(response, 429, { code: "too_many_attempts" });
      if (user === "wrong_password") return invalid("currentPassword", "incorrect");
      if (!user) return sendError(response, 401, { code: "not_authenticated" });
      return sendJson(response, 200, user);
    }
    // User administration. There is no way to delete a user: deactivating is the only removal.
    // Only the one way of writing a number, so the own-account rule below can compare ids as text.
    const userId = /^\/users\/([1-9]\d{0,17})$/.exec(path)?.[1];
    if (
      (path === "/users" && (request.method === "GET" || request.method === "POST")) ||
      (userId && request.method === "PUT")
    ) {
      const token = sessionToken(request);
      const admin = token ? await sessionUser(db, token, clock.now(), settings.sessionMs) : null;
      if (!admin) return sendError(response, 401, { code: "not_authenticated" });
      if (!admin.user.isAdmin) return sendError(response, 403, { code: "forbidden" });
      if (request.method === "GET") return sendJson(response, 200, await listUsers(db, admin.id));
      const body = (await readJson(request)) as Record<string, unknown> | null | undefined;
      if (typeof body !== "object" || body === null) {
        return sendError(response, 400, { code: "invalid_request" });
      }
      const invalid = (field: string, reason: string) =>
        sendError(response, 400, { code: "validation_failed", field, reason });
      if (!userId) {
        const input = newUserInput(body);
        if ("field" in input) return invalid(input.field, input.reason);
        const user = await createUser(db, input.username, input.name, input.password);
        if (!user) return sendError(response, 409, { code: "username_taken" });
        return sendJson(response, 201, user);
      }
      const changes: UserChanges = {};
      if (body.password !== undefined) {
        const reason = passwordProblem(body.password);
        if (reason) return invalid("password", reason);
        changes.password = body.password as string;
      }
      for (const field of ["active", "isAdmin"] as const) {
        if (body[field] === undefined) continue;
        if (typeof body[field] !== "boolean") return invalid(field, "invalid");
        changes[field] = body[field];
      }
      if (userId === admin.id) {
        // So an active admin always exists, and a password of your own still needs the current one (the profile).
        if (changes.active === false) return invalid("active", "own_account");
        if (changes.isAdmin === false) return invalid("isAdmin", "own_account");
        if (changes.password !== undefined) return invalid("password", "own_account");
      }
      const user = await updateUser(db, userId, changes, admin.id, clock.now());
      if (user === "forbidden") return sendError(response, 403, { code: "forbidden" });
      if (!user) return sendError(response, 404, { code: "not_found" });
      return sendJson(response, 200, user);
    }
    // The POI categories: the list for every logged-in user, managing them for an admin.
    if (path === "/poi-categories" || path.startsWith("/poi-categories/")) {
      const token = sessionToken(request);
      const user = token ? await currentUser(db, token, clock.now(), settings.sessionMs) : null;
      if (!user) return sendError(response, 401, { code: "not_authenticated" });
      if (path === "/poi-categories" && request.method === "GET") return sendJson(response, 200, await listPoiCategories(db));
      if (!user.isAdmin) return sendError(response, 403, { code: "forbidden" });
      const answer = await categoryRoute(db, request.method, path.slice("/poi-categories".length), readObject);
      return answer && sendJson(response, answer.status, answer.body);
    }
    // Geocoding, for every logged-in user: search by name or address, and the address at a spot.
    if (path.startsWith("/geocode/")) {
      const token = sessionToken(request);
      if (!token || !(await currentUser(db, token, clock.now(), settings.sessionMs))) {
        return sendError(response, 401, { code: "not_authenticated" });
      }
      const searchParams = new URLSearchParams(query);
      const language = searchParams.get("lang") ?? undefined;
      if (request.method === "GET" && path === "/geocode/search") {
        const searched = (searchParams.get("q") ?? "").trim();
        if (searched === "" || searched.length > 200) {
          return sendError(response, 400, {
            code: "validation_failed",
            field: "q",
            reason: searched === "" ? "required" : "too_long",
          });
        }
        const found = await geocoder.search(searched, language);
        if (found === "unavailable") return sendError(response, 503, { code: "geocoding_unavailable" });
        return sendJson(response, 200, found);
      }
      if (request.method === "GET" && path === "/geocode/reverse") {
        // Read like pasted coordinates, so a missing, half or out-of-range pair is refused the same way.
        const spot = parseCoordinates(`${searchParams.get("lat")},${searchParams.get("lon")}`);
        if (!spot) return sendError(response, 400, { code: "invalid_coordinates" });
        return sendJson(response, 200, (await geocoder.reverse(spot, language)) ?? { name: null, address: null });
      }
      return sendError(response, 404, { code: "not_found" });
    }
    // Directions and reachability areas, for every logged-in user: the route between two points,
    // and the area reachable from one within some minutes, for a profile, as OpenRouteService
    // gives them. The speeds of a caravan and a camper are for trip legs only.
    if (path.startsWith("/routes/")) {
      const token = sessionToken(request);
      const session = token ? await sessionUser(db, token, clock.now(), settings.sessionMs) : null;
      if (!session) return sendError(response, 401, { code: "not_authenticated" });
      if (request.method !== "POST" || (path !== "/routes/directions" && path !== "/routes/isochrone")) {
        return sendError(response, 404, { code: "not_found" });
      }
      const body = (await readJson(request)) as Record<string, unknown> | null | undefined;
      if (typeof body !== "object" || body === null) return sendError(response, 400, { code: "invalid_request" });
      // Only the coordinates of a point are read, whatever else it has.
      const point = (value: unknown): Coordinates | null => {
        const { lat, lon } = (value ?? {}) as { lat?: unknown; lon?: unknown };
        return validCoordinates(lat, lon) ? { lat: lat as number, lon: lon as number } : null;
      };
      const profileRefused = () => sendError(response, 400, { code: "validation_failed", field: "profile", reason: "invalid" });
      if (path === "/routes/isochrone") {
        const location = point(body.location);
        if (!location) return sendError(response, 400, { code: "invalid_coordinates" });
        if (!(TRAVEL_PROFILES as readonly unknown[]).includes(body.profile)) return profileRefused();
        const profile = body.profile as TravelProfile;
        const { minutes } = body;
        // 5 up to the profile's most, in steps of 5.
        if (typeof minutes !== "number" || !Number.isInteger(minutes) || minutes < 5 || minutes > maxMinutes[profile] || minutes % 5 !== 0) {
          return sendError(response, 400, { code: "validation_failed", field: "minutes", reason: "invalid" });
        }
        const area = await router.isochrone(location, profile, minutes, session.id);
        if (area === "unavailable") return sendError(response, 503, { code: "routing_unavailable" });
        if (area === "no_route") return sendError(response, 422, { code: "no_route" });
        return sendJson(response, 200, { area });
      }
      const [from, to] = [point(body.from), point(body.to)];
      if (!from || !to) return sendError(response, 400, { code: "invalid_coordinates" });
      if (!(TRAVEL_PROFILES as readonly unknown[]).includes(body.profile)) return profileRefused();
      const route = await router.route(from, to, body.profile as TravelProfile, false, session.id);
      if (route === "unavailable") return sendError(response, 503, { code: "routing_unavailable" });
      if (route === "no_route") return sendError(response, 422, { code: "no_route" });
      return sendJson(response, 200, route);
    }
    // An invitation link: what it tells anyone who has it, and joining its trip: with a session as
    // that user, without one by signing up, the only way to an account without an admin.
    // An unknown, expired or revoked link, and one of a deleted trip, all get the same answer.
    const [, inviteToken, accepting] = /^\/invites\/([^/]+)(\/accept)?$/.exec(path) ?? [];
    if (inviteToken && request.method === (accepting ? "POST" : "GET")) {
      const invalid = () => sendError(response, 404, { code: "invite_invalid" });
      if (!accepting) {
        const info = await inviteInfo(db, inviteToken, clock.now());
        return info ? sendJson(response, 200, info) : invalid();
      }
      const token = sessionToken(request);
      const session = token ? await sessionUser(db, token, clock.now(), settings.sessionMs) : null;
      if (session) {
        const tripId = await acceptInvite(db, inviteToken, session.id, clock.now());
        return tripId ? sendJson(response, 200, { tripId }) : invalid();
      }
      // The link before the body, so a link that is not valid gets nothing but invite_invalid.
      if (!(await inviteInfo(db, inviteToken, clock.now()))) return invalid();
      const body = (await readJson(request)) as Record<string, unknown> | null | undefined;
      if (typeof body !== "object" || body === null) return sendError(response, 400, { code: "invalid_request" });
      const input = newUserInput(body);
      if ("field" in input) return sendError(response, 400, { code: "validation_failed", ...input });
      const joined = await signUp(db, inviteToken, input, clock.now(), settings.sessionMs);
      if (joined === "invite_invalid") return invalid();
      if (joined === "username_taken") return sendError(response, 409, { code: joined });
      return sendJson(response, 201, { tripId: joined.tripId }, { "set-cookie": sessionStarted(joined.session) });
    }
    // Trips. Anything under /trips needs a session first, so an anonymous visitor learns nothing about ids.
    if (path === "/trips" || path.startsWith("/trips/")) {
      const token = sessionToken(request);
      const delay = token && tripDelays.get(token);
      if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
      const session = token ? await sessionUser(db, token, clock.now(), settings.sessionMs) : null;
      if (!session) return sendError(response, 401, { code: "not_authenticated" });
      const { method } = request;
      const notFound = () => sendError(response, 404, { code: "not_found" });
      /** The trip in the request's body. Without a valid one the refusal is sent and the answer is null. */
      const readTrip = async () => {
        const body = await readObject();
        if (!body) return null;
        const input = tripInput(body);
        if (!("field" in input)) return input;
        sendError(response, 400, { code: "validation_failed", ...input });
        return null;
      };

      const user = { id: session.id, isAdmin: session.user.isAdmin };
      if (path === "/trips") {
        if (method === "GET") {
          // `all=true` is an admin's list of all trips; any other query is the user's own list.
          const all = new URLSearchParams(query).get("all") === "true";
          if (all && !user.isAdmin) return sendError(response, 403, { code: "forbidden" });
          return sendJson(response, 200, await listTrips(db, user, all));
        }
        if (method === "POST") {
          const input = await readTrip();
          return input && sendJson(response, 201, await createTrip(db, session.id, input));
        }
        return notFound();
      }

      // One trip and what is in it. Only the one way of writing a number, as for users.
      const [, tripId, inTrip = ""] = /^\/trips\/([1-9]\d{0,17})(\/.*)?$/.exec(path) ?? [];
      if (!tripId) return notFound();
      /**
       * Every route of a trip starts here, with what it is about to do: answers the trip, or null
       * after sending the refusal. Before the body is looked at, so someone without access learns
       * nothing from how it is refused.
       */
      const tripFor = async (action: TripAction) => {
        const trip = await accessTrip(db, user, tripId, action);
        if (trip === "not_found") notFound();
        else if (trip === "forbidden") sendError(response, 403, { code: "forbidden" });
        else return trip;
        return null;
      };

      if (inTrip === "") {
        if (method === "GET") {
          const trip = await tripFor("view");
          return trip && sendJson(response, 200, trip);
        }
        if (method === "PUT") {
          if (!(await tripFor("edit"))) return;
          const input = await readTrip();
          if (!input) return;
          const trip = await updateTrip(db, tripId, input);
          if (typeof trip === "string") return sendError(response, 409, { code: trip });
          return trip ? sendJson(response, 200, trip) : notFound();
        }
        if (method === "DELETE") {
          if (!(await tripFor("delete"))) return;
          await deleteTrip(db, tripId);
          await placeDetails.removeUnusedPictures();
          await removeUnusedPhotos();
          response.writeHead(204);
          return response.end();
        }
      }
      // The trip's optional home location: set or changed with PUT, removed with DELETE.
      if (inTrip === "/home") {
        if (method === "PUT") {
          if (!(await tripFor("edit"))) return;
          const body = await readObject();
          if (!body) return;
          const home = placeInput(body);
          if ("code" in home) return sendError(response, 400, home);
          const trip = await setHome(db, tripId, home);
          return trip ? sendJson(response, 200, trip) : notFound();
        }
        if (method === "DELETE") {
          if (!(await tripFor("edit"))) return;
          await setHome(db, tripId, null);
          response.writeHead(204);
          return response.end();
        }
      }
      // The trip's legs: the routes between home, the stays and the crossings' harbours, for the trip's travel mode.
      if (inTrip === "/legs" && method === "GET") {
        const trip = await tripFor("view");
        if (!trip) return;
        // Always an answer: a leg whose route cannot be had says so itself.
        const [stays, crossings] = await Promise.all([listStays(db, tripId), listCrossings(db, tripId)]);
        return sendJson(response, 200, await tripLegs(trip, journey(stays.filter(hasDates), crossings), router, travelSpeeds, session.id));
      }
      // The drives of a stay's options, each from the step before and to the step after: only asked for to compare them.
      const comparedStay = new RegExp(`^/stays/(${idRule})/options/drives$`).exec(inTrip)?.[1];
      if (comparedStay && method === "GET") {
        const trip = await tripFor("view");
        if (!trip) return;
        const [stays, crossings] = await Promise.all([listStays(db, tripId), listCrossings(db, tripId)]);
        const stay = stays.find(({ id }) => id === comparedStay);
        if (!stay) return notFound();
        return sendJson(response, 200, await optionDrives(trip, journey(stays.filter(hasDates), crossings), stay, router, travelSpeeds, session.id));
      }
      // The travel times from a stay to its POIs, by car, by bike and on foot.
      const travelStay = /^\/stays\/([1-9]\d{0,17})\/travel-times$/.exec(inTrip)?.[1];
      if (travelStay && method === "GET") {
        if (!(await tripFor("view"))) return;
        const stay = (await listStays(db, tripId)).find(({ id }) => id === travelStay);
        if (!stay) return notFound();
        // A stay without dates is no step of the journey: nothing is calculated from it.
        if (!hasDates(stay)) return sendJson(response, 200, []);
        const pois = (await listPois(db, tripId)).filter((poi) => poi.stayId === stay.id);
        // Always an answer: a pair whose travel time cannot be had says so itself.
        return sendJson(response, 200, await stayTravelTimes(stay, pois, router, limits, session.id));
      }
      // The example photo of a stay or POI (FR-19), and the trip's header photo (FR-82): whether photos
      // can be searched and the one chosen (GET), its bytes (GET /file), for whoever may view the trip;
      // a search (POST /search), a choice by Pixabay's id (PUT) and its removal (DELETE), for whoever may edit it.
      const photoRoute = new RegExp(`^/trips/${tripId}/(?:(stays|pois)/(${idRule})/example-photo|header-photo)(/file|/search)?$`).exec(path);
      if (photoRoute) {
        const [, photoTable, photoPlaceId, photoPart = ""] = photoRoute;
        const action = (
          { "GET ": "view", "PUT ": "edit", "DELETE ": "edit", "GET /file": "view", "POST /search": "edit" } as Record<string, TripAction | undefined>
        )[`${method} ${photoPart}`];
        if (!action) return notFound();
        const trip = await tripFor(action);
        if (!trip) return;
        const place = photoTable ? await photoPlace(db, photoTable as "stays" | "pois", tripId, photoPlaceId) : undefined;
        if (photoTable && !place) return notFound();
        const owner: PhotoOwner = place?.owner ?? { of: "trips", id: tripId };
        const refuse = (failure: keyof typeof photoRefusals) => sendError(response, photoRefusals[failure][0], { code: photoRefusals[failure][1] });
        if (method === "GET") {
          const stored = await storedPhoto(db, owner);
          if (!photoPart) {
            const state: ExamplePhotoState = { available: photoSearch.available, photo: stored && { photographer: stored.photographer, page: stored.page } };
            return sendJson(response, 200, state);
          }
          if (!stored) return notFound();
          return sendPicture(request, response, stored.file, stored.type, async () => pictures?.read(stored.file));
        }
        /** Whose photo a choice or removal is about: that of the option a stay's body names; undefined when the stay has no such option. */
        const ownerIn = async (body: Record<string, unknown>) => {
          const optionId = photoTable === "stays" ? optionIdInput(body) : undefined;
          return optionId === undefined ? owner : (await photoPlace(db, "stays", tripId, photoPlaceId!, optionId))?.owner;
        };
        if (method === "DELETE") {
          // Only a stay's body says anything.
          const body = photoTable === "stays" ? await readOptionalObject() : {};
          if (!body) return;
          const from = await ownerIn(body);
          if (!from) return notFound();
          const file = await dropPhoto(db, from);
          if (file) await removePicture(file);
          response.writeHead(204);
          return response.end();
        }
        const body = await readObject();
        if (!body) return;
        const invalid = (field: string, reason: string) => sendError(response, 400, { code: "validation_failed", field, reason });
        if (method === "POST") {
          // Left out or null: the default words, which are English.
          let words = "";
          let language = "en";
          if (body.words !== undefined && body.words !== null) {
            if (typeof body.words !== "string" || controlCharacters.test(body.words)) return invalid("words", "invalid");
            words = body.words.trim();
            if (words === "") return invalid("words", "required");
            if (words.length > MAX_PHOTO_WORDS) return invalid("words", "too_long");
            language = LANGUAGES.find((code) => code === body.language) ?? "en";
          }
          // Off: nothing is asked of anyone, the geocoder neither.
          if (!photoSearch.available) return refuse("off");
          // A trip's header photo: the trip's name, which its editor sees and can change in the chooser.
          words ||= place ? defaultWords(place.words, await townAt(place)) : trip.name;
          const photos = await photoSearch.search(tripId, words, language, session.id);
          return typeof photos === "string" ? refuse(photos) : sendJson(response, 200, { words, photos });
        }
        // A choice is only an id: where the photo is and whose it is the server knows from its own search.
        const { id } = body;
        if (typeof id !== "number" || !Number.isSafeInteger(id) || id <= 0) return invalid("id", id === undefined ? "required" : "invalid");
        const chosenFor = await ownerIn(body);
        if (!chosenFor) return notFound();
        // A header is as wide as a wide screen: Pixabay's 1280 pixel size; a place's photo is smaller.
        const photo = await photoSearch.download(tripId, id, photoTable ? "web" : "large");
        if (typeof photo === "string") return refuse(photo);
        let file: string;
        try {
          if (!pictures) throw new Error("no picture store");
          file = await pictures.save(photo.bytes, photo.type);
        } catch (error) {
          console.error("example photo: not stored:", error instanceof Error ? error.message : error);
          return sendError(response, 503, { code: "example_photo_not_stored" });
        }
        let replaced: string | null;
        try {
          replaced = await keepPhoto(db, chosenFor, { ...photo.credit, file, type: photo.type, pixabayId: photo.pixabayId });
        } catch (error) {
          // The place or trip went in the meantime, or the database failed: the new file is nobody's.
          await removePicture(file);
          if ((error as { code?: unknown }).code === "23503") return notFound();
          throw error;
        }
        if (replaced) await removePicture(replaced);
        return sendJson(response, 200, photo.credit);
      }
      // What OpenStreetMap and Wikidata know about the place of a stay or POI, in the UI language
      // `lang`: for whoever may view the trip, and fetched anew for whoever may edit it. Always an
      // answer: a place without details, or a service that fails, has all of them null. Of a stay
      // they are those of its option `optionId`, in the query or a refresh's body, or of its chosen one.
      const searchParams = new URLSearchParams(query);
      const optionAsked = { optionId: searchParams.get("optionId") ?? undefined };
      const [, table, placeId, refresh] =
        new RegExp(`^/trips/${tripId}/(stays|pois)/(${idRule})/details(/refresh)?$`).exec(path) ?? [];
      if (placeId && method === (refresh ? "POST" : "GET")) {
        if (!(await tripFor(refresh ? "edit" : "view"))) return;
        let optionId: string | undefined;
        if (table === "stays") {
          const body = refresh ? await readOptionalObject() : optionAsked;
          if (!body) return;
          optionId = optionIdInput(body);
        }
        const osm = await placeOsm(db, table as "stays" | "pois", tripId, placeId, optionId);
        if (osm === undefined) return notFound();
        const language = LANGUAGES.find((code) => code === searchParams.get("lang")) ?? "en";
        return sendJson(response, 200, osm ? await placeDetails.details(osm, language, !!refresh, session.id) : NO_DETAILS);
      }
      // The picture of the place of a stay or POI, for whoever may view the trip; of a stay that of its option
      // `optionId`, or of its chosen one. Nothing in the address names a file: it is found from the trip, the place and the database.
      const [, pictureTable, picturePlace] = new RegExp(`^/trips/${tripId}/(stays|pois)/(${idRule})/picture$`).exec(path) ?? [];
      if (picturePlace && method === "GET") {
        if (!(await tripFor("view"))) return;
        const osm = await placeOsm(db, pictureTable as "stays" | "pois", tripId, picturePlace, pictureTable === "stays" ? optionIdInput(optionAsked) : undefined);
        const picture = osm ? await placeDetails.picture(osm) : null;
        if (!picture) return notFound();
        // A refresh stores a new file under a new name.
        return sendPicture(request, response, picture.file, picture.type, () => picture.bytes());
      }
      // The trip's stays, crossings and POIs.
      for (const [prefix, route] of [["/stays", stayRoute], ["/crossings", crossingRoute], ["/pois", poiRoute]] as const) {
        if (inTrip !== prefix && !inTrip.startsWith(`${prefix}/`)) continue;
        const answer = await route(db, tripId, method, inTrip.slice(prefix.length), tripFor, readObject);
        if (!answer) return;
        // A stay or POI removed, or moved to another place: a picture nothing refers to any more goes.
        if ((method === "DELETE" || method === "PUT") && answer.status < 300) await placeDetails.removeUnusedPictures();
        if (method === "DELETE" && answer.status < 300) await removeUnusedPhotos();
        if (answer.body !== undefined) return sendJson(response, answer.status, answer.body);
        response.writeHead(answer.status);
        return response.end();
      }
      /** The permission, reader or writer, in the request's body. Without one the refusal is sent and the answer is null. */
      const readPermission = async () => {
        const body = await readObject();
        if (!body) return null;
        const permission = PERMISSIONS.find((code) => code === body.permission);
        if (permission) return permission;
        sendError(response, 400, {
          code: "validation_failed",
          field: "permission",
          reason: body.permission === undefined ? "required" : "invalid",
        });
        return null;
      };
      // Who is in the trip, for everyone in it; the members' ids only for whoever may manage them.
      if (inTrip === "/members" && method === "GET") {
        const trip = await tripFor("view");
        return trip && sendJson(response, 200, await listMembers(db, tripId, tripAccess(trip.role, "share") === "allowed"));
      }
      // One member, by user id: their permission changed, or removed with the trip's open links.
      const memberId = new RegExp(`^/members/(${idRule})$`).exec(inTrip)?.[1];
      if (memberId && method === "PUT") {
        if (!(await tripFor("share"))) return;
        const permission = await readPermission();
        if (!permission) return;
        if (!(await changeMember(db, tripId, memberId, permission))) return notFound();
        response.writeHead(204);
        return response.end();
      }
      if (memberId && method === "DELETE") {
        if (!(await tripFor("share"))) return;
        if (!(await removeMember(db, tripId, memberId, clock.now()))) return notFound();
        response.writeHead(204);
        return response.end();
      }
      // The trip's invitation links, without their tokens, for whoever may share the trip.
      if (inTrip === "/invites" && method === "GET") {
        return (await tripFor("share")) && sendJson(response, 200, await listInvites(db, tripId, clock.now()));
      }
      // A new invitation link, for readers or writers, for whoever may share the trip.
      if (inTrip === "/invites" && method === "POST") {
        if (!(await tripFor("share"))) return;
        const permission = await readPermission();
        return permission && sendJson(response, 201, await createInvite(db, tripId, session.id, permission, clock.now()));
      }
      // One link revoked, by its id: from then on it is invalid like an unknown one.
      const inviteId = new RegExp(`^/invites/(${idRule})$`).exec(inTrip)?.[1];
      if (inviteId && method === "DELETE") {
        if (!(await tripFor("share"))) return;
        if (!(await revokeInvite(db, tripId, inviteId, clock.now()))) return notFound();
        response.writeHead(204);
        return response.end();
      }
      return notFound();
    }
    sendError(response, 404, { code: "not_found" });
  };

  return async (request: IncomingMessage, response: ServerResponse) => {
    try {
      await handle(request, response);
    } catch (error) {
      // A password change, sign-up or new user that found the password checks' queue full: nothing failed, try again.
      if (error instanceof PasswordChecksBusy && !response.headersSent) return sendError(response, 503, { code: "busy" });
      // Without this, one failing request (the database is down, the client hung up) would stop
      // the whole API. Only the error's own message is logged: never the body, the cookie or an
      // invitation token, which is as good as the link.
      console.error(
        `${request.method} ${request.url?.replace(/^\/invites\/[^/?]+/, "/invites/…")} failed:`,
        error instanceof Error ? error.message : error,
      );
      if (response.headersSent) response.destroy();
      else sendError(response, 500, { code: "internal_error" });
    }
  };
}
