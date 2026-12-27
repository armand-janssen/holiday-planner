import type { PoiCategory } from "@holiday-planner/shared";
import type { Db } from "./auth.ts";

/** The categories a POI can have, in their order. */
export async function listPoiCategories(db: Db): Promise<PoiCategory[]> {
  const found = await db.query<PoiCategory>(
    "select code, json_build_object('nl', name_nl, 'en', name_en) as names, icon from poi_categories order by position",
  );
  return found.rows;
}
