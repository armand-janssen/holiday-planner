import type { Place } from "./coordinates.ts";

/** The kinds of OpenStreetMap object, as Photon and Nominatim write them: node, way, relation. */
export const OSM_TYPES = ["N", "W", "R"] as const;

export type OsmType = (typeof OSM_TYPES)[number];

/** The OpenStreetMap object a place was found as in the place search. */
export type OsmRef = { type: OsmType; id: number };

/** A place of a stay or POI: with its OpenStreetMap object when it was chosen from the search, else null. */
export type MappedPlace = Place & { osm: OsmRef | null };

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
