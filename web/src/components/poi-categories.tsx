"use client";

import { createContext, useContext, type ReactNode } from "react";
import type { ShownCategory } from "../poi-categories.ts";

const Categories = createContext<ShownCategory[] | null>(null);

/** Gives everything in it the POI categories, in their order, in the UI's language: a page asks the API for them once. */
export function PoiCategories({ categories, children }: { categories: ShownCategory[]; children: ReactNode }) {
  return <Categories.Provider value={categories}>{children}</Categories.Provider>;
}

/** The POI categories of the page, in their order. */
export function usePoiCategories(): ShownCategory[] {
  const categories = useContext(Categories);
  if (!categories) throw new Error("usePoiCategories: no PoiCategories around this component");
  return categories;
}
