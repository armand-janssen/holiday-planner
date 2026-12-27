import type { Place } from "./coordinates.ts";

/** The kinds of OpenStreetMap object, as Photon and Nominatim write them: node, way, relation. */
export const OSM_TYPES = ["N", "W", "R"] as const;

export type OsmType = (typeof OSM_TYPES)[number];

/** The OpenStreetMap object a place was found as in the place search. */
export type OsmRef = { type: OsmType; id: number };

/**
 * The longest address of a place, and the longest text it is looked up by in Google Maps: encoded, a
 * text of this length stays within the 2048 characters Google allows a link.
 */
export const MAX_ADDRESS_LENGTH = 200;

/**
 * A place of a stay or POI. `osm` is its OpenStreetMap object when it was chosen from the search, else
 * null. `mapsQuery` is the text Google Maps looks it up by, its name and address as found; only with an
 * `osm`, and null when the search knew no city. `address` is the user's to change, or null.
 */
export type MappedPlace = Place & { osm: OsmRef | null; address: string | null; mapsQuery: string | null };

/**
 * The credit of a place's picture from Wikimedia Commons, as plain text: who made it, its licence's
 * short name, and where the licence and the file's page on Commons are (null when Commons gives none).
 * The picture itself is served by the API, never by Commons.
 */
export type PlacePicture = { author: string; licence: string; licenceUrl: string | null; page: string | null };

/**
 * What OpenStreetMap, Wikidata and Wikimedia Commons know about a place: a description in the
 * language asked for (else English), the website and the opening hours as OpenStreetMap writes
 * them, and the credit of its picture. Null each when unknown; all null is "no details".
 */
export type PlaceDetails = { description: string | null; website: string | null; openingHours: string | null; picture: PlacePicture | null };

export const NO_DETAILS: PlaceDetails = { description: null, website: null, openingHours: null, picture: null };

/** Whether `url` is a page on Wikimedia Commons over https: only such a page is a picture's source link. */
export const isCommonsPage = (url: unknown): url is string => typeof url === "string" && url.startsWith("https://commons.wikimedia.org/");
