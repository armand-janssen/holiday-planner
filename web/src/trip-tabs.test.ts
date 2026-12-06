import { expect, test } from "vitest";
import { TRIP_TABS, tabAddress, tabFromAddress } from "./trip-tabs.ts";

test("the tab named in the address is the one shown", () => {
  for (const tab of TRIP_TABS) expect(tabFromAddress(tab, TRIP_TABS)).toBe(tab);
});

test("the tabs are the timeline first, then the route, the stays, the POIs and sharing", () => {
  expect(TRIP_TABS).toEqual(["timeline", "route", "stays", "pois", "sharing"]);
});

test("no tab, an unknown tab or a repeated parameter falls back to the first tab, the timeline", () => {
  expect(tabFromAddress(undefined, TRIP_TABS)).toBe("timeline");
  expect(tabFromAddress("", TRIP_TABS)).toBe("timeline");
  expect(tabFromAddress("photos", TRIP_TABS)).toBe("timeline");
  expect(tabFromAddress("STAYS", TRIP_TABS)).toBe("timeline");
  expect(tabFromAddress(["stays", "pois"], TRIP_TABS)).toBe("timeline");
});

test("a tab the role does not get falls back to the first tab", () => {
  expect(tabFromAddress("sharing", ["timeline", "route", "stays", "pois"])).toBe("timeline");
});

test("the address of a tab: the trip's own address for the first tab, with the tab for the others", () => {
  expect(tabAddress("12", "timeline")).toBe("/trips/12");
  expect(tabAddress("12", "route")).toBe("/trips/12?tab=route");
  expect(tabAddress("12", "stays")).toBe("/trips/12?tab=stays");
  expect(tabAddress("12", "pois")).toBe("/trips/12?tab=pois");
  expect(tabAddress("12", "sharing")).toBe("/trips/12?tab=sharing");
});

test("an address and back give the same tab", () => {
  for (const tab of TRIP_TABS) {
    const query = new URL(tabAddress("7", tab), "http://localhost").searchParams.get("tab") ?? undefined;
    expect(tabFromAddress(query, TRIP_TABS)).toBe(tab);
  }
});
