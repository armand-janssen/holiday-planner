import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { Crossing, ListedStay, Trip, WithDates } from "@holiday-planner/shared";
import type { ComponentProps } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import en from "../../../locales/en.json";
import nl from "../../../locales/nl.json";
import type { PlaceMap } from "./place-map.tsx";
import { Provider } from "../test/poi-categories.tsx";
import { withOption } from "../test/with-option.ts";
import { TripLegs } from "./trip-legs.tsx";
import { TripSelection } from "./trip-selection.tsx";
import { TripListStrip, TripPageStrip } from "./trip-strip.tsx";

vi.mock("../navigate.ts", () => ({ loadPage: vi.fn() }));
// The page is open on the Route tab.
vi.mock("next/navigation", async (original) => ({
  ...(await original<typeof import("next/navigation")>()),
  useRouter: () => ({ refresh: vi.fn() }),
  useSearchParams: () => new URLSearchParams("tab=route"),
}));
// The real map needs a browser that draws. This one names its markers, and the one chosen.
vi.mock("./place-map.tsx", () => ({
  PlaceMap: ({ markers }: Parameters<typeof PlaceMap>[0]) => (
    <p aria-label="map">{markers.map(({ place, selected }) => `${place.name}${selected !== undefined ? ` chosen ${selected}` : ""}`).join(", ")}</p>
  ),
}));

const scrolled = vi.fn();
beforeEach(() => {
  // A date inside the trip: the device's clock, not the server's.
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2026, 6, 7, 10));
  // Scrolled to only where it can be seen: not in a hidden tab panel.
  Element.prototype.scrollIntoView = function (this: Element) {
    scrolled(this.getAttribute("data-timeline-stay") ?? `crossing ${this.getAttribute("data-timeline-crossing")}`, this.closest("[hidden]") ? "hidden" : "shown");
  };
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.clearAllMocks();
  window.history.replaceState(null, "", "/");
});

// Ten nights: two stays of two and four nights, a gap of two between them.
const summer: Trip = { id: "7", name: "Zomer", startDate: "2026-07-04", endDate: "2026-07-14", travelMode: "car", home: null };
const stays: WithDates<ListedStay>[] = [
  withOption({ id: "3", type: "camping", place: { name: "De Berk", lat: 52.36, lon: 4.8852, osm: null, address: null, mapsQuery: null }, arrivalDate: "2026-07-04", departureDate: "2026-07-06", picture: null }),
  withOption({ id: "4", type: "hotel", place: { name: "Hotel Maas", lat: 50.85, lon: 5.69, osm: null, address: null, mapsQuery: null }, arrivalDate: "2026-07-08", departureDate: "2026-07-12", picture: null }),
];

const listStrip = (trip: ComponentProps<typeof TripListStrip>["trip"] = { ...summer, stays }, messages = en) =>
  render(
    <Provider>
      <TripListStrip trip={trip} messages={messages} />
    </Provider>,
  );

test("the list's strip is an image named by its stays and planned nights, one segment per stay, with nothing to focus", () => {
  listStrip();
  const strip = screen.getByRole("img", { name: "2 stays, 6 of 10 nights planned" });
  expect(strip.querySelectorAll("[data-segment]")).toHaveLength(2);
  expect(strip.querySelector("button, a, [tabindex]")).toBeNull();
  cleanup();
  listStrip({ ...summer, endDate: "2026-07-05", stays: [] }, nl);
  expect(screen.getByRole("img", { name: "0 verblijven, 0 van 1 nacht gepland" }).querySelectorAll("[data-segment]")).toHaveLength(0);
  cleanup();
  listStrip({ ...summer, stays: [stays[0]!] });
  expect(screen.getByRole("img", { name: "1 stay, 2 of 10 nights planned" })).toBeTruthy();
});

test("today's marker shows while the trip runs, not for a screen reader", () => {
  listStrip();
  expect(document.querySelectorAll("[data-today]")).toHaveLength(1);
  // Not for a screen reader: the strip's name says what it holds.
  expect(document.querySelector("[data-today]")!.getAttribute("aria-hidden")).toBe("true");
});

