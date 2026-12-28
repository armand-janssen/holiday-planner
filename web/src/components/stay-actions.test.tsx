import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { Poi, Stay } from "@holiday-planner/shared";
import { afterEach, expect, test, vi } from "vitest";
import en from "../../../locales/en.json";
import nl from "../../../locales/nl.json";
import { loadPage } from "../navigate.ts";
import type { PlaceMap } from "./place-map.tsx";
import { Provider } from "../test/poi-categories.tsx";
import { tick } from "../test/tick.ts";
import { withOption } from "../test/with-option.ts";
import { StayActions } from "./stay-actions.tsx";

// The browser's own navigation does not exist in the test environment.
vi.mock("../navigate.ts", () => ({ loadPage: vi.fn() }));
// The app's router does not exist in the test environment either.
vi.mock("next/navigation", async (original) => ({ ...(await original<typeof import("next/navigation")>()), useRouter: () => ({ refresh: vi.fn() }) }));
// The real map needs a browser that draws. This one shows its markers, and an area, as text.
vi.mock("./place-map.tsx", () => ({
  PlaceMap: ({ markers, area }: Parameters<typeof PlaceMap>[0]) => (
    <ul>
      {markers.map(({ kind, place, onMove }, index) => (
        <li key={index}>{`${onMove ? "draggable " : ""}${kind} marker “${place.name}” at ${place.lat}, ${place.lon}`}</li>
      ))}
      {area && <li>{`area of ${area[0]!.length} points`}</li>}
    </ul>
  ),
}));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

// `$&` would be replaced by a careless text substitution.
const name = `<b>De Berk & "zo"</b> $& ⛺`;
const berk: Stay = withOption({ id: "3", type: "camping", place: { name, lat: 52.36, lon: 4.8852, osm: null, address: null, mapsQuery: null }, arrivalDate: "2026-07-08", departureDate: "2026-07-12" });

const poi = (id: string, name: string): Poi => ({ id, place: { name, lat: 52.3, lon: 4.9, osm: null, address: null, mapsQuery: null }, category: "shop", url: null, notes: null, source: "search", stayId: "3", day: null, dayOrder: null });

function open(answer: () => Promise<Response> = async () => new Response(null, { status: 204 }), messages = en, pois: Poi[] = []) {
  const fetchMock = vi.fn<typeof fetch>(answer);
  vi.stubGlobal("fetch", fetchMock);
  render(
    <Provider>
      <StayActions tripId="7" stay={berk} around={{ before: null, after: null }} travelMode="car" pois={pois} tileUrl="http://tiles.test/{z}/{x}/{y}.png" messages={messages} locale="en" isochroneMaxMinutes={{ "driving-car": 60, "cycling-regular": 60, "foot-walking": 30 }} />
    </Provider>,
  );
  return fetchMock;
}
const click = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
const markers = () => screen.queryAllByRole("listitem").map((item) => item.textContent);

test("the stay is on the map with the marker of its type", () => {
  open();
  expect(markers()).toEqual([`camping marker “${name}” at 52.36, 4.8852`]);
});

test("removing asks first, naming the stay exactly as it was entered, in both languages", () => {
  const fetchMock = open();
  click("Remove");
  expect(screen.getByText(/^Remove the stay/).textContent).toBe(`Remove the stay “${name}”? This cannot be undone.`);
  expect(fetchMock).not.toHaveBeenCalled();
  cleanup();
  open(undefined, nl);
  click("Verwijderen");
  expect(screen.getByText(/^Het verblijf/).textContent).toBe(`Het verblijf “${name}” verwijderen? Dit kan niet ongedaan worden gemaakt.`);
});

test("removing a stay with POIs says they are kept and become unassigned, and how many: one, or more, in both languages", () => {
  open(undefined, en, [poi("9", "Winkel")]);
  click("Remove");
  expect(screen.getByText(/^Remove the stay/).textContent).toBe(`Remove the stay “${name}”? Its 1 POI is kept and becomes unassigned. This cannot be undone.`);
  cleanup();
  open(undefined, en, [poi("9", "Winkel"), poi("10", "Bakker"), poi("11", "Markt")]);
  click("Remove");
  expect(screen.getByText(/^Remove the stay/).textContent).toBe(`Remove the stay “${name}”? Its 3 POIs are kept and become unassigned. This cannot be undone.`);
  cleanup();
  open(undefined, nl, [poi("9", "Winkel")]);
  click("Verwijderen");
  expect(screen.getByText(/^Het verblijf/).textContent).toBe(
    `Het verblijf “${name}” verwijderen? De 1 POI van dit verblijf blijft bewaard en is daarna niet meer toegewezen. Dit kan niet ongedaan worden gemaakt.`,
  );
  cleanup();
  open(undefined, nl, [poi("9", "Winkel"), poi("10", "Bakker")]);
  click("Verwijderen");
  expect(screen.getByText(/^Het verblijf/).textContent).toBe(
    `Het verblijf “${name}” verwijderen? De 2 POI's van dit verblijf blijven bewaard en zijn daarna niet meer toegewezen. Dit kan niet ongedaan worden gemaakt.`,
  );
});

