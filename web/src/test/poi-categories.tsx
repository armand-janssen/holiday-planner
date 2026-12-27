import type { PoiCategory } from "@holiday-planner/shared";
import type { ComponentProps } from "react";
import { PoiCategories } from "../components/poi-categories.tsx";
import { Provider as AppProvider } from "../components/provider.tsx";
import type { Locale } from "../messages.ts";
import { shownCategories } from "../poi-categories.ts";

/** Some POI categories as the API gives them. The icon of a sight is not named as its code. */
export const apiCategories: PoiCategory[] = [
  { code: "museum", names: { nl: "Museum", en: "Museum" }, icon: "museum" },
  { code: "parking", names: { nl: "Parkeerplaats", en: "Parking" }, icon: "parking" },
  { code: "restaurant", names: { nl: "Restaurant", en: "Restaurant" }, icon: "restaurant" },
  { code: "sight", names: { nl: "Bezienswaardigheid", en: "Sight" }, icon: "castle" },
  { code: "viewpoint", names: { nl: "Uitzichtpunt", en: "Viewpoint" }, icon: "viewpoint" },
  { code: "shop", names: { nl: "Winkel", en: "Shop" }, icon: "shop" },
  { code: "other", names: { nl: "Anders", en: "Other" }, icon: "other" },
];

/** The app's provider with the POI categories a page gives its components, in the language `locale`. */
export function Provider({ locale = "en", children, ...props }: ComponentProps<typeof AppProvider> & { locale?: Locale }) {
  return (
    <AppProvider {...props}>
      <PoiCategories categories={shownCategories(apiCategories, locale)}>{children}</PoiCategories>
    </AppProvider>
  );
}