test.each(["Asia/Tokyo", "America/New_York"])(
  "today's marker follows the date of the device's clock in %s, from the trip's first to its last day, also where UTC has another day",
  (timeZone) => {
    vi.stubEnv("TZ", timeZone);
    // Late on the day before and early on the first day, late on the last day and early on the day after.
    for (const [day, hour, shown] of [[3, 23, 0], [4, 0, 1], [14, 23, 1], [15, 0, 0]] as const) {
      cleanup();
      vi.setSystemTime(new Date(2026, 6, day, hour, 30));
      listStrip();
      expect(document.querySelectorAll("[data-today]"), `July ${day}, ${hour}:30`).toHaveLength(shown);
    }
  },
);

test("a trip of one day without stays is the empty line, named by its nights", () => {
  listStrip({ ...summer, endDate: summer.startDate, stays: [] });
  expect(screen.getByRole("img", { name: "0 stays, 0 of 0 nights planned" }).querySelectorAll("[data-segment]")).toHaveLength(0);
});

function page(crossings: Crossing[] = []) {
  render(
    <Provider>
      <TripSelection>
        <TripPageStrip trip={summer} stays={stays} crossings={crossings} locale="en" messages={en} />
        <TripLegs trip={summer} stays={stays} crossings={crossings} pois={[]} tileUrl="http://tiles.test/{z}/{x}/{y}.png" messages={en} locale="en" />
      </TripSelection>
    </Provider>,
  );
}

test("on the trip page each segment is a button named with the stay's name and dates, in a group named as the list's strip", () => {
  page();
  const strip = screen.getByRole("group", { name: "2 stays, 6 of 10 nights planned" });
  expect([...strip.querySelectorAll("button")].map((button) => button.getAttribute("aria-label"))).toEqual([
    "De Berk, Jul 4, 2026 – Jul 6, 2026",
    "Hotel Maas, Jul 8, 2026 – Jul 12, 2026",
  ]);
});

test("choosing a segment opens the Timeline tab at that stay, with it in the address, and chooses the stay on the map; once more after another tab", async () => {
  page();
  expect(screen.getByRole("tab", { name: "Route" }).getAttribute("aria-selected")).toBe("true");
  fireEvent.click(screen.getByRole("button", { name: "Hotel Maas, Jul 8, 2026 – Jul 12, 2026" }));
  expect(screen.getByRole("tab", { name: "Timeline" }).getAttribute("aria-selected")).toBe("true");
  expect(window.location.pathname + window.location.search).toBe("/trips/7");
  await waitFor(() => expect(scrolled).toHaveBeenCalledWith("4", "shown"));
  expect(screen.getByLabelText("map").textContent).toBe("De Berk, Hotel Maas chosen 1");
  // Back on the Route tab, the same segment opens the timeline and chooses the stay once more.
  fireEvent.click(screen.getByRole("tab", { name: "Route" }));
  await waitFor(() => expect(screen.getByRole("tab", { name: "Route" }).getAttribute("aria-selected")).toBe("true"));
  fireEvent.click(screen.getByRole("button", { name: "Hotel Maas, Jul 8, 2026 – Jul 12, 2026" }));
  expect(screen.getByRole("tab", { name: "Timeline" }).getAttribute("aria-selected")).toBe("true");
  await waitFor(() => expect(scrolled).toHaveBeenCalledTimes(2));
  expect(scrolled).toHaveBeenLastCalledWith("4", "shown");
  expect(screen.getByLabelText("map").textContent).toBe("De Berk, Hotel Maas chosen 2");
});

test("the timeline's own \"show on map\" chooses the stay without moving the timeline", async () => {
  page();
  fireEvent.click(screen.getByRole("tab", { name: "Timeline" }));
  await waitFor(() => expect(screen.getByRole("tab", { name: "Timeline" }).getAttribute("aria-selected")).toBe("true"));
  fireEvent.click(screen.getByRole("button", { name: "Show on map: De Berk" }));
  expect(screen.getByLabelText("map").textContent).toBe("De Berk chosen 1, Hotel Maas");
  expect(scrolled).not.toHaveBeenCalled();
});

