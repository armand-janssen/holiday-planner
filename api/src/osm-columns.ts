import type { MappedPlace, OsmRef } from "@holiday-planner/shared";

// The columns of a place that the options of a stay and POIs both have.

/** The OpenStreetMap object of a stay's or POI's place as the database has it: both null, or both set. */
export type OsmColumns = { osm_type: OsmRef["type"] | null; osm_id: number | null };

// The id as a number: pg gives a bigint as text. OpenStreetMap's ids are far below 2^53.
export const osmColumns = "osm_type, osm_id::float8 as osm_id";

export const toOsm = (row: OsmColumns): OsmRef | null => (row.osm_type === null ? null : { type: row.osm_type, id: row.osm_id! });

/** The whole place of a stay or POI as the database has it. */
export type PlaceColumns = OsmColumns & { name: string; lat: number; lon: number; address: string | null; maps_query: string | null };

export const placeColumns = `name, lat, lon, address, maps_query, ${osmColumns}`;

export const toPlace = (row: PlaceColumns): MappedPlace => ({
  name: row.name,
  lat: row.lat,
  lon: row.lon,
  osm: toOsm(row),
  address: row.address,
  mapsQuery: row.maps_query,
});
