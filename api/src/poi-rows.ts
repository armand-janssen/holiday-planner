import type { Poi } from "@holiday-planner/shared";
import { osmColumns, toOsm, type OsmColumns } from "./osm-columns.ts";

// A POI as the database has it, for `pois.ts` and `days.ts` alike.

export type PoiRow = OsmColumns & {
  id: string;
  stay_id: string | null;
  name: string;
  lat: number;
  lon: number;
  category: Poi["category"];
  url: string | null;
  notes: string | null;
  source: Poi["source"];
  day: string | null;
  day_order: number | null;
};

// The day as text, as the dates of stays.
export const poiColumns = `id, stay_id, name, lat, lon, category, url, notes, source, day::text, day_order, ${osmColumns}`;

export const toPoi = (row: PoiRow): Poi => ({
  id: row.id,
  place: { name: row.name, lat: row.lat, lon: row.lon, osm: toOsm(row) },
  category: row.category,
  url: row.url,
  notes: row.notes,
  source: row.source,
  stayId: row.stay_id,
  day: row.day,
  dayOrder: row.day_order,
});
