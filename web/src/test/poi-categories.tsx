import type { PoiCategory } from "@holiday-planner/shared";
import type { ComponentProps } from "react";
import { PoiCategories } from "../components/poi-categories.tsx";
import { Provider as AppProvider } from "../components/provider.tsx";
import type { Locale } from "../messages.ts";
import { shownCategories } from "../poi-categories.ts";

/** Some POI categories as the API gives them. The icon of a sight is not named as its code. */
export const apiCategories: PoiCategory[] = [
  { code: "museum", names: { nl: "Museum", en: "Museum" }, icon: "museum", disabled: false },
  { code: "parking", names: { nl: "Parkeerplaats", en: "Parking" }, icon: "parking", disabled: false },
  { code: "restaurant", names: { nl: "Restaurant", en: "Restaurant" }, icon: "restaurant", disabled: false },
  { code: "sight", names: { nl: "Bezienswaardigheid", en: "Sight" }, icon: "castle", disabled: false },
  { code: "viewpoint", names: { nl: "Uitzichtpunt", en: "Viewpoint" }, icon: "viewpoint", disabled: false },
  { code: "shop", names: { nl: "Winkel", en: "Shop" }, icon: "shop", disabled: false },
  { code: "other", names: { nl: "Anders", en: "Other" }, icon: "other", disabled: false },
];

/** The app's provider with the POI categories a page gives its components, in the language `locale`; the one with the code `disabled` disabled. */
export function Provider({ locale = "en", disabled, children, ...props }: ComponentProps<typeof AppProvider> & { locale?: Locale; disabled?: string }) {
  return (
    <AppProvider {...props}>
      <PoiCategories categories={shownCategories(apiCategories.map((category) => ({ ...category, disabled: category.code === disabled })), locale)}>{children}</PoiCategories>
    </AppProvider>
  );
}
