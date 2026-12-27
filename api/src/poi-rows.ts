import type { Poi } from "@holiday-planner/shared";
import { placeColumns, toPlace, type PlaceColumns } from "./osm-columns.ts";

// A POI as the database has it, for `pois.ts` and `days.ts` alike.

export type PoiRow = PlaceColumns & {
  id: string;
  stay_id: string | null;
  category: Poi["category"];
  url: string | null;
  notes: string | null;
  source: Poi["source"];
  day: string | null;
  day_order: number | null;
};

// The day as text, as the dates of stays.
export const poiColumns = `id, stay_id, category, url, notes, source, day::text, day_order, ${placeColumns}`;

export const toPoi = (row: PoiRow): Poi => ({
  id: row.id,
  place: toPlace(row),
  category: row.category,
  url: row.url,
  notes: row.notes,
  source: row.source,
  stayId: row.stay_id,
  day: row.day,
  dayOrder: row.day_order,
});
