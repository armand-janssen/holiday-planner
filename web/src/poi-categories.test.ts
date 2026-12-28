import type { PoiCategory } from "@holiday-planner/shared";
import { expect, test } from "vitest";
import { categoryOf, shownCategories } from "./poi-categories.ts";

const all: PoiCategory[] = [
  { code: "beach", names: { nl: "Strand", en: "Beach" }, icon: "beach", disabled: false },
  { code: "other", names: { nl: "Anders", en: "Other" }, icon: "other", disabled: false },
];

test("the categories are shown in their order, by the name in the UI's language", () => {
  expect(shownCategories(all, "nl")).toEqual([
    { code: "beach", name: "Strand", icon: "beach", disabled: false },
    { code: "other", name: "Anders", icon: "other", disabled: false },
  ]);
  expect(shownCategories(all, "en").map(({ name }) => name)).toEqual(["Beach", "Other"]);
});

test("a category is found by its code; one the page does not know yet shows as 'other', wherever that is", () => {
  const shown = shownCategories([...all].reverse(), "nl");
  expect(categoryOf(shown, "beach").name).toBe("Strand");
  expect(categoryOf(shown, "made-just-now").name).toBe("Anders");
});
