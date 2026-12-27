import { cleanup, render, screen, within } from "@testing-library/react";
import type { Poi, Stay } from "@holiday-planner/shared";
import { afterEach, expect, test } from "vitest";
import en from "../../../locales/en.json";
import nl from "../../../locales/nl.json";
import type { Locale } from "../messages.ts";
import { Provider } from "./provider.tsx";
import { TripPois } from "./trip-pois.tsx";

afterEach(cleanup);

const place = (name: string, lon: number) => ({ name, lat: 52.36, lon, osm: null, address: null, mapsQuery: null });
const poi = (id: string, name: string, stayId: string | null, day: string | null = null, dayOrder: number | null = null): Poi => ({
  id,
  place: place(name, 4.8852),
  category: "museum",
  url: null,
  notes: null,
  source: "search",
  stayId,
  day,
  dayOrder,
});
const berk: Stay = { id: "3", type: "camping", place: place("De Berk", 4.9), arrivalDate: "2026-07-05", departureDate: "2026-07-08" };
const maas: Stay = { id: "2", type: "hotel", place: place("Maas", 5.1), arrivalDate: "2026-07-10", departureDate: "2026-07-12" };
const show = (pois: Poi[], { readOnly = false, stays = [berk, maas], locale = "en" }: { readOnly?: boolean; stays?: Stay[]; locale?: Locale } = {}) =>
  render(
    <Provider>
      <TripPois tripId="7" pois={pois} stays={stays} readOnly={readOnly} locale={locale} messages={{ en, nl }[locale]} />
    </Provider>,
  );
/** The rows of a list, without the items of the lists in them. */
const rows = (list: HTMLElement) => within(list).getAllByRole("listitem").filter((item) => item.parentElement === list);
/** The shared block an element is part of (layout.tsx). */
const block = (element: Element) => element.closest("[data-block]")?.getAttribute("data-block");

test.each([
  ["en", "Jul 5, 2026 – Jul 8, 2026", "Jul 10, 2026 – Jul 12, 2026", "Not assigned to a stay"],
  ["nl", "5 jul 2026 – 8 jul 2026", "10 jul 2026 – 12 jul 2026", "Niet toegewezen aan een verblijf"],
] as const)("all POIs are listed per stay in date order, then those without a stay; each group a heading and a named list (%s)", (locale, berkDates, maasDates, unassigned) => {
  show([poi("5", "Rijks", null), poi("6", "Brug", "2"), poi("7", "Strand", "3")], { locale });
  expect(screen.getAllByRole("heading", { level: 2 }).map((heading) => heading.textContent)).toEqual(["De Berk", "Maas", unassigned]);
  // The stay's name leads to its page; its dates are beside it, and in the list's name, which tells two stays at one place apart.
  expect(screen.getByRole("link", { name: "De Berk" }).getAttribute("href")).toBe("/trips/7/stays/3");
  expect(screen.getByRole("link", { name: "Maas" }).getAttribute("href")).toBe("/trips/7/stays/2");
  for (const dates of [berkDates, maasDates]) expect(block(screen.getByText(dates))).toBe("chip");
  const names = [`De Berk (${berkDates})`, `Maas (${maasDates})`, unassigned];
  expect(names.map((name) => rows(screen.getByRole("list", { name })).map((row) => within(row).getAllByRole("link")[0]!.textContent))).toEqual([["Strand"], ["Brug"], ["Rijks"]]);
});

test("a stay without POIs has no group, and without unassigned POIs there is no group for them", () => {
  show([poi("6", "Brug", "2")]);
  expect(screen.getAllByRole("heading").map((heading) => heading.textContent)).toEqual(["Maas"]);
  expect(screen.getAllByRole("list")).toHaveLength(1);
});

test("the day of a POI is in the language of the UI", () => {
  show([poi("1", "Strand", "3", "2026-07-06", 0)], { locale: "nl" });
  expect(block(screen.getByText("6 jul 2026"))).toBe("chip");
});

test.each([
  ["en", "Distances are in a straight line; by road it is further.", "Not assigned to a stay"],
  ["nl", "Afstanden zijn hemelsbreed; over de weg is het verder.", "Niet toegewezen aan een verblijf"],
] as const)("one line before the POIs without a stay says that their distances are in a straight line, only when there are distances (%s)", (locale, line, unassigned) => {
  show([poi("5", "Rijks", null), poi("6", "Strand", "3"), poi("7", "Brug", null)], { locale });
  expect(screen.getByText(line).compareDocumentPosition(screen.getByRole("list", { name: unassigned }))).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  cleanup();
  // A trip without stays has no distances, and neither has a POI with a stay.
  show([poi("5", "Rijks", null)], { locale, stays: [] });
  expect(screen.queryByText(line)).toBeNull();
  cleanup();
  show([poi("6", "Strand", "3")], { locale });
  expect(screen.queryByText(line)).toBeNull();
});

test("the POIs of a stay are by day in the day's order, each with its day, then those without a day", () => {
  show([poi("1", "No day", "3"), poi("2", "Second", "3", "2026-07-06", 1), poi("3", "First", "3", "2026-07-06", 0), poi("4", "Day before", "3", "2026-07-05", 4)]);
  expect(rows(screen.getByRole("list", { name: /^De Berk/ })).map((row) => row.textContent)).toEqual([
    "Day beforeMuseumJul 5, 2026",
    "FirstMuseumJul 6, 2026",
    "SecondMuseumJul 6, 2026",
    "No dayMuseum",
  ]);
  expect(screen.getAllByText("Jul 6, 2026").map(block)).toEqual(["chip", "chip"]);
});

test("each POI is the shared row with its category and its link to Google Maps; only one without a stay has its distance to every stay", () => {
  show([poi("5", "Rijks", null), poi("6", "Strand", "3")]);
  for (const [list, name, id] of [["Not assigned to a stay", "Rijks", "5"], [/^De Berk/, "Strand", "6"]] as const) {
    const [row] = rows(screen.getByRole("list", { name: list }));
    expect(row!.dataset.block).toBe("row");
    expect(row!.firstElementChild!.querySelector("svg")).toBeTruthy();
    expect(block(within(row!).getByText("Museum"))).toBe("chip");
    expect(within(row!).getByRole("link", { name }).getAttribute("href")).toBe(`/trips/7/pois/${id}`);
    expect(within(row!).getByRole("link", { name: `Open in Google Maps: ${name}` })).toBeTruthy();
    expect(within(row!).queryAllByRole("listitem").map((item) => item.textContent)).toEqual(
      id === "5" ? [expect.stringMatching(/^De Berk: [0-9.]+ km$/), expect.stringMatching(/^Maas: [0-9.]+ km$/)] : [],
    );
  }
});

test("without POIs there is the shared empty state; a reader is offered nothing to add", () => {
  show([]);
  expect(block(screen.getByText(en.pois.empty))).toBe("empty");
  // The tab names the card, which has no title of its own.
  expect(screen.queryByRole("heading")).toBeNull();
  expect(screen.getByRole("link", { name: en.pois.addFirst })).toBeTruthy();
  cleanup();
  show([], { readOnly: true });
  expect(block(screen.getByText(en.pois.empty))).toBe("empty");
  expect(screen.queryByRole("link")).toBeNull();
  cleanup();
  show([poi("6", "Strand", "3")]);
  expect(screen.getByRole("link", { name: en.pois.add }).getAttribute("href")).toBe("/trips/7/pois/new");
  cleanup();
  show([poi("6", "Strand", "3")], { readOnly: true });
  expect(screen.queryByRole("link", { name: /Add/ })).toBeNull();
});