const harbour = (name: string, lat: number) => ({ name, lat, lon: 11, osm: null, address: null, mapsQuery: null });
// In the gap between the two stays: a ferry within one day and a night boat. Its id is also a stay's.
const boat: Crossing = { id: "4", from: harbour("Kiel", 54), to: harbour("Göteborg", 57), departureDate: "2026-07-07", arrivalDate: "2026-07-08", departureTime: "18:45", arrivalTime: null };
const ferry: Crossing = { ...boat, id: "5", from: harbour("Puttgarden", 54.5), to: harbour("Rødby", 54.6), departureDate: "2026-07-06", arrivalDate: "2026-07-06" };
const striped = (strip: Element) => [...strip.querySelectorAll("[data-segment]")].map((segment) => segment.querySelector("[data-striped]") !== null);

test("in the list a crossing with nights is a striped segment, one within a day has none; the strip's text names the crossings and counts their nights", () => {
  const dates = ({ departureDate, arrivalDate }: Crossing) => ({ departureDate, arrivalDate });
  listStrip({ ...summer, stays, crossings: [dates(ferry), dates(boat)] });
  expect(striped(screen.getByRole("img", { name: "2 stays, 2 crossings, 7 of 10 nights planned" }))).toEqual([false, true, false]);
  cleanup();
  listStrip({ ...summer, stays: [], crossings: [dates(boat)] }, nl);
  expect(striped(screen.getByRole("img", { name: "0 verblijven, 1 overtocht, 1 van 10 nachten gepland" }))).toEqual([true]);
});

test("on the trip page a crossing's segment is a striped button named with its harbours and dates; it opens the timeline at the crossing and chooses both harbours on the map", async () => {
  page([ferry, boat]);
  const strip = screen.getByRole("group", { name: "2 stays, 2 crossings, 7 of 10 nights planned" });
  expect(striped(strip)).toEqual([false, true, false]);
  const name = "Kiel → Göteborg, Jul 7, 2026 – Jul 8, 2026";
  expect([...strip.querySelectorAll("button")].map((button) => button.getAttribute("aria-label"))).toEqual(["De Berk, Jul 4, 2026 – Jul 6, 2026", name, "Hotel Maas, Jul 8, 2026 – Jul 12, 2026"]);
  fireEvent.click(screen.getByRole("button", { name }));
  expect(screen.getByRole("tab", { name: "Timeline" }).getAttribute("aria-selected")).toBe("true");
  expect(window.location.pathname + window.location.search).toBe("/trips/7");
  await waitFor(() => expect(scrolled).toHaveBeenCalledWith("crossing 4", "shown"));
  // Not the stay with the same id.
  expect(screen.getByLabelText("map").textContent).toBe("De Berk, Hotel Maas, Puttgarden, Rødby, Kiel chosen 1, Göteborg chosen 1");
  // One at a time: a stay chosen next takes its place.
  fireEvent.click(screen.getByRole("button", { name: "Show on map: De Berk" }));
  expect(screen.getByLabelText("map").textContent).toBe("De Berk chosen 2, Hotel Maas, Puttgarden, Rødby, Kiel, Göteborg");
});

test("a stay without dates is no segment of the page's strip and does not count in its text", () => {
  const loose: ListedStay = { ...stays[0]!, id: "9", arrivalDate: null, departureDate: null };
  for (const [shown, text, segments] of [[[...stays, loose], "2 stays, 6 of 10 nights planned", 2], [[loose], "0 stays, 0 of 10 nights planned", 0]] as const) {
    render(
      <Provider>
        <TripPageStrip trip={summer} stays={[...shown]} locale="en" messages={en} />
      </Provider>,
    );
    expect(within(screen.getByRole("group", { name: text })).queryAllByRole("button")).toHaveLength(segments);
    cleanup();
  }
});
