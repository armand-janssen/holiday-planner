import { cleanup, render, screen, within } from "@testing-library/react";
import type { Poi, Stay } from "@holiday-planner/shared";
import { afterEach, expect, test } from "vitest";
import en from "../../../locales/en.json";
import nl from "../../../locales/nl.json";
import { PoiList } from "./poi-list.tsx";
import { Provider } from "../test/poi-categories.tsx";
import { withOption } from "../test/with-option.ts";

afterEach(cleanup);

const poi = (id: string, name: string, lat: number, lon: number, category: Poi["category"] = "museum"): Poi => ({
  id,
  place: { name, lat, lon, osm: null, address: null, mapsQuery: null },
  category,
  url: null,
  notes: null,
  source: "search",
  stayId: null,
  day: null,
  dayOrder: null,
});
const stay = (id: string, name: string, lat: number, lon: number): Stay =>
  withOption({
    id,
    type: "camping",
    place: { name, lat, lon, osm: null, address: null, mapsQuery: null },
    arrivalDate: "2026-07-05",
    departureDate: "2026-07-08",
  });
const items = () => screen.getAllByRole("listitem").filter((item) => item.parentElement?.getAttribute("aria-label") === "POIs");

test("in the default theme each POI's link to Google Maps is its icon alone, still found by its role and name (FR-74)", () => {
  render(
    <Provider locale="nl">
      <PoiList tripId="7" pois={[poi("3", "Rijks", 52.36, 4.8852)]} label="POIs" mapMessages={nl.map} messages={nl.pois} locale="nl" />
    </Provider>,
  );
  const link = screen.getByRole("link", { name: "Openen in Google Maps: Rijks" });
  expect(link.textContent).toBe("");
  expect(items().map((item) => item.textContent)).toEqual(["RijksMuseum"]);
});

test("each POI is listed with its name as a link to its page and its category in the language of the UI", () => {
  const name = `<b>Rijks & "zo"</b>`;
  // Also in a theme whose row actions show their text (FR-74) the link to Google Maps is its icon alone in a list (#211).
  render(
    <Provider theme="beach" locale="nl">
      <PoiList tripId="7" pois={[poi("3", name, 52.36, 4.8852), poi("4", "P+R", 52.3, 4.9, "parking")]} label="POIs" mapMessages={nl.map} messages={nl.pois} locale="nl" />
    </Provider>,
  );
  expect(items().map((item) => item.textContent)).toEqual([`${name}Museum`, "P+RParkeerplaats"]);
  expect(screen.getByRole("link", { name }).getAttribute("href")).toBe("/trips/7/pois/3");
  // Each POI has its own link to Google Maps, in the order of the list.
  const toGoogleMaps = [screen.getByRole("link", { name: `Openen in Google Maps: ${name}` }), screen.getByRole("link", { name: "Openen in Google Maps: P+R" })];
  expect(toGoogleMaps.map((link) => link.getAttribute("href"))).toEqual([
    "https://www.google.com/maps/search/?api=1&query=52.36000,4.88520",
    "https://www.google.com/maps/search/?api=1&query=52.30000,4.90000",
  ]);
  expect(toGoogleMaps.map((link) => `${link.getAttribute("target")} ${link.getAttribute("rel")}`)).toEqual(Array(2).fill("_blank noopener noreferrer"));
});

test("with stays, each POI shows its straight-line distance to every stay, in km with one decimal in the number format of the language", () => {
  // Amsterdam to Paris is 429.9 km in a straight line; one degree north is 111.2 km.
  const pois = [poi("3", "Amsterdam", 52.3676, 4.9041), poi("4", "Evenaar", 0, 0)];
  const stays = [stay("1", "Parijs", 48.8566, 2.3522), stay("2", `<i>Noord & "zo"</i> $&`, 1, 0), stay("3", "Amsterdam zelf", 52.3676, 4.9041)];
  const { unmount } = render(
    <Provider>
      <PoiList tripId="7" pois={pois} stays={stays} label="POIs" mapMessages={en.map} messages={en.pois} locale="en" />
    </Provider>,
  );
  const distances = (item: HTMLElement) => within(item).getAllByRole("listitem").map((line) => line.textContent);
  expect(distances(items()[0])).toEqual(["Parijs: 429.9 km", expect.stringMatching(/^<i>Noord & "zo"<\/i> \$&: 5,7\d\d\.\d km$/), "Amsterdam zelf: 0.0 km"]);
  expect(distances(items()[1])[1]).toBe(`<i>Noord & "zo"</i> $&: 111.2 km`);
  unmount();

  render(
    <Provider locale="nl">
      <PoiList tripId="7" pois={pois} stays={stays} label="POIs" mapMessages={nl.map} messages={nl.pois} locale="nl" />
    </Provider>,
  );
  expect(distances(items()[0])[0]).toBe("Parijs: 429,9 km");
  expect(distances(items()[0])[1]).toMatch(/: 5\.7\d\d,\d km$/);
});

test("without stays there are no distances", () => {
  render(
    <Provider>
      <PoiList tripId="7" pois={[poi("3", "Amsterdam", 52.3676, 4.9041)]} stays={[]} label="POIs" mapMessages={en.map} messages={en.pois} locale="en" />
    </Provider>,
  );
  expect(screen.getAllByRole("listitem")).toHaveLength(1);
  expect(screen.getAllByRole("list")).toHaveLength(1);
});

test("each POI is the shared row with its category's icon first, its category a chip", () => {
  render(
    <Provider>
      <PoiList tripId="7" pois={[poi("3", "Rijks", 52.36, 4.8852, "parking")]} label="POIs" mapMessages={en.map} messages={en.pois} locale="en" />
    </Provider>,
  );
  const [row] = items();
  expect(row!.dataset.block).toBe("row");
  expect(row!.firstElementChild!.querySelector("svg")).toBeTruthy();
  expect(within(row!).getByText("Parking").closest("[data-block]")?.getAttribute("data-block")).toBe("chip");
});

test("each POI's straight-line distance to a stay is a chip", () => {
  render(
    <Provider>
      <PoiList tripId="7" pois={[poi("3", "Rijks", 52.36, 4.8852)]} stays={[stay("4", "De Berk", 52.36, 4.9)]} label="POIs" mapMessages={en.map} messages={en.pois} locale="en" />
    </Provider>,
  );
  const distance = screen.getByText(/^De Berk: [0-9.]+ km$/);
  expect(distance.tagName).toBe("LI");
  expect(distance.closest("[data-block]")?.getAttribute("data-block")).toBe("chip");
});

test("without a selection the list has no checkboxes, and without the text for it no button to show a POI on the map, as on a stay's page", () => {
  render(
    <Provider>
      <PoiList tripId="7" pois={[poi("3", "Rijks", 52.36, 4.8852)]} label="POIs" mapMessages={en.map} messages={en.pois} locale="en" />
    </Provider>,
  );
  expect(screen.queryByRole("checkbox")).toBeNull();
  expect(screen.queryByRole("button")).toBeNull();
});
