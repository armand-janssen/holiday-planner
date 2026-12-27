// The one coordinate helper (NFR-09). Everywhere else a location is separate `lat` and `lon`
// fields; the array orders [lat, lon] (Leaflet) and [lon, lat] (GeoJSON, OpenRouteService)
// exist only here.

import type { MappedPlace } from "./place-details.ts";

/** A location on earth, in decimal degrees. */
export type Coordinates = { lat: number; lon: number };

const number = String.raw`-?\d+(?:\.\d+)?`;
const pasted = new RegExp(String.raw`^\s*(${number})(?:\s*,\s*|\s+)(${number})\s*$`);

/**
 * The location in text like `52.3600, 4.8852` or `52.36 4.8852`: latitude then longitude, with a
 * decimal point. Null for anything else.
 */
export function parseCoordinates(text: string): Coordinates | null {
  const [, lat, lon] = pasted.exec(text) ?? [];
  if (lat === undefined) return null;
  const coordinates = { lat: Number(lat), lon: Number(lon) };
  return validCoordinates(coordinates.lat, coordinates.lon) ? coordinates : null;
}

/** Whether `lat` and `lon` are numbers that lie on earth: latitude -90 to 90, longitude -180 to 180. */
export const validCoordinates = (lat: unknown, lon: unknown) =>
  typeof lat === "number" && typeof lon === "number" && Math.abs(lat) <= 90 && Math.abs(lon) <= 180;

/** A place: a location with the name the user sees. */
export type Place = Coordinates & { name: string };

/**
 * A place found by searching. The description (postcode, city, country) tells places with the same
 * name apart; the rest is what is saved with the place when it is chosen.
 */
export type FoundPlace = MappedPlace & { description: string };

/** [lat, lon], the order Leaflet uses. */
export const toLatLon = ({ lat, lon }: Coordinates): [number, number] => [lat, lon];

/** [lon, lat], the order GeoJSON and OpenRouteService use. */
export const toLonLat = ({ lat, lon }: Coordinates): [number, number] => [lon, lat];

export const fromLatLon = ([lat, lon]: readonly [number, number]): Coordinates => ({ lat, lon });

export const fromLonLat = ([lon, lat]: readonly [number, number]): Coordinates => ({ lat, lon });

/**
 * The name of a place until the user types one: its coordinates with 5 decimals (about 1 m),
 * written the way `parseCoordinates` reads them.
 */
export const coordinatesName = ({ lat, lon }: Coordinates) => `${lat.toFixed(5)}, ${lon.toFixed(5)}`;

// 5 decimals (about 1 m). Adding 0 turns a negative zero into zero.
const rounded = (value: number) => Math.round(value * 1e5) / 1e5 + 0;

/** The location rounded to 5 decimals (about 1 m): what the route cache tells places apart by. */
export const roundCoordinates = ({ lat, lon }: Coordinates): Coordinates => ({ lat: rounded(lat), lon: rounded(lon) });

// `toFixed` alone rounds and never writes exponent notation; rounded first, the text is never "-0.00000".
const degrees = (value: number) => rounded(value).toFixed(5);

/**
 * The address that shows this place in Google Maps, without a route: looked up by its `mapsQuery`,
 * else its location. Only a link: no API key, no request from the app. Whatever the text holds, it
 * is only ever the search term.
 */
export const googleMapsUrl = ({ lat, lon, mapsQuery }: Coordinates & Partial<Pick<MappedPlace, "mapsQuery">>) =>
  `https://www.google.com/maps/search/?api=1&${mapsQuery ? new URLSearchParams({ query: mapsQuery }) : `query=${degrees(lat)},${degrees(lon)}`}`;

// The mean radius of the earth.
const EARTH_RADIUS_KM = 6371;
const radians = (degrees: number) => (degrees * Math.PI) / 180;

/** The straight-line distance in km between two locations: over the surface of the earth (haversine), not over roads. */
export function distanceKm(from: Coordinates, to: Coordinates): number {
  const half = (a: number, b: number) => Math.sin(radians(b - a) / 2) ** 2;
  const h = half(from.lat, to.lat) + Math.cos(radians(from.lat)) * Math.cos(radians(to.lat)) * half(from.lon, to.lon);
  // Rounding can push h a hair over 1 for opposite points.
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.sqrt(Math.min(1, h)));
}
