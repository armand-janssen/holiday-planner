import { cleanup, render, screen, within } from "@testing-library/react";
import type { Poi, Stay } from "@holiday-planner/shared";
import { afterEach, expect, test } from "vitest";
import en from "../../../locales/en.json";
import { Provider } from "./provider.tsx";
import { TripPois } from "./trip-pois.tsx";

afterEach(cleanup);

const poi = (id: string, name: string, stayId: string | null): Poi => ({
  id,
  place: { name, lat: 52.36, lon: 4.8852, osm: null, address: null, mapsQuery: null },
  category: "museum",
  url: null,
  notes: null,
  source: "search",
  stayId,
  day: null,
  dayOrder: null,
});
const berk: Stay = { id: "3", type: "camping", place: { name: "De Berk", lat: 52.36, lon: 4.9, osm: null, address: null, mapsQuery: null }, arrivalDate: "2026-07-05", departureDate: "2026-07-08" };
const show = (pois: Poi[], readOnly = false) =>
  render(
    <Provider>
      <TripPois tripId="7" pois={pois} stays={[berk]} readOnly={readOnly} locale="en" messages={en} />
    </Provider>,
  );
/** The shared block an element is part of (layout.tsx). */
const block = (element: Element) => element.closest("[data-block]")?.getAttribute("data-block");

test("the POIs without a stay are a section card titled by its list, each the shared row with its category's icon and its category a chip", () => {
  show([poi("5", "Rijksmuseum", null), poi("6", "Strand", "3")]);
  const list = screen.getByRole("list", { name: en.pois.unassigned });
  const card = list.closest("section")!;
  expect(card.dataset.block).toBe("section-card");
  // Named by its list's title, as the members and the links are; not by a title that repeats its tab.
  expect(screen.getByRole("region", { name: en.pois.unassigned })).toBe(card);
  expect(within(card).getByRole("heading", { level: 2 }).textContent).toBe(en.pois.unassigned);
  const rows = within(list).getAllByRole("listitem").filter((item) => item.parentElement === list);
  expect(rows).toHaveLength(1);
  expect(rows[0]!.dataset.block).toBe("row");
  expect(rows[0]!.firstElementChild!.querySelector("svg")).toBeTruthy();
  expect(block(within(rows[0]!).getByText("Museum"))).toBe("chip");
  expect(within(rows[0]!).getByText(/^De Berk: [0-9.]+ km$/)).toBeTruthy();
  expect(screen.getByRole("link", { name: en.pois.add }).getAttribute("href")).toBe("/trips/7/pois/new");
});

test("no POIs, and no POI without a stay, are each the shared empty state; a reader is offered nothing to add", () => {
  show([]);
  expect(block(screen.getByText(en.pois.empty))).toBe("empty");
  // No POIs at all: the tab names the card, which has no title of its own.
  expect(screen.queryByRole("heading")).toBeNull();
  expect(screen.getByRole("link", { name: en.pois.addFirst })).toBeTruthy();
  cleanup();
  show([poi("6", "Strand", "3")], true);
  expect(block(screen.getByText(en.pois.emptyUnassigned))).toBe("empty");
  expect(screen.queryByRole("link", { name: /Add/ })).toBeNull();
});
