import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { Poi, Stay } from "@holiday-planner/shared";
import { afterEach, expect, test, vi } from "vitest";
import en from "../../../locales/en.json";
import nl from "../../../locales/nl.json";
import { loadPage } from "../navigate.ts";
import type { PlaceMap } from "./place-map.tsx";
import { PoiForm } from "./poi-form.tsx";
import { Provider } from "../test/poi-categories.tsx";
import { withOption } from "../test/with-option.ts";

// The browser's own navigation does not exist in the test environment.
vi.mock("../navigate.ts", () => ({ loadPage: vi.fn() }));
// The real map needs a browser that draws. This one has one spot to click.
vi.mock("./place-map.tsx", () => ({
  PlaceMap: ({ onClick }: Parameters<typeof PlaceMap>[0]) => (
    <button type="button" onClick={() => onClick?.({ lat: 48.85837, lon: 2.29448 })}>
      a spot on the map
    </button>
  ),
}));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

const stays: Stay[] = [
  withOption({ id: "3", type: "camping", place: { name: "De Berk", lat: 52.36, lon: 4.8852, osm: null, address: null, mapsQuery: null }, arrivalDate: "2026-07-05", departureDate: "2026-07-08" }),
  withOption({ id: "4", type: "hotel", place: { name: "Hotel Maas", lat: 50.85, lon: 5.69, osm: null, address: null, mapsQuery: null }, arrivalDate: "2026-07-10", departureDate: "2026-07-14" }),
];
const museum: Poi = {
  id: "9",
  place: { name: `<b>Rijks & "zo"</b>`, lat: 52.36, lon: 4.8852, osm: { type: "W", id: 29989787 }, address: "Museumstraat 1, Amsterdam", mapsQuery: "Rijksmuseum, Museumstraat 1, Amsterdam" },
  category: "museum",
  url: "https://www.rijksmuseum.nl/nl",
  notes: "Nachtwacht.\nOp maandag rustig.",
  source: "search",
  stayId: "4",
  day: null,
  dayOrder: null,
};

function open({ poi, stayId, tripStays = stays, answer = async () => Response.json(museum), messages = en }: { poi?: Poi; stayId?: string; tripStays?: Stay[]; answer?: () => Promise<Response>; messages?: typeof en } = {}) {
  // The address lookup after a click on the map finds nothing.
  const fetchMock = vi.fn<typeof fetch>(async (url) => (String(url).startsWith("/api/geocode/") ? Response.json({ name: null }) : answer()));
  vi.stubGlobal("fetch", fetchMock);
  render(
    <Provider locale={messages === nl ? "nl" : "en"}>
      <PoiForm tripId="7" stays={tripStays} poi={poi} stayId={stayId} tileUrl="http://tiles.test/{z}/{x}/{y}.png" messages={messages} locale="en" />
    </Provider>,
  );
  return fetchMock;
}
const field = (label: string) => screen.getByLabelText(label) as HTMLInputElement;
const fill = (label: string, value: string) => fireEvent.change(field(label), { target: { value } });
const click = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
const options = (label: string) => [...field(label).querySelectorAll("option")].map((option) => option.textContent);
/** What was sent to save the POI. */
function sent(fetchMock: ReturnType<typeof open>) {
  const [url, init] = fetchMock.mock.calls.find(([url]) => String(url).startsWith("/api/trips/"))!;
  return { url, method: init?.method, type: new Headers(init?.headers).get("content-type"), body: JSON.parse(String(init?.body)) };
}
/** The message that belongs to the field `label`, and whether the field is marked as wrong. */
function messageAt(label: string) {
  const ids = (field(label).getAttribute("aria-describedby") ?? "").split(" ");
  const text = ids.map((id) => document.getElementById(id)?.textContent ?? "").join("");
  return { invalid: field(label).getAttribute("aria-invalid") === "true", text };
}

