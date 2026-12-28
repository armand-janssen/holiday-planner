import { MAX_ADDRESS_LENGTH, MAX_NOTES_LENGTH, MAX_URL_LENGTH, OSM_TYPES, isWebUrl, validCoordinates, type ApiError, type MappedPlace, type OsmRef, type Place } from "@holiday-planner/shared";
import { normalizeUsername } from "./auth.ts";

// PostgreSQL refuses a NUL byte, and no username or name has control characters.
export const controlCharacters = /[\u0000-\u001f\u007f]/;

/** The longest name a user, a trip or a place may have. */
export const MAX_NAME_LENGTH = 100;

/** Why a name (already trimmed) is refused, or null when it is fine. */
export const nameProblem = (name: string, maxLength = MAX_NAME_LENGTH) =>
  name === "" ? "required" : name.length > maxLength ? "too_long" : controlCharacters.test(name) ? "invalid_characters" : null;

/**
 * The place in a request body, or the error to answer with. Every endpoint that takes a place
 * (home, a stay, a POI) reads it here, so a missing or out-of-range `lat` or `lon` gives
 * `invalid_coordinates` everywhere.
 */
export function placeInput(body: Record<string, unknown>): Place | ApiError {
  const { lat, lon } = body;
  if (!validCoordinates(lat, lon)) return { code: "invalid_coordinates" };
  const name = typeof body.name === "string" ? body.name.trim() : "";
  const reason = nameProblem(name);
  if (reason) return { code: "validation_failed", field: "name", reason };
  return { name, lat: lat as number, lon: lon as number };
}

/**
 * The OpenStreetMap object of a stay's or POI's place in a request body: left out and null are
 * none. A node, way or relation with a positive whole id; anything else, also half of one, is refused.
 */
export function osmInput(value: unknown): OsmRef | null | ApiError {
  if (value === undefined || value === null) return null;
  const { type, id } = (typeof value === "object" ? value : {}) as { type?: unknown; id?: unknown };
  const known = OSM_TYPES.find((code) => code === type);
  if (!known || !Number.isSafeInteger(id) || (id as number) <= 0) return { code: "validation_failed", field: "osm", reason: "invalid" };
  return { type: known, id: id as number };
}

/** An optional text of a stay's or POI's place in a request body: trimmed, and null when left out, null or empty; or the error to answer with. */
function placeTextInput(body: Record<string, unknown>, field: "address" | "mapsQuery"): string | null | ApiError {
  const value = body[field] ?? "";
  const refused = (reason: string) => ({ code: "validation_failed", field, reason });
  if (typeof value !== "string") return refused("invalid");
  const text = value.trim();
  if (text.length > MAX_ADDRESS_LENGTH) return refused("too_long");
  return controlCharacters.test(text) ? refused("invalid_characters") : text || null;
}

/** The place of a stay or POI in a request body, with its OpenStreetMap object, its address and its text for Google Maps, or the error to answer with. */
export function mappedPlaceInput(sent: unknown): MappedPlace | ApiError {
  const body = typeof sent === "object" && sent !== null ? (sent as Record<string, unknown>) : {};
  // Without a place there are no coordinates either.
  const place = placeInput(body);
  if ("code" in place) return place;
  const osm = osmInput(body.osm);
  if (osm && "code" in osm) return osm;
  const address = placeTextInput(body, "address");
  if (address && typeof address === "object") return address;
  const mapsQuery = placeTextInput(body, "mapsQuery");
  if (mapsQuery && typeof mapsQuery === "object") return mapsQuery;
  // The text belongs to the found object: a place that was moved has neither.
  if (mapsQuery && !osm) return { code: "validation_failed", field: "mapsQuery", reason: "invalid" };
  return { ...place, osm, address, mapsQuery };
}

/** An optional text of a POI or an option of a stay in a request body: trimmed, and null when left out, null or empty; or the error to answer with. */
function textInput(body: Record<string, unknown>, field: "url" | "notes", maxLength: number, valid: (text: string) => boolean): string | null | ApiError {
  const value = body[field] ?? "";
  const refused = (reason: string) => ({ code: "validation_failed", field, reason });
  if (typeof value !== "string") return refused("invalid");
  const text = value.trim();
  if (text.length > maxLength) return refused("too_long");
  return text === "" || valid(text) ? text || null : refused("invalid");
}

/** The website of a POI or an option of a stay in a request body, or the error to answer with. */
export const urlInput = (body: Record<string, unknown>) => textInput(body, "url", MAX_URL_LENGTH, (url) => !controlCharacters.test(url) && isWebUrl(url));

/** The notes of a POI or an option of a stay in a request body, or the error to answer with. Notes have line breaks; PostgreSQL refuses a NUL byte. */
export const notesInput = (body: Record<string, unknown>) => textInput(body, "notes", MAX_NOTES_LENGTH, (notes) => !notes.includes("\u0000"));

/** Why a new password is refused, or null when it is fine. */
export const passwordProblem = (password: unknown) =>
  typeof password !== "string" || password === ""
    ? "required"
    : password.length > 200
      ? "too_long"
      : password.length < 10
        ? "too_short"
        : null;

/** A new user: the username trimmed and lowercased, the name trimmed. */
export type NewUser = { username: string; name: string; password: string };

/**
 * The new user in a request body, or the first field that is refused and why. The one check for
 * an admin's new user and a sign-up through an invitation link.
 */
export function newUserInput(body: Record<string, unknown>): NewUser | { field: string; reason: string } {
  const username = typeof body.username === "string" ? normalizeUsername(body.username) : "";
  const usernameReason =
    username === ""
      ? "required"
      : username.length < 3
        ? "too_short"
        : username.length > 30
          ? "too_long"
          : /^[a-z0-9._-]+$/.test(username)
            ? null
            : "invalid_characters";
  if (usernameReason) return { field: "username", reason: usernameReason };
  const name = typeof body.name === "string" ? body.name.trim() : "";
  const nameReason = nameProblem(name);
  if (nameReason) return { field: "name", reason: nameReason };
  const passwordReason = passwordProblem(body.password);
  if (passwordReason) return { field: "password", reason: passwordReason };
  return { username, name, password: body.password as string };
}
