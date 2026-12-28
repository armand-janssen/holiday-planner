import { cleanup, render, screen, within } from "@testing-library/react";
import { isValidElement, type ReactNode } from "react";
import { afterEach, expect, test, vi } from "vitest";
import en from "../../../../../../../locales/en.json";
import { Provider } from "../../../../../components/provider.tsx";
import { StayActions } from "../../../../../components/stay-actions.tsx";
import { requestUser } from "../../../../../request-locale.ts";
import { apiCategories } from "../../../../../test/poi-categories.tsx";
import StayPage from "./page.tsx";

vi.mock("../../../../../request-locale.ts", () => ({ requestLocale: async () => "en", requestUser: vi.fn() }));
// What the API gives a member: the trip, its one stay and no POIs.
vi.mock("../../../../../request-api.ts", () => ({
  requestFromApi: async (path: string) => ({
    data: path.endsWith("/stays")
      ? [{ id: "3", tripId: "7", type: "camping", place: { name: "Camping Zon", lat: 1, lon: 2, osm: null, address: "Dorpsstraat 1, Amsterdam", mapsQuery: null }, arrivalDate: "2026-07-04", departureDate: "2026-07-08" }]
      : path.endsWith("/pois")
        ? []
        : path === "/poi-categories"
          ? apiCategories
          : { id: "7", name: "Zomer", role: "owner", startDate: "2026-07-04", endDate: "2026-07-18" },
  }),
}));

// The app's router does not exist in the test environment.
vi.mock("next/navigation", async (original) => ({ ...(await original<typeof import("next/navigation")>()), useRouter: () => ({ refresh: vi.fn() }) }));
// The real map needs a browser that draws.
vi.mock("../../../../../components/place-map.tsx", () => ({ PlaceMap: () => null }));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

test("when the API cannot say who the visitor is, the page says so and shows nothing of the trip", async () => {
  vi.mocked(requestUser).mockResolvedValue("unavailable");
  render(<Provider>{await StayPage({ params: Promise.resolve({ id: "7", stayId: "3" }) })}</Provider>);
  expect(screen.getByRole("heading", { name: en.unavailable.title })).toBeTruthy();
  expect(screen.queryByText("Zomer")).toBeNull();
  expect(screen.queryByText("Camping Zon")).toBeNull();
});

/** The props of the first element of `type` in the tree the page gives, without rendering it. */
function propsOf(node: ReactNode, type: unknown): Record<string, unknown> | undefined {
  if (Array.isArray(node)) return node.map((child) => propsOf(child, type)).find(Boolean);
  if (!isValidElement<{ children?: ReactNode }>(node)) return undefined;
  return node.type === type ? (node.props as Record<string, unknown>) : propsOf(node.props.children, type);
}

test("the stay's actions get the trip's dates, which the edit form offers", async () => {
  vi.mocked(requestUser).mockResolvedValue({ name: "An", isochroneMaxMinutes: {} } as never);
  const page = await StayPage({ params: Promise.resolve({ id: "7", stayId: "3" }) });
  expect(propsOf(page, StayActions)?.trip).toEqual({ startDate: "2026-07-04", endDate: "2026-07-18" });
});

/** The shared block an element is part of (layout.tsx). */
const block = (element: Element) => element.closest("[data-block]")?.getAttribute("data-block");

test("the stay's facts are a section card without rows, under the way back to the trip: its name as the page's title, its type and dates chips", async () => {
  vi.mocked(requestUser).mockResolvedValue({ name: "An", isochroneMaxMinutes: { "driving-car": 60, "cycling-regular": 60, "foot-walking": 30 } } as never);
  vi.stubGlobal("fetch", vi.fn<typeof fetch>(async () => Response.json([])));
  render(<Provider>{await StayPage({ params: Promise.resolve({ id: "7", stayId: "3" }) })}</Provider>);
  const title = screen.getByRole("heading", { level: 1 });
  expect(title.textContent).toBe("Camping Zon");
  const card = title.closest("section")!;
  expect(card.dataset.block).toBe("section-card");
  expect(card.querySelector('[data-block="row"]')).toBeNull();
  // The one way back, first on the page and not in the card.
  const back = screen.getByRole("link", { name: "Zomer" });
  expect(back.getAttribute("href")).toBe("/trips/7?tab=stays");
  expect(screen.getAllByRole("link")[0]).toBe(back);
  expect(card.contains(back)).toBe(false);
  expect([block(within(card).getByText(en.stays.types.camping)), block(within(card).getByText("Jul 4, 2026 – Jul 8, 2026"))]).toEqual(["chip", "chip"]);
  expect(within(card).getByRole("link", { name: "Open in Google Maps: Camping Zon" })).toBeTruthy();
  expect(within(card).getByText("Dorpsstraat 1, Amsterdam")).toBeTruthy();
  expect(within(card).getByRole("button", { name: en.places.copyAddress })).toBeTruthy();
  // One title: every section of the page is titled one step under it.
  expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
});