test("a new POI is sent with its place, category, url, notes, stay and how its location was chosen; unassigned, the trip opens", async () => {
  const fetchMock = open();
  expect(options("Category")).toEqual(["Museum", "Parking", "Restaurant", "Sight", "Viewpoint", "Shop", "Other"]);
  expect(options("Stay")).toEqual(["Not assigned to a stay", "De Berk (Jul 5, 2026 – Jul 8, 2026)", "Hotel Maas (Jul 10, 2026 – Jul 14, 2026)"]);
  expect(field("Stay").value).toBe("");
  fill("Coordinates", "52.3600, 4.8852");
  fill("Name", "Rijksmuseum");
  fill("Address", "Museumstraat 1");
  fill("Category", "viewpoint");
  fill("Website", " https://example.com/a ");
  fill("Notes", "Mooi.\nDruk.");
  click("Save");
  await waitFor(() => expect(loadPage).toHaveBeenCalledWith("/trips/7?tab=pois"));
  expect(sent(fetchMock)).toEqual({
    url: "/api/trips/7/pois",
    method: "POST",
    type: "application/json",
    body: { place: { name: "Rijksmuseum", lat: 52.36, lon: 4.8852, osm: null, address: "Museumstraat 1" }, category: "viewpoint", url: " https://example.com/a ", notes: "Mooi.\nDruk.", stayId: null, source: "coordinates" },
  });
});

test("a new POI added from a stay starts assigned to it, and that stay opens after saving", async () => {
  const fetchMock = open({ stayId: "3" });
  expect(field("Stay").value).toBe("3");
  click("a spot on the map");
  click("Save");
  await waitFor(() => expect(loadPage).toHaveBeenCalledWith("/trips/7/stays/3"));
  expect(sent(fetchMock).body).toMatchObject({ stayId: "3", source: "map-click", category: "museum", url: "", notes: "" });
});

test("a stay in the address that the trip does not have is not chosen", () => {
  open({ stayId: "999" });
  expect(field("Stay").value).toBe("");
});

test("an existing POI is shown as it is; changed without touching its location it keeps its source, and its own page opens", async () => {
  const fetchMock = open({ poi: museum });
  expect(field("Name").value).toBe(museum.place.name);
  expect(field("Coordinates").value).toBe("52.36000, 4.88520");
  expect(field("Category").value).toBe("museum");
  expect(field("Stay").value).toBe("4");
  expect(field("Website").value).toBe(museum.url);
  expect(field("Notes").value).toBe(museum.notes);
  fill("Stay", "");
  fill("Category", "shop");
  fill("Website", "");
  click("Save");
  await waitFor(() => expect(loadPage).toHaveBeenCalledWith("/trips/7/pois/9"));
  expect(sent(fetchMock)).toMatchObject({
    url: "/api/trips/7/pois/9",
    method: "PUT",
    body: { place: museum.place, category: "shop", url: "", notes: museum.notes, stayId: null, source: "search" },
  });
});

test("an existing POI whose location is chosen anew gets the source of how", async () => {
  const fetchMock = open({ poi: museum });
  click("a spot on the map");
  click("Save");
  await waitFor(() => expect(loadPage).toHaveBeenCalled());
  expect(sent(fetchMock).body).toMatchObject({ place: { lat: 48.85837, lon: 2.29448 }, source: "map-click", stayId: "4" });
});

test.each([
  ["url", "invalid", "Website", en.pois.invalid.url],
  ["url", "too_long", "Website", en.pois.invalid.url],
  ["notes", "too_long", "Notes", en.pois.invalid.notes],
  ["category", "invalid", "Category", en.pois.invalid.category],
  ["stayId", "invalid", "Stay", en.pois.invalid.stayId],
])("a refused %s (%s) shows its message at that field, and nothing is lost", async (refusedField, reason, label, message) => {
  open({ poi: museum, answer: async () => Response.json({ code: "validation_failed", field: refusedField, reason }, { status: 400 }) });
  fill("Notes", "Nieuw");
  click("Save");
  await waitFor(() => expect(messageAt(label)).toEqual({ invalid: true, text: expect.stringContaining(message) }));
  expect(screen.queryByRole("alert")).toBeNull();
  expect(field("Notes").value).toBe("Nieuw");
  expect(loadPage).not.toHaveBeenCalled();
});