test("the stay's POIs are on its map next to it, and only they can be dragged", () => {
  open(undefined, en, [poi("9", "Winkel"), poi("10", "Bakker")]);
  expect(markers()).toEqual([
    `camping marker “${name}” at 52.36, 4.8852`,
    "draggable poi-shop marker “Winkel” at 52.3, 4.9",
    "draggable poi-shop marker “Bakker” at 52.3, 4.9",
  ]);
});

test("after the confirmation the stay is removed and the trip opens", async () => {
  const fetchMock = open();
  click("Remove");
  click("Remove stay");
  await waitFor(() => expect(loadPage).toHaveBeenCalledWith("/trips/7?tab=stays"));
  const [url, init] = fetchMock.mock.calls[0];
  expect(url).toBe("/api/trips/7/stays/3");
  expect(init?.method).toBe("DELETE");
  expect(new Headers(init?.headers).get("content-type")).toBe("application/json");
});

test("cancelling removes nothing and takes the question away", () => {
  const fetchMock = open();
  click("Remove");
  click("Cancel");
  expect(screen.queryByText(/^Remove the stay/)).toBeNull();
  expect(fetchMock).not.toHaveBeenCalled();
  expect(loadPage).not.toHaveBeenCalled();
});

test.each([
  ["an unknown code", async () => Response.json({ code: "internal_error" }, { status: 500 }), en.errors.unknown],
  ["the code of an ended session", async () => Response.json({ code: "not_authenticated" }, { status: 401 }), en.errors.not_authenticated],
  ["forbidden", async () => Response.json({ code: "forbidden" }, { status: 403 }), en.errors.forbidden],
  ["something that is not JSON", async () => new Response("<html>", { status: 502 }), en.errors.unknown],
  [
    "no answer",
    async () => {
      throw new TypeError("network down");
    },
    en.errors.unknown,
  ],
])("a removal answered with %s shows the message for it and stays on the page", async (_, answer, message) => {
  open(answer);
  click("Remove");
  click("Remove stay");
  expect((await screen.findByRole("alert")).textContent).toBe(message);
  expect(screen.getByText(/^Remove the stay/)).toBeTruthy();
  expect(loadPage).not.toHaveBeenCalled();
});

test("a stay that was already removed elsewhere counts as removed: the trip opens", async () => {
  open(async () => Response.json({ code: "not_found" }, { status: 404 }));
  click("Remove");
  click("Remove stay");
  await waitFor(() => expect(loadPage).toHaveBeenCalledWith("/trips/7?tab=stays"));
  expect(screen.queryByRole("alert")).toBeNull();
});

test("editing puts the stay in the form, with the map of the place picker as the only map, and cancelling brings the stay back", () => {
  open();
  expect(screen.queryByLabelText("Arrival date")).toBeNull();
  click("Edit");
  expect((screen.getByLabelText("Arrival date") as HTMLInputElement).value).toBe("2026-07-08");
  expect(screen.getAllByRole("list")).toHaveLength(1);
  expect(markers()).toEqual([`place marker “${name}” at 52.36, 4.8852`]);
  click("Cancel");
  expect(screen.queryByLabelText("Arrival date")).toBeNull();
  expect(markers()).toEqual([`camping marker “${name}” at 52.36, 4.8852`]);
});

test("the edit form offers the trip's dates", () => {
  render(
    <Provider>
      <StayActions tripId="7" trip={{ startDate: "2026-07-04", endDate: "2026-07-18" }} stay={berk} around={{ before: null, after: null }} travelMode="car" pois={[]} tileUrl="http://tiles.test/{z}/{x}/{y}.png" messages={en} locale="en" isochroneMaxMinutes={{ "driving-car": 60, "cycling-regular": 60, "foot-walking": 30 }} />
    </Provider>,
  );
  click("Edit");
  const arrival = screen.getByLabelText("Arrival date") as HTMLInputElement;
  expect([arrival.min, arrival.max]).toEqual(["2026-07-04", "2026-07-17"]);
});

test("the reachability area of the stay is drawn on its map, and taken off it again", async () => {
  const area = [[{ lat: 52.3, lon: 4.8 }, { lat: 52.4, lon: 4.9 }, { lat: 52.3, lon: 5 }, { lat: 52.3, lon: 4.8 }]];
  const fetchMock = open(async () => Response.json({ area }));
  // The tool offers what the current user's settings allow.
  fireEvent.change(screen.getByLabelText("Travel mode for the area"), { target: { value: "foot-walking" } });
  expect([...(screen.getByLabelText("Minutes") as HTMLSelectElement).options].map((option) => option.value)).toEqual(["5", "10", "15", "20", "25", "30"]);
  click("Show area");
  await waitFor(() => expect(markers()).toEqual([`camping marker “${name}” at 52.36, 4.8852`, "area of 4 points"]));
  expect(JSON.parse(fetchMock.mock.calls[0]![1]!.body as string)).toEqual({ location: { lat: 52.36, lon: 4.8852 }, profile: "foot-walking", minutes: 15 });
  click("Hide area");
  expect(markers()).toEqual([`camping marker “${name}” at 52.36, 4.8852`]);
});

