import { fromLonLat, validCoordinates, type Coordinates, type FoundPlace } from "@holiday-planner/shared";
import { controlCharacters, MAX_NAME_LENGTH, osmInput } from "./validation.ts";

// The geocoding gateway: every call to Photon is made here, and nothing of Photon's own answer
// leaves this file.

/** Search by name or address, and the address at a spot. */
export type Geocoder = {
  /** The places that match `query`, best first, or "unavailable" when Photon fails or is too slow. */
  search(query: string, language?: string): Promise<FoundPlace[] | "unavailable">;
  /** A name for the spot, from the address there. Null when there is none or Photon fails: never an error. */
  reverse(spot: Coordinates, language?: string): Promise<string | null>;
  /** The town at the spot, in English, given at most `timeoutMs`. Null when there is none or Photon fails: never an error. */
  town(spot: Coordinates, timeoutMs: number): Promise<string | null>;
};

// Photon's public instance refuses a language it has no names in (HTTP 400). Of the UI's
// languages it has only English; without a language it gives the names as they are locally.
const PHOTON_LANGUAGES = ["en"];
const MAX_RESULTS = 5;
// The kinds of place that are a town themselves.
const TOWN_TYPES = ["city", "town", "village"];

/** One feature of Photon's answer as a place, with its city. Null when it has no name or no location on earth. */
function readFeature(feature: unknown): (FoundPlace & { city: string }) | null {
  const { properties, geometry } = (feature ?? {}) as {
    properties?: Record<string, unknown> | null;
    geometry?: { coordinates?: unknown } | null;
  };
  const text = (key: string) => {
    const value = properties?.[key];
    return typeof value === "string" ? value.replace(new RegExp(controlCharacters, "g"), " ").trim() : "";
  };
  const join = (parts: string[], separator: string) => parts.filter(Boolean).join(separator);
  const [lon, lat] = Array.isArray(geometry?.coordinates) ? (geometry.coordinates as unknown[]) : [];
  if (!validCoordinates(lat, lon)) return null;
  const address = join([text("street"), text("housenumber")], " ");
  const name = text("name") || address;
  if (!name) return null;
  const city = text("city");
  // The object the details are looked up by; anything Photon gives that is not one is none.
  const osm = osmInput({ type: properties?.osm_type, id: properties?.osm_id });
  return {
    name: name.slice(0, MAX_NAME_LENGTH),
    description: join(
      [name === address ? "" : address, join([text("postcode"), city], " "), text("state"), text("country")],
      ", ",
    ),
    ...fromLonLat([lon as number, lat as number]),
    osm: osm && "code" in osm ? null : osm,
    city,
  };
}

/** The gateway to the Photon at `baseUrl`, which gets `timeoutMs` to answer. */
export function createGeocoder(baseUrl: string, timeoutMs = 5000): Geocoder {
  /** The features Photon answers with, or null when it fails in any way. */
  async function ask(endpoint: "api" | "reverse", parameters: Record<string, string>, language?: string, limitMs = timeoutMs) {
    try {
      // Only the configured address decides host and path: what the user typed goes into encoded parameters.
      const url = new URL(baseUrl);
      url.pathname = `${url.pathname.replace(/\/$/, "")}/${endpoint}`;
      if (language && PHOTON_LANGUAGES.includes(language)) parameters.lang = language;
      url.search = new URLSearchParams(parameters).toString();
      // The time limit covers reading the answer too.
      const response = await fetch(url, { signal: AbortSignal.timeout(limitMs) });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const { features } = (await response.json()) as { features?: unknown };
      if (!Array.isArray(features)) throw new Error("an answer without features");
      return features as unknown[];
    } catch (error) {
      // Logged with its cause, never passed on: Photon's own words are not for the client.
      console.error(`Photon /${endpoint} failed:`, error instanceof Error ? error.message : error);
      return null;
    }
  }

  return {
    async search(query, language) {
      const features = await ask("api", { q: query, limit: String(MAX_RESULTS) }, language);
      if (!features) return "unavailable";
      return features
        .map(readFeature)
        .filter((place) => place !== null)
        .slice(0, MAX_RESULTS)
        .map(({ name, description, lat, lon, osm }) => ({ name, description, lat, lon, osm }));
    },
    async reverse({ lat, lon }, language) {
      const features = await ask("reverse", { lat: String(lat), lon: String(lon), limit: "1" }, language);
      const nearest = readFeature(features?.[0]);
      if (!nearest) return null;
      return (nearest.city && nearest.city !== nearest.name ? `${nearest.name}, ${nearest.city}` : nearest.name).slice(0, MAX_NAME_LENGTH);
    },
    async town({ lat, lon }, limitMs) {
      const features = await ask("reverse", { lat: String(lat), lon: String(lon), limit: "1" }, "en", limitMs);
      const nearest = readFeature(features?.[0]);
      if (!nearest) return null;
      // The nearest place may be the town itself, which has no city of its own.
      const { type, osm_key, osm_value } = ((features![0] as { properties?: Record<string, unknown> }).properties ?? {}) as Record<string, unknown>;
      const isTown = TOWN_TYPES.includes(String(type)) || (osm_key === "place" && TOWN_TYPES.includes(String(osm_value)));
      return (nearest.city || (isTown ? nearest.name : "")).slice(0, MAX_NAME_LENGTH) || null;
    },
  };
}