test.each([
  ["a refused address", async () => Response.json({ code: "validation_failed", field: "address", reason: "invalid_characters" }, { status: 400 }), en.places.invalidAddress],
  ["a refused name", async () => Response.json({ code: "validation_failed", field: "name", reason: "too_long" }, { status: 400 }), en.places.invalidName],
  ["refused coordinates", async () => Response.json({ code: "invalid_coordinates" }, { status: 400 }), en.errors.invalid_coordinates],
  ["an ended session", async () => Response.json({ code: "not_authenticated" }, { status: 401 }), en.errors.not_authenticated],
  ["an unknown code", async () => Response.json({ code: "internal_error" }, { status: 500 }), en.errors.unknown],
  ["something that is not JSON", async () => new Response("<html>", { status: 502 }), en.errors.unknown],
  [
    "no answer",
    async () => {
      throw new TypeError("network down");
    },
    en.errors.unknown,
  ],
])("saving answered with %s shows the message for it at the save button", async (_, answer, message) => {
  open({ poi: museum, answer });
  click("Save");
  expect((await screen.findByRole("alert")).textContent).toBe(message);
  expect(loadPage).not.toHaveBeenCalled();
});

test("categories and the choice for no stay are in the language of the UI", () => {
  open({ messages: nl });
  expect(options("Categorie")).toEqual(["Museum", "Parkeerplaats", "Restaurant", "Bezienswaardigheid", "Uitzichtpunt", "Winkel", "Anders"]);
  expect(options("Verblijf")[0]).toBe("Niet toegewezen aan een verblijf");
});

test("url and notes cannot be typed longer than the API takes", () => {
  open();
  expect(field("Website").maxLength).toBe(500);
  expect(field("Notes").maxLength).toBe(2000);
});

test("a disabled category is offered only to the POI that has it, which keeps it when something else is changed", async () => {
  const form = (poi?: Poi) => (
    <Provider disabled="museum">
      <PoiForm tripId="7" stays={stays} poi={poi} tileUrl="http://tiles.test/{z}/{x}/{y}.png" messages={en} locale="en" />
    </Provider>
  );
  render(form());
  // A new POI starts with the first one that is offered.
  expect([options("Category")[0], field("Category").value]).toEqual(["Parking", "parking"]);
  cleanup();
  render(form({ ...museum, category: "shop" }));
  expect(options("Category")).not.toContain("Museum");
  cleanup();

  const fetchMock = vi.fn<typeof fetch>(async () => Response.json(museum));
  vi.stubGlobal("fetch", fetchMock);
  render(form(museum));
  expect(field("Category").value).toBe("museum");
  fill("Notes", "Dicht");
  click("Save");
  await waitFor(() => expect(loadPage).toHaveBeenCalled());
  expect(sent(fetchMock).body).toMatchObject({ category: "museum", notes: "Dicht" });
});

test.each([
  ["en", en, "De Berk (Without dates)", "Stay"],
  ["nl", nl, "De Berk (Zonder datum)", "Verblijf"],
] as const)("a stay without dates is offered after those with dates, says so in place of its dates, and gets the POI (%s)", async (_, messages, offered, label) => {
  const loose: Stay = { ...stays[0]!, id: "9", arrivalDate: null, departureDate: null };
  // Opened from the page of that stay.
  const fetchMock = open({ tripStays: [...stays, loose], stayId: "9", messages });
  expect(options(label)).toHaveLength(4);
  expect(options(label).at(-1)).toBe(offered);
  expect(field(label).value).toBe("9");
  click("a spot on the map");
  fireEvent.change(field(messages.places.name), { target: { value: "Meer" } });
  click(messages.places.save);
  await waitFor(() => expect(loadPage).toHaveBeenCalledExactlyOnceWith("/trips/7/stays/9"));
  expect(sent(fetchMock).body.stayId).toBe("9");
});