test("editing the stay takes its area away: after cancelling, the map and the tool agree that none is shown", async () => {
  const area = [[{ lat: 52.3, lon: 4.8 }, { lat: 52.4, lon: 4.9 }, { lat: 52.3, lon: 5 }, { lat: 52.3, lon: 4.8 }]];
  open(async () => Response.json({ area }));
  click("Show area");
  await waitFor(() => expect(markers()).toContain("area of 4 points"));
  click("Edit");
  click("Cancel");
  expect(markers()).toEqual([`camping marker “${name}” at 52.36, 4.8852`]);
  expect(screen.getByText("No area shown.")).toBeTruthy();
});

test("an area still being asked for when the stay is edited never reaches the map", async () => {
  const area = [[{ lat: 52.3, lon: 4.8 }, { lat: 52.4, lon: 4.9 }, { lat: 52.3, lon: 5 }, { lat: 52.3, lon: 4.8 }]];
  let answer: (response: Response) => void = () => {};
  const fetchMock = open(() => new Promise<Response>((resolve) => (answer = resolve)));
  click("Show area");
  await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
  click("Edit");
  click("Cancel");
  answer(Response.json({ area }));
  // Give the late answer every chance to arrive.
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(markers()).toEqual([`camping marker “${name}” at 52.36, 4.8852`]);
  expect(screen.getByText("No area shown.")).toBeTruthy();
});

test("a reader sees the stay on the map and may show its reachability area, but changes nothing and drags no marker", () => {
  render(
    <Provider>
      <StayActions tripId="7" stay={berk} around={{ before: null, after: null }} travelMode="car" pois={[poi("9", "Markt")]} tileUrl="http://tiles.test/{z}/{x}/{y}.png" messages={en} locale="en" isochroneMaxMinutes={{ "driving-car": 60, "cycling-regular": 60, "foot-walking": 30 }} readOnly />
    </Provider>,
  );
  // Neither marker says "draggable".
  expect(markers()).toEqual([`camping marker “${name}” at 52.36, 4.8852`, "poi-shop marker “Markt” at 52.3, 4.9"]);
  expect(screen.queryByRole("button", { name: en.stays.edit })).toBeNull();
  expect(screen.queryByRole("button", { name: en.stays.remove })).toBeNull();
  // Seeing the area is viewing: the reachability tool stays.
  expect(screen.getByRole("button", { name: en.reachability.show })).toBeTruthy();
});

test("the question before removing, with why it failed, is the shared confirm box", async () => {
  open(async () => Response.json({ code: "forbidden" }, { status: 403 }));
  click("Remove");
  const box = screen.getByText(/^Remove the stay/).closest("[data-block]")!;
  expect(box.getAttribute("data-block")).toBe("confirm");
  click(en.stays.removeConfirmed);
  expect((await screen.findByRole("alert")).closest("[data-block]")).toBe(box);
});

test("a stay without dates has the normal marker of its type on its own map, with its POIs next to it", () => {
  render(
    <Provider>
      <StayActions tripId="7" stay={{ ...berk, arrivalDate: null, departureDate: null }} around={{ before: null, after: null }} travelMode="car" pois={[poi("5", "Bakker")]} tileUrl="http://tiles.test/{z}/{x}/{y}.png" messages={en} locale="en" isochroneMaxMinutes={{ "driving-car": 60, "cycling-regular": 60, "foot-walking": 30 }} readOnly />
    </Provider>,
  );
  expect(markers().map((marker) => marker?.split(" ")[0])).toEqual(["camping", "poi-shop"]);
});

test("the edit form of a stay without dates gets the trip's stays and crossings: its dates start after them", async () => {
  render(
    <Provider>
      <StayActions tripId="7" trip={{ startDate: "2026-07-04", endDate: "2026-07-18" }} stays={[{ arrivalDate: "2026-07-04", departureDate: "2026-07-08" }]} crossings={[{ departureDate: "2026-07-08", arrivalDate: "2026-07-09" }]} stay={{ ...berk, arrivalDate: null, departureDate: null }} around={{ before: null, after: null }} travelMode="car" pois={[]} tileUrl="http://tiles.test/{z}/{x}/{y}.png" messages={en} locale="en" isochroneMaxMinutes={{ "driving-car": 60, "cycling-regular": 60, "foot-walking": 30 }} />
    </Provider>,
  );
  click("Edit");
  await tick(screen.getByRole("checkbox", { name: en.stays.noDatesYet }));
  expect((await screen.findByLabelText<HTMLInputElement>("Arrival date")).value).toBe("2026-07-09");
});
