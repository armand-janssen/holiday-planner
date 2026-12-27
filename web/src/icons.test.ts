import { POI_CATEGORIES, STAY_TYPES, TRAVEL_MODES } from "@holiday-planner/shared";
import { expect, test } from "vitest";
import { actionIcons, homeIcon, poiCategoryIcons, rowIcons, sectionIcons, stayTypeIcons, tabIcons, travelModeIcons } from "./icons.ts";
import { TRIP_TABS } from "./trip-tabs.ts";

// A Lucide icon is a React component (an object made by forwardRef).
const isIcon = (icon: unknown) => typeof icon === "object" && icon !== null && "render" in icon;

test("every stay type, POI category, travel mode and tab, and home, has an icon", () => {
  for (const type of STAY_TYPES) expect(isIcon(stayTypeIcons[type]), type).toBe(true);
  for (const category of POI_CATEGORIES) expect(isIcon(poiCategoryIcons[category]), category).toBe(true);
  for (const mode of TRAVEL_MODES) expect(isIcon(travelModeIcons[mode]), mode).toBe(true);
  for (const tab of TRIP_TABS) expect(isIcon(tabIcons[tab]), tab).toBe(true);
  expect(isIcon(homeIcon)).toBe(true);
});

test("every listed action has an icon", () => {
  for (const action of ["edit", "delete", "remove", "add", "refresh", "close", "search", "openInGoogleMaps", "wholeTrip", "showOnMap", "back", "select"] as const)
    expect(isIcon(actionIcons[action]), action).toBe(true);
});

test("kinds of place that look different on the map look different in a list", () => {
  expect(new Set(Object.values(stayTypeIcons)).size).toBe(STAY_TYPES.length);
  expect(new Set(Object.values(poiCategoryIcons)).size).toBe(POI_CATEGORIES.length);
  expect(new Set(Object.values(travelModeIcons)).size).toBe(TRAVEL_MODES.length);
});

test("every section of the trip, stay, POI and users pages and every kind of row without a kind of place has an icon", () => {
  for (const section of ["home", "route", "legs", "stays", "crossings", "pois", "members", "links", "placeDetails", "reachability", "days", "newUser"] as const) expect(isIcon(sectionIcons[section]), section).toBe(true);
  for (const row of ["leg", "crossing", "member", "invite", "trip", "user", "day", "gap"] as const) expect(isIcon(rowIcons[row]), row).toBe(true);
  // A row's icon tells its kind: no two kinds share one.
  expect(new Set(Object.values(rowIcons)).size).toBe(Object.keys(rowIcons).length);
});
