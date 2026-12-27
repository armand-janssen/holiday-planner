import { cleanup, render, screen, within } from "@testing-library/react";
import type { Crossing } from "@holiday-planner/shared";
import { afterEach, expect, test } from "vitest";
import en from "../../../locales/en.json";
import nl from "../../../locales/nl.json";
import { Provider } from "./provider.tsx";
import { TripCrossings } from "./trip-crossings.tsx";

afterEach(cleanup);

const show = (crossings: Crossing[], readOnly = false, locale: "en" | "nl" = "en") =>
  render(
    <Provider>
      <TripCrossings tripId="7" crossings={crossings} readOnly={readOnly} locale={locale} messages={{ en, nl }[locale]} />
    </Provider>,
  );
const harbour = (name: string) => ({ name, lat: 54, lon: 10, osm: null, address: null, mapsQuery: null });
const boat = (id: string, from: string, to: string, change: Partial<Crossing> = {}): Crossing => ({
  id, from: harbour(from), to: harbour(to), departureDate: "2026-07-04", arrivalDate: "2026-07-05", departureTime: null, arrivalTime: null, ...change,
});
const rows = (name: string) => within(screen.getByRole("list", { name })).getAllByRole("listitem");

test("the crossings are a card of their own: each with its harbours, dates, known times and nights on board, in the order given", () => {
  show([
    boat("1", "Kiel", "Göteborg", { departureTime: "18:45", arrivalTime: "09:15" }),
    boat("2", "Puttgarden", "Rødby", { departureDate: "2026-07-09", arrivalDate: "2026-07-09", arrivalTime: "10:05" }),
    boat("5", "Göteborg", "Kiel", { departureDate: "2026-07-15", arrivalDate: "2026-07-17" }),
  ]);
  expect(rows("Crossings").map((row) => row.textContent)).toEqual([
    "Kiel → GöteborgJul 4, 2026 18:45 – Jul 5, 2026 09:151 night on board",
    "Puttgarden → RødbyJul 9, 2026 – Jul 9, 2026 10:05",
    "Göteborg → KielJul 15, 2026 – Jul 17, 20262 nights on board",
  ]);
  // Each opens its own page.
  expect(rows("Crossings").map((row) => within(row).getByRole("link").getAttribute("href"))).toEqual(["/trips/7/crossings/1", "/trips/7/crossings/2", "/trips/7/crossings/5"]);
  expect(screen.getByRole("link", { name: "Kiel → Göteborg" })).toBeTruthy();
  for (const row of rows("Crossings")) expect(row.firstElementChild!.querySelector("svg")).toBeTruthy();
  const card = screen.getByRole("region", { name: "Crossings" });
  expect(within(card).getByRole("link", { name: "Add crossing" }).getAttribute("href")).toBe("/trips/7/crossings/new");
});

test("a crossing in Dutch", () => {
  show([boat("1", "Kiel", "Göteborg", { departureTime: "18:45" })], false, "nl");
  expect(rows("Overtochten").map((row) => row.textContent)).toEqual(["Kiel → Göteborg4 jul 2026 18:45 – 5 jul 20261 nacht aan boord"]);
  expect(screen.getByRole("link", { name: "Overtocht toevoegen" })).toBeTruthy();
});

test("a reader sees the crossings, each a link to its page, with nothing to add, and no card when there are none; an editor gets the empty state", () => {
  show([boat("1", "Kiel", "Göteborg")], true);
  expect(rows("Crossings")).toHaveLength(1);
  expect(screen.getAllByRole("link").map((link) => link.textContent)).toEqual(["Kiel → Göteborg"]);
  cleanup();
  show([], true);
  expect(screen.queryByText("Crossings")).toBeNull();
  cleanup();
  show([]);
  expect(screen.getByText("No crossings yet.").closest("[data-block]")!.getAttribute("data-block")).toBe("empty");
  expect(screen.getByRole("link", { name: "Add crossing" })).toBeTruthy();
});
