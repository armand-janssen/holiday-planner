import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import en from "../../../../../../../locales/en.json";
import { Provider } from "../../../../../components/provider.tsx";
import { apiCategories } from "../../../../../test/poi-categories.tsx";
import PoiPage from "./page.tsx";

vi.mock("../../../../../request-locale.ts", () => ({ requestLocale: async () => "en" }));
// What the API gives a reader: the trip, its one stay and two POIs, one at the stay and one without a stay.
vi.mock("../../../../../request-api.ts", () => ({
  requestFromApi: async (path: string) => ({
    data: path.endsWith("/stays")
      ? [{ id: "3", type: "camping", place: { name: "Camping Zon", lat: 1, lon: 2, osm: null, address: null, mapsQuery: null }, arrivalDate: "2026-07-04", departureDate: "2026-07-08" }]
      : path.endsWith("/pois")
        ? [
            { id: "5", place: { name: "Rijksmuseum", lat: 1, lon: 2, osm: null, address: "Museumstraat 1, Amsterdam", mapsQuery: null }, category: "museum", url: "https://example.org", notes: "Vroeg gaan", source: "search", stayId: "3", day: null, dayOrder: null },
            { id: "6", place: { name: "Strand", lat: 1, lon: 2, osm: null, address: null, mapsQuery: null }, category: "viewpoint", url: null, notes: null, source: "search", stayId: null, day: null, dayOrder: null },
          ]
        : path === "/poi-categories"
          ? apiCategories
          : path.endsWith("/example-photo")
          ? { photo: null, available: false }
          : { id: "7", name: "Zomer", role: "reader", startDate: "2026-07-04", endDate: "2026-07-18" },
  }),
}));
// The app's router does not exist in the test environment.
vi.mock("next/navigation", async (original) => ({ ...(await original<typeof import("next/navigation")>()), useRouter: () => ({ refresh: vi.fn() }) }));
// The real map needs a browser that draws.
vi.mock("../../../../../components/place-map.tsx", () => ({ PlaceMap: () => null }));

afterEach(cleanup);

/** The shared block an element is part of (layout.tsx). */
const block = (element: Element) => element.closest("[data-block]")?.getAttribute("data-block");
const open = async (poiId: string) => render(<Provider>{await PoiPage({ params: Promise.resolve({ id: "7", poiId }) })}</Provider>);

test("the POI's facts are a section card without rows, under the way back to the trip: its name as the page's one title, its category a chip, its stay, notes and url", async () => {
  await open("5");
  const [title] = screen.getAllByRole("heading", { level: 1 });
  expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
  expect(title!.textContent).toBe("Rijksmuseum");
  const card = title!.closest("section")!;
  expect(card.dataset.block).toBe("section-card");
  expect(card.querySelector('[data-block="row"]')).toBeNull();
  // The one way back, first on the page and not in the card.
  const back = screen.getByRole("link", { name: "Zomer" });
  expect(back.getAttribute("href")).toBe("/trips/7?tab=pois");
  expect(screen.getAllByRole("link")[0]).toBe(back);
  expect(card.contains(back)).toBe(false);
  expect(block(within(card).getByText("Museum"))).toBe("chip");
  expect(within(card).getByRole("link", { name: "Camping Zon" }).getAttribute("href")).toBe("/trips/7/stays/3");
  expect(within(card).getByText("Vroeg gaan")).toBeTruthy();
  expect(within(card).getByRole("link", { name: "https://example.org" })).toBeTruthy();
  expect(within(card).getByRole("link", { name: "Open in Google Maps: Rijksmuseum" })).toBeTruthy();
  // The address, to copy: for a reader too.
  expect(within(card).getByText("Museumstraat 1, Amsterdam")).toBeTruthy();
  expect(within(card).getByRole("button", { name: en.places.copyAddress })).toBeTruthy();
});

test("a POI without a stay says so as a chip", async () => {
  await open("6");
  expect(block(screen.getByText(en.pois.unassigned))).toBe("chip");
  // Nor has it an address.
  expect(screen.queryByRole("button", { name: en.places.copyAddress })).toBeNull();
});
