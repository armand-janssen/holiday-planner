import type { PoiCategory, PoiIcon } from "@holiday-planner/shared";
import type { Locale } from "./messages.ts";

/** A POI category as a page shows it: its name in the UI's language. */
export type ShownCategory = { code: string; name: string; icon: PoiIcon };

/** The API's categories, in their order, with only what is shown in the UI's language. */
export const shownCategories = (categories: PoiCategory[], locale: Locale): ShownCategory[] =>
  categories.map(({ code, names, icon }) => ({ code, name: names[locale], icon }));

/**
 * The category with this code. The POIs and the categories are asked separately: for a POI with a
 * category made in between, the last one ("other") until the page is loaded again.
 */
export const categoryOf = (categories: ShownCategory[], code: string): ShownCategory =>
  categories.find((category) => category.code === code) ?? categories.at(-1)!;
