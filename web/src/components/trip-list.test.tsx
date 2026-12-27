import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ListedTrip } from "@holiday-planner/shared";
import type { Theme } from "../chosen-theme.ts";
import { afterEach, expect, test } from "vitest";
import en from "../../../locales/en.json";
import { Provider } from "./provider.tsx";
import { TripList } from "./trip-list.tsx";

afterEach(cleanup);

const own: ListedTrip = { id: "1", name: "Zomer", startDate: "2026-07-04", endDate: "2026-07-18", travelMode: "car", home: null, role: "owner", headerPhoto: false, stays: [], crossings: [] };
const others: ListedTrip = { ...own, id: "2", name: "Herfst", role: "admin", ownerName: "<b>Kim</b>" };

function show(trips: ListedTrip[], allTrips: boolean | null, theme: Theme = "default") {
  render(
    <Provider>
      <TripList trips={trips} allTrips={allTrips} theme={theme} locale="en" messages={en} />
    </Provider>,
  );
  return [...screen.getByRole("list").querySelectorAll("li")].map((item) => item.textContent);
}

test("each trip links to its page, with its dates and the user's role", () => {
  expect(show([own], null)).toEqual(["ZomerJul 4, 2026 – Jul 18, 2026Your role: Owner"]);
  expect(screen.getByRole("link", { name: "Zomer" }).getAttribute("href")).toBe("/trips/1");
});

test("each trip has its timeline strip from the stays' and crossings' dates in the list's answer, named by its stays, its crossings if any and planned nights", () => {
  show([{ ...own, stays: [{ arrivalDate: "2026-07-04", departureDate: "2026-07-10" }] }, others, { ...own, id: "3", crossings: [{ departureDate: "2026-07-04", arrivalDate: "2026-07-05" }] }], null);
  const rows = screen.getByRole("list").querySelectorAll(":scope > li");
  expect([...rows].map((row) => row.querySelector("[role=img]")?.getAttribute("aria-label"))).toEqual([
    "1 stay, 6 of 14 nights planned",
    "0 stays, 0 of 14 nights planned",
    "0 stays, 1 crossing, 1 of 14 nights planned",
  ]);
});

test("someone who is not an admin gets no all-trips switch", () => {
  show([own], null);
  expect(screen.queryByRole("link", { name: en.trips.showAll })).toBeNull();
  expect(screen.queryByRole("link", { name: en.trips.showMine })).toBeNull();
});

test("an admin switches to all trips with a link that survives a reload", () => {
  show([own], false);
  expect(screen.getByRole("link", { name: en.trips.showAll }).getAttribute("href")).toBe("/?all=true");
});

test("with all trips on, every trip shows its owner's name, as entered, and the switch leads back", () => {
  expect(show([others, { ...own, ownerName: "Armand" }], true)).toEqual([
    "HerfstJul 4, 2026 – Jul 18, 2026Owner: <b>Kim</b>Your role: Admin",
    "ZomerJul 4, 2026 – Jul 18, 2026Owner: ArmandYour role: Owner",
  ]);
  expect(screen.getByRole("link", { name: en.trips.showMine }).getAttribute("href")).toBe("/");
});

test("each trip has its header image as a small strip loaded near the screen: its own, else the viewer's theme's, else none", () => {
  show([own, { ...others, headerPhoto: true }], null, "forest");
  const images = [...document.querySelectorAll("li img")];
  expect(images.map((image) => image.getAttribute("src"))).toEqual(["/themes/forest.jpg", "/api/trips/2/header-photo/file"]);
  expect(images.map((image) => image.getAttribute("loading"))).toEqual(["lazy", "lazy"]);
  cleanup();
  show([own, { ...others, headerPhoto: true }], null);
  expect([...document.querySelectorAll("li img")].map((image) => image.getAttribute("src"))).toEqual(["/api/trips/2/header-photo/file"]);
});

test("a header image that cannot be loaded leaves the row without a picture", () => {
  show([own], null, "beach");
  fireEvent.error(document.querySelector("li img")!);
  expect(document.querySelector("li img")).toBeNull();
  expect(screen.getByRole("link", { name: "Zomer" })).toBeTruthy();
});

/** The shared block an element is part of (layout.tsx). */
const block = (element: Element) => element.closest("[data-block]")?.getAttribute("data-block");

test("the trips are a section card, each the shared row with the trip's icon first, its dates and role chips", () => {
  show([others], true);
  const list = screen.getByRole("list");
  expect(list.closest("section")!.dataset.block).toBe("section-card");
  const row = list.querySelector("li")!;
  expect(row.dataset.block).toBe("row");
  expect(row.firstElementChild!.querySelector("svg")).toBeTruthy();
  expect([block(screen.getByText("Jul 4, 2026 – Jul 18, 2026")), block(screen.getByText("Your role: Admin")), block(screen.getByText("Owner: <b>Kim</b>"))]).toEqual(["chip", "chip", "row"]);
});

test("no trips is the shared empty state in the section card, with what is given to add one", () => {
  render(
    <Provider>
      <TripList trips={[]} allTrips={null} theme="default" locale="en" messages={en}>
        <button type="button">{en.trips.createFirst}</button>
      </TripList>
    </Provider>,
  );
  const empty = screen.getByText(en.trips.empty);
  expect(block(empty)).toBe("empty");
  const card = empty.closest("section")!;
  expect(card.dataset.block).toBe("section-card");
  expect(screen.getByRole("button", { name: en.trips.createFirst }).closest("section")).toBe(card);
});
