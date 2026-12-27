import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import en from "../../../../../../../locales/en.json";
import { Provider } from "../../../../../components/provider.tsx";
import { requestFromApi } from "../../../../../request-api.ts";
import { requestUser } from "../../../../../request-locale.ts";
import CrossingPage from "./page.tsx";

vi.mock("../../../../../request-locale.ts", () => ({ requestLocale: async () => "en", requestUser: vi.fn() }));
vi.mock("../../../../../request-api.ts", () => ({ requestFromApi: vi.fn() }));
// The real map needs a browser that draws.
vi.mock("../../../../../components/place-map.tsx", () => ({ PlaceMap: () => <div>the map</div> }));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const boat = {
  id: "3",
  from: { name: "Kiel", lat: 54.3233, lon: 10.1394, osm: null, address: "Kade 1, Kiel", mapsQuery: null },
  to: { name: "Göteborg", lat: 57.7089, lon: 11.9746, osm: null, address: null, mapsQuery: null },
  departureDate: "2026-07-04", arrivalDate: "2026-07-05", departureTime: "18:45", arrivalTime: null,
};
const ferry = { ...boat, id: "4", departureDate: "2026-07-09", arrivalDate: "2026-07-09", departureTime: null };

/** The page of the crossing `crossingId`, for a visitor with this role and these answers of the API. */
async function open({ crossingId = "3", role = "owner", trip, crossings = { data: [boat, ferry] }, user = { name: "An" } }: Record<string, unknown>) {
  vi.mocked(requestUser).mockResolvedValue(user as never);
  vi.mocked(requestFromApi).mockImplementation(
    async (path: string) => (path.endsWith("/crossings") ? crossings : (trip ?? { data: { id: "7", name: "Zomer", role, startDate: "2026-07-04", endDate: "2026-07-18" } })) as never,
  );
  render(<Provider>{await CrossingPage({ params: Promise.resolve({ id: "7", crossingId: crossingId as string }) })}</Provider>);
}

test("a crossing's page: the way back to the Stays tab, both harbours as its one title, its dates, known time and night on board, and the map", async () => {
  await open({});
  expect(screen.getAllByRole("heading", { level: 1 }).map((title) => title.textContent)).toEqual(["Kiel → Göteborg"]);
  expect(screen.getByRole("link", { name: "Zomer" }).getAttribute("href")).toBe("/trips/7?tab=stays");
  const chips = [...document.querySelectorAll('[data-block="chip"]')].map((chip) => chip.textContent);
  expect(chips).toEqual(["Jul 4, 2026 18:45 – Jul 5, 2026", "1 night on board"]);
  expect(screen.getByText("the map")).toBeTruthy();
  for (const name of ["Edit", "Remove"]) expect(screen.getByRole("button", { name })).toBeTruthy();
});

test("each harbour is a card of its own with its name, its link to Google Maps and its address to copy, when it has one", async () => {
  await open({});
  const from = within(screen.getByRole("region", { name: "Departure harbour" }));
  expect(from.getByText("Kiel")).toBeTruthy();
  expect(from.getByRole("link", { name: "Open in Google Maps: Kiel" }).getAttribute("href")).toContain("query=54.32330,10.13940");
  expect(from.getByText("Kade 1, Kiel")).toBeTruthy();
  expect(from.getByRole("button", { name: "Copy address" })).toBeTruthy();
  const to = within(screen.getByRole("region", { name: "Arrival harbour" }));
  expect(to.getByText("Göteborg")).toBeTruthy();
  expect(to.getByRole("link", { name: "Open in Google Maps: Göteborg" })).toBeTruthy();
  expect(to.queryByRole("button")).toBeNull();
});

test("a reader sees the page without a button to change anything; a crossing within one day has no night on board", async () => {
  await open({ role: "reader", crossingId: "4" });
  expect([...document.querySelectorAll('[data-block="chip"]')].map((chip) => chip.textContent)).toEqual(["Jul 9, 2026 – Jul 9, 2026"]);
  expect(screen.getAllByRole("button").map((button) => button.textContent)).toEqual(["Copy address"]);
});

test("an unknown crossing and someone else's trip look the same: not found, with nothing of the trip", async () => {
  await open({ crossingId: "99" });
  expect(screen.getByRole("alert").textContent).toBe(en.errors.not_found);
  expect(screen.queryByText("Zomer")).toBeNull();
  cleanup();
  await open({ trip: { error: "not_found" }, crossings: { error: "not_found" } });
  expect(screen.getByRole("alert").textContent).toBe(en.errors.not_found);
});

test("without an answer about the visitor the page shows nothing of the trip", async () => {
  await open({ user: null });
  expect(screen.getByRole("alert").textContent).toBe(en.errors.unknown);
  expect(screen.queryByText("Zomer")).toBeNull();
});

test("when the API cannot say who the visitor is, or is too slow with the crossings, the page says so and shows nothing of the trip", async () => {
  for (const answers of [{ user: "unavailable" }, { crossings: { error: "unavailable" } }]) {
    await open(answers);
    expect(screen.getByRole("heading", { name: en.unavailable.title })).toBeTruthy();
    expect(screen.queryByText("Zomer")).toBeNull();
    cleanup();
  }
});
