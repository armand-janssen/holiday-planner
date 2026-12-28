import { OTHER_CATEGORY, type PoiCategory, type PoiIcon } from "@holiday-planner/shared";
import type { Locale } from "./messages.ts";

/** A POI category as a page shows it: its name in the UI's language. A `disabled` one is only offered to a POI that has it. */
export type ShownCategory = { code: string; name: string; icon: PoiIcon; disabled: boolean };

/** The API's categories, in their order, with only what is shown in the UI's language. */
export const shownCategories = (categories: PoiCategory[], locale: Locale): ShownCategory[] =>
  categories.map(({ code, names, icon, disabled }) => ({ code, name: names[locale], icon, disabled }));

/**
 * The category with this code. The POIs and the categories are asked separately: for a POI with a
 * category made in between, "other" until the page is loaded again.
 */
export const categoryOf = (categories: ShownCategory[], code: string): ShownCategory =>
  categories.find((category) => category.code === code) ?? categories.find((category) => category.code === OTHER_CATEGORY)!;
