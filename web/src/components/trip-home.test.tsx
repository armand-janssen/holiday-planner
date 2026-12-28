import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { Crossing, Poi, Stay, Trip } from "@holiday-planner/shared";
import { afterEach, expect, test, vi } from "vitest";
import en from "../../../locales/en.json";
import nl from "../../../locales/nl.json";
import type { PlaceMap } from "./place-map.tsx";
import { Provider } from "../test/poi-categories.tsx";
import { withOption } from "../test/with-option.ts";
import { TripEditing, useTripEditing } from "./trip-editing.tsx";
import { TripHome } from "./trip-home.tsx";

// The app's router does not exist in the test environment. Moving a POI and changing home ask it for the page's data again.
const refresh = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", async (original) => ({ ...(await original<typeof import("next/navigation")>()), useRouter: () => ({ refresh }) }));
// The real map needs a browser that draws. This one shows its markers and its tile address as text,
// and has a button for every marker that can be dragged: it drops the marker at the Eiffel Tower.
vi.mock("./place-map.tsx", () => ({
  PlaceMap: ({ markers, tileUrl, wholeTrip }: Parameters<typeof PlaceMap>[0]) => (
    <ul aria-label={`map from ${tileUrl}`} data-whole-trip={wholeTrip ? "offered" : "not offered"}>
      {markers.map(({ kind, place, href, details, onMove, selected }, index) => (
        <li key={index}>
          {`${kind} marker “${place.name}” at ${place.lat}, ${place.lon}${href ? ` to ${href}` : ""}${details ? ` showing ${JSON.stringify(details)}` : ""}`}
          {selected !== undefined && ` chosen ${selected}`}
          {onMove && (
            <button type="button" onClick={async () => moved(await onMove({ lat: 48.85837, lon: 2.29448 }))}>
              drag
            </button>
          )}
        </li>
      ))}
    </ul>
  ),
}));

// What the map was told after a drag: true when the move was saved, false when the marker must go back.
const moved = vi.fn<(saved: boolean) => void>();

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

const summer: Trip = { id: "7", name: "Zomer", startDate: "2026-07-04", endDate: "2026-07-18", travelMode: "car", home: null };
const home = { name: `<b>Thuis & "zo"</b>`, lat: 52.36, lon: 4.8852 };

/** Stands in for the trip's Edit button: turns edit mode on and off. */
function EditMode() {
  const [editing, setEditing] = useTripEditing();
  return (
    <button type="button" onClick={() => setEditing(!editing)}>
      edit mode
    </button>
  );
}

function open(trip: Trip, answer: () => Promise<Response> = async () => Response.json(trip), messages = en, stays: Stay[] = [], pois: Poi[] = []) {
  const fetchMock = vi.fn<typeof fetch>(answer);
  vi.stubGlobal("fetch", fetchMock);
  render(
    <Provider locale={messages === nl ? "nl" : "en"}>
      <TripEditing>
        <TripHome trip={trip} stays={stays} pois={pois} tileUrl="http://tiles.test/{z}/{x}/{y}.png" messages={messages} locale="en" />
        <EditMode />
      </TripEditing>
    </Provider>,
  );
  return fetchMock;
}
const click = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
const fill = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const markers = () => screen.queryAllByRole("listitem").map((item) => item.textContent?.replace(/drag$/, ""));
const wholeTrip = () => screen.getByRole("list").getAttribute("data-whole-trip");

test("without a home, Set home shows its icon and its text in the default theme too: it is not a row action", () => {
  open(summer);
  const set = screen.getByRole("button", { name: "Set home" });
  expect(set.textContent).toBe("Set home");
  expect(set.querySelector("svg")).not.toBeNull();
});

test("a trip without home says so, shows the map without a marker and offers to set home", () => {
  open(summer);
  expect(screen.getByText("No home location: the trip starts at the first stay.")).toBeTruthy();
  expect(screen.getByRole("list", { name: "map from http://tiles.test/{z}/{x}/{y}.png" })).toBeTruthy();
  expect(markers()).toEqual([]);
  expect(screen.getByRole("button", { name: "Set home" })).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Remove home" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Change home" })).toBeNull();
  // No place, so nothing to open in Google Maps.
  expect(screen.queryByRole("link")).toBeNull();
});

test("home is shown by name, exactly as entered, with its own marker on the map", () => {
  open({ ...summer, home });
  expect(screen.getByText(home.name)).toBeTruthy();
  expect(markers()).toEqual([`home marker “${home.name}” at 52.36, 4.8852`]);
  expect(screen.queryByText("No home location: the trip starts at the first stay.")).toBeNull();
  expect(screen.queryByRole("button", { name: "Set home" })).toBeNull();
  const link = screen.getByRole("link", { name: `Open in Google Maps: ${home.name}` });
  // In the default theme a row action is its icon alone (FR-74).
  expect(link.textContent).toBe("");
  expect(link.querySelector("svg")).not.toBeNull();
  expect([link.getAttribute("href"), link.getAttribute("target"), link.getAttribute("rel")]).toEqual([
    "https://www.google.com/maps/search/?api=1&query=52.36000,4.88520",
    "_blank",
    "noopener noreferrer",
  ]);
});

test("the trip's stays are on the map next to home, each with the marker of its type and the address of its page", () => {
  const stays: Stay[] = [
    withOption({ id: "3", type: "hotel", place: { name: "Hotel", lat: 51.9, lon: 4.5, osm: null, address: null, mapsQuery: null }, arrivalDate: "2026-07-04", departureDate: "2026-07-08" }),
    withOption({ id: "4", type: "camping", place: { name: "De Berk", lat: 50.9, lon: 5.7, osm: null, address: null, mapsQuery: null }, arrivalDate: "2026-07-08", departureDate: "2026-07-12" }),
    withOption({ id: "5", type: "bnb", place: { name: "B&B", lat: 50.8, lon: 5.6, osm: null, address: null, mapsQuery: null }, arrivalDate: "2026-07-12", departureDate: "2026-07-14" }),
    withOption({ id: "6", type: "other", place: { name: "Oma", lat: 53.2, lon: 6.6, osm: null, address: null, mapsQuery: null }, arrivalDate: "2026-07-14", departureDate: "2026-07-16" }),
  ];
  open({ ...summer, home }, undefined, en, stays);
  expect(markers()).toEqual([
    `home marker “${home.name}” at 52.36, 4.8852`,
    "hotel marker “Hotel” at 51.9, 4.5 to /trips/7/stays/3",
    "camping marker “De Berk” at 50.9, 5.7 to /trips/7/stays/4",
    "bnb marker “B&B” at 50.8, 5.6 to /trips/7/stays/5",
    "other marker “Oma” at 53.2, 6.6 to /trips/7/stays/6",
  ]);
  expect(wholeTrip()).toBe("offered");
  // While home is being picked the map shows that place only.
  click("edit mode");
  click("Change home");
  expect(markers()).toEqual([`place marker “${home.name}” at 52.36, 4.8852`]);
});

test.each([
  ["en", en, "Without dates"],
  ["nl", nl, "Zonder datum"],
] as const)("a stay without dates is on the map with the marker of an option that is not chosen and says so; its other options are not there (%s)", (_, messages, label) => {
  const at = (name: string) => ({ name, lat: 50.9, lon: 5.7, osm: null, address: null, mapsQuery: null });
  const loose: Stay = withOption({ id: "9", type: "bnb", place: at("Los"), arrivalDate: null, departureDate: null });
  loose.options.push({ ...loose.options[0]!, id: "99", chosen: false, type: "hotel", place: at("Andere plek") });
  open({ ...summer, home }, undefined, messages, [berk, loose]);
  expect(markers()).toEqual([
    `home marker “${home.name}” at 52.36, 4.8852`,
    // Under the stays with dates: at one place the planned one is on top.
    `option-bnb marker “Los” at 50.9, 5.7 to /trips/7/stays/9 showing {"label":"${label}","notes":null,"url":null}`,
    "camping marker “De Berk” at 52.4, 4.9 to /trips/7/stays/3",
  ]);
  cleanup();
  // The only stay of the trip: home and that stay.
  open({ ...summer, home }, undefined, messages, [loose]);
  expect(markers().map((marker) => marker?.split(" ")[0])).toEqual(["home", "option-bnb"]);
});

test("the same place twice in a trip, on the way out and on the way back, is two markers, each to its own stay", () => {
  const berk = { type: "camping" as const, place: { name: "De Berk", lat: 50.9, lon: 5.7, osm: null, address: null, mapsQuery: null } };
  open(summer, undefined, en, [
    withOption({ ...berk, id: "3", arrivalDate: "2026-07-04", departureDate: "2026-07-06" }),
    withOption({ ...berk, id: "4", arrivalDate: "2026-07-16", departureDate: "2026-07-18" }),
  ]);
  expect(markers()).toEqual([
    "camping marker “De Berk” at 50.9, 5.7 to /trips/7/stays/3",
    "camping marker “De Berk” at 50.9, 5.7 to /trips/7/stays/4",
  ]);
});

test("setting home saves the picked place on the trip and fetches the page's data again, without edit mode", async () => {
  const fetchMock = open(summer);
  click("Set home");
  fill("Coordinates", "52.3600, 4.8852");
  fill("Name", "Thuis");
  click("Save");
  // The picker makes way for the map, and the focus is not lost with it.
  await waitFor(() => expect(screen.queryByLabelText("Coordinates")).toBeNull());
  await waitFor(() => expect(document.activeElement?.contains(screen.getByRole("button", { name: "Set home" }))).toBe(true));
  expect(document.activeElement).not.toBe(document.body);
  expect(refresh).toHaveBeenCalledTimes(1);
  const [url, init] = fetchMock.mock.calls[0];
  expect(url).toBe("/api/trips/7/home");
  expect(init?.method).toBe("PUT");
  expect(new Headers(init?.headers).get("content-type")).toBe("application/json");
  expect(JSON.parse(init?.body as string)).toEqual({ name: "Thuis", lat: 52.36, lon: 4.8852 });
});

test("changing and removing home are offered in edit mode only; its link to Google Maps always", () => {
  open({ ...summer, home });
  const offered = () => ["Change home", "Remove home"].map((name) => !!screen.queryByRole("button", { name }));
  expect(offered()).toEqual([false, false]);
  expect(screen.getByRole("link", { name: `Open in Google Maps: ${home.name}` })).toBeTruthy();
  click("edit mode");
  expect(offered()).toEqual([true, true]);
  expect(screen.getByRole("link", { name: `Open in Google Maps: ${home.name}` })).toBeTruthy();
  click("edit mode");
  expect(offered()).toEqual([false, false]);
});

test("a place being picked is not lost when edit mode is left: the picker has its own Save and Cancel", () => {
  open({ ...summer, home });
  click("edit mode");
  click("Change home");
  fill("Name", "Nieuw thuis");
  click("edit mode");
  expect((screen.getByLabelText("Name") as HTMLInputElement).value).toBe("Nieuw thuis");
  click("Cancel");
  expect(screen.queryByRole("button", { name: "Change home" })).toBeNull();
});

test("changing home starts from the home there is, and cancelling changes nothing", () => {
  const fetchMock = open({ ...summer, home }, undefined, nl);
  click("edit mode");
  click("Thuis wijzigen");
  expect((screen.getByLabelText("Naam") as HTMLInputElement).value).toBe(home.name);
  expect((screen.getByLabelText("Coördinaten") as HTMLInputElement).value).toBe("52.36000, 4.88520");
  // While picking, the map shows the place being picked, which is not the trip.
  expect(markers()).toEqual([`place marker “${home.name}” at 52.36, 4.8852`]);
  expect(wholeTrip()).toBe("not offered");
  click("Annuleren");
  expect(screen.queryByLabelText("Naam")).toBeNull();
  expect(markers()).toEqual([`home marker “${home.name}” at 52.36, 4.8852`]);
  expect(wholeTrip()).toBe("offered");
  expect(fetchMock).not.toHaveBeenCalled();
});

test("removing home deletes it from the trip and fetches the page's data again", async () => {
  const fetchMock = open({ ...summer, home }, async () => new Response(null, { status: 204 }));
  click("edit mode");
  click("Remove home");
  await waitFor(() => expect(refresh).toHaveBeenCalledTimes(1));
  const [url, init] = fetchMock.mock.calls[0];
  expect(url).toBe("/api/trips/7/home");
  expect(init?.method).toBe("DELETE");
  expect(new Headers(init?.headers).get("content-type")).toBe("application/json");
});

test.each([
  [{ code: "invalid_coordinates" }, en.errors.invalid_coordinates],
  [{ code: "validation_failed", field: "name", reason: "invalid_characters" }, en.places.invalidName],
  [{ code: "not_found" }, en.errors.not_found],
  [{ code: "something_new" }, en.errors.unknown],
])("a home the API refuses with %j stays in the picker with its message", async (refusal, message) => {
  open(summer, async () => Response.json(refusal, { status: 400 }));
  click("Set home");
  fill("Coordinates", "52.36 4.8852");
  click("Save");
  expect((await screen.findByRole("alert")).textContent).toBe(message);
  expect((screen.getByLabelText("Coordinates") as HTMLInputElement).value).toBe("52.36 4.8852");
  expect(refresh).not.toHaveBeenCalled();
});

test("a removal that fails says so and keeps home on the page", async () => {
  open({ ...summer, home }, async () => {
    throw new TypeError("network down");
  });
  click("edit mode");
  click("Remove home");
  expect((await screen.findByRole("alert")).textContent).toBe("Something went wrong. Try again.");
  expect(markers()).toEqual([`home marker “${home.name}” at 52.36, 4.8852`]);
  expect(refresh).not.toHaveBeenCalled();
});

test("the message of a removal that failed is gone when the picker opens", async () => {
  open({ ...summer, home }, async () => Response.json({ code: "internal_error" }, { status: 500 }));
  click("edit mode");
  click("Remove home");
  expect((await screen.findByRole("alert")).textContent).toBe("Something went wrong. Try again.");
  click("Change home");
  expect(screen.getByLabelText("Coordinates")).toBeTruthy();
  expect(screen.queryByRole("alert")).toBeNull();
});

// The trip's POIs on the map.

const museum: Poi = {
  id: "9",
  place: { name: `<b>Rijks & "zo"</b>`, lat: 52.36, lon: 4.8852, osm: { type: "W", id: 29989787 }, address: "Museumstraat 1, Amsterdam", mapsQuery: "Rijksmuseum, Museumstraat 1, Amsterdam" },
  category: "museum",
  url: "https://www.rijksmuseum.nl/nl",
  notes: "Nachtwacht.",
  source: "search",
  stayId: "3",
  day: null,
  dayOrder: null,
};
const parking: Poi = { id: "10", place: { name: "P+R", lat: 52.3, lon: 4.9, osm: null, address: null, mapsQuery: null }, category: "parking", url: null, notes: null, source: "coordinates", stayId: null, day: null, dayOrder: null };
const berk: Stay = withOption({ id: "3", type: "camping", place: { name: "De Berk", lat: 52.4, lon: 4.9, osm: null, address: null, mapsQuery: null }, arrivalDate: "2026-07-08", departureDate: "2026-07-12" });

test("the trip's POIs are on the map, assigned or not, each with the marker of its category, its page and its details with the category in the UI's language", () => {
  open({ ...summer, home }, undefined, nl, [berk], [museum, parking, { ...parking, id: "11", category: "sight" }]);
  expect(markers().slice(2)).toEqual([
    `poi-museum marker “${museum.place.name}” at 52.36, 4.8852 to /trips/7/pois/9 showing {"label":"Museum","notes":"Nachtwacht.","url":"https://www.rijksmuseum.nl/nl"}`,
    `poi-parking marker “P+R” at 52.3, 4.9 to /trips/7/pois/10 showing {"label":"Parkeerplaats","notes":null,"url":null}`,
    `poi-castle marker “P+R” at 52.3, 4.9 to /trips/7/pois/11 showing {"label":"Bezienswaardigheid","notes":null,"url":null}`,
  ]);
});

test("only the POI markers can be dragged: not home, not a stay", () => {
  open({ ...summer, home }, undefined, en, [berk], [museum, parking]);
  expect(screen.getAllByRole("button", { name: "drag" })).toHaveLength(2);
  expect(screen.getAllByRole("listitem").filter((item) => item.textContent?.endsWith("drag")).map((item) => item.textContent?.split(" ")[0])).toEqual(["poi-museum", "poi-parking"]);
});

test("a dragged POI is saved at the spot it was dropped at, with everything else as it was, and the page's data is fetched again", async () => {
  const fetchMock = open(summer, async () => Response.json(museum), en, [berk], [museum, parking]);
  fireEvent.click(screen.getAllByRole("button", { name: "drag" })[0]);
  await waitFor(() => expect(moved).toHaveBeenCalledExactlyOnceWith(true));
  expect(refresh).toHaveBeenCalledTimes(1);
  const [url, init] = fetchMock.mock.calls[0];
  expect(url).toBe("/api/trips/7/pois/9");
  expect(init?.method).toBe("PUT");
  expect(new Headers(init?.headers).get("content-type")).toBe("application/json");
  // The location was now chosen on the map, and is no longer the OpenStreetMap object it was found as.
  expect(JSON.parse(String(init?.body))).toEqual({
    place: { name: museum.place.name, lat: 48.85837, lon: 2.29448, osm: null, address: null, mapsQuery: null },
    category: "museum",
    url: museum.url,
    notes: museum.notes,
    stayId: "3",
    source: "map-click",
    // Sent as they are; the API leaves the day to its own address.
    day: null,
    dayOrder: null,
  });
  expect(screen.queryByRole("alert")).toBeNull();
});

test.each([
  ["forbidden", async () => Response.json({ code: "forbidden" }, { status: 403 }), en.errors.forbidden],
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
])("a move answered with %s puts the marker back and says the POI was not moved and why", async (_, answer, message) => {
  open(summer, answer, en, [], [museum]);
  fireEvent.click(screen.getByRole("button", { name: "drag" }));
  await waitFor(() => expect(moved).toHaveBeenCalledExactlyOnceWith(false));
  expect(screen.getByRole("alert").textContent).toBe(`The POI was not moved. ${message}`);
  expect(refresh).not.toHaveBeenCalled();
});

test("the message of a move that failed is gone after a move that is saved", async () => {
  let fails = true;
  open(summer, async () => (fails ? Response.json({ code: "internal_error" }, { status: 500 }) : Response.json(museum)), en, [], [museum]);
  fireEvent.click(screen.getByRole("button", { name: "drag" }));
  await screen.findByRole("alert");
  fails = false;
  fireEvent.click(screen.getByRole("button", { name: "drag" }));
  await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
  expect(moved.mock.calls).toEqual([[false], [true]]);
});

test("a reader sees home and the map, with nothing to change and no marker to drag", () => {
  render(
    <Provider>
      <TripHome trip={{ ...summer, home }} stays={[berk]} pois={[museum, parking]} tileUrl="http://tiles.test/{z}/{x}/{y}.png" messages={en} locale="en" readOnly />
    </Provider>,
  );
  expect(screen.getAllByText(home.name).length).toBeGreaterThan(0);
  expect(markers()).toHaveLength(4);
  expect(screen.queryAllByRole("button")).toEqual([]);
});

test("home is a section card without rows, its title Home with the icon of home; no home is the shared empty state", () => {
  open(summer);
  const heading = screen.getByRole("heading", { name: "Home" });
  const card = heading.closest("section")!;
  expect(card.dataset.block).toBe("section-card");
  // A region named by its title, like the legs, the members and the links.
  expect(screen.getByRole("region", { name: "Home" })).toBe(card);
  expect(heading.querySelector("svg")).toBeTruthy();
  expect(card.querySelectorAll('[data-block="row"]')).toHaveLength(0);
  expect(screen.getByText("No home location: the trip starts at the first stay.").closest("[data-block]")?.getAttribute("data-block")).toBe("empty");
});

test("home's icon is on its title only, once: not again before the name of home or the line that there is none", () => {
  open({ ...summer, home });
  const heading = screen.getByRole("heading", { name: "Home" });
  const card = heading.closest("section")!;
  expect(within(card).getAllByRole("heading")).toHaveLength(1);
  expect(screen.getByText(home.name).querySelector("svg")).toBeNull();
  cleanup();
  open(summer);
  expect(screen.getByText("No home location: the trip starts at the first stay.").closest("[data-block]")!.querySelector("svg")).toBeNull();
});

test("a stay chosen to show on the map is chosen on it; after the picker is cancelled the map comes back without choosing it again", () => {
  const berk: Stay = withOption({ id: "3", type: "camping", place: { name: "De Berk", lat: 52.36, lon: 4.8852, osm: null, address: null, mapsQuery: null }, arrivalDate: "2026-07-05", departureDate: "2026-07-08" });
  const page = (count: number) => (
    <Provider>
      <TripEditing>
        <TripHome trip={{ ...summer, home }} stays={[berk]} pois={[]} tileUrl="http://tiles.test/{z}/{x}/{y}.png" messages={en} locale="en" selectedStay={{ id: "3", count }} />
        <EditMode />
      </TripEditing>
    </Provider>
  );
  const { rerender } = render(page(1));
  expect(markers()[1]).toBe("camping marker “De Berk” at 52.36, 4.8852 to /trips/7/stays/3 chosen 1");
  click("edit mode");
  // Cancelled: the map is made anew, and must not show the old choice once more.
  click("Change home");
  click("Cancel");
  expect(markers()[1]).toBe("camping marker “De Berk” at 52.36, 4.8852 to /trips/7/stays/3");
  // Nor one made while the picker was open.
  click("Change home");
  rerender(page(2));
  click("Cancel");
  expect(markers()[1]).toBe("camping marker “De Berk” at 52.36, 4.8852 to /trips/7/stays/3");
  // A new choice after that is shown.
  rerender(page(3));
  expect(markers()[1]).toBe("camping marker “De Berk” at 52.36, 4.8852 to /trips/7/stays/3 chosen 3");
});

test("a trip's crossings are on its map: both harbours with their date and known time and the crossing's page, chosen together; not again after the picker is cancelled", () => {
  const harbour = (name: string, lat: number) => ({ name, lat, lon: 11, osm: null, address: null, mapsQuery: null });
  const boat: Crossing = { id: "3", from: harbour("Kiel", 54), to: harbour("Göteborg", 57), departureDate: "2026-07-04", arrivalDate: "2026-07-05", departureTime: "18:45", arrivalTime: null };
  // A stay with the same id is not chosen with it.
  const berk: Stay = withOption({ id: "3", type: "camping", place: harbour("De Berk", 58), arrivalDate: "2026-07-05", departureDate: "2026-07-08" });
  render(
    <Provider>
      <TripEditing>
        <TripHome trip={{ ...summer, home }} stays={[berk]} crossings={[boat]} pois={[]} tileUrl="http://tiles.test/{z}/{x}/{y}.png" messages={en} locale="en" selectedCrossing={{ id: "3", count: 1 }} />
        <EditMode />
      </TripEditing>
    </Provider>,
  );
  const shown = [
    "camping marker “De Berk” at 58, 11 to /trips/7/stays/3",
    'departure marker “Kiel” at 54, 11 to /trips/7/crossings/3 showing {"label":"Jul 4, 2026 18:45","notes":null,"url":null}',
    'arrival marker “Göteborg” at 57, 11 to /trips/7/crossings/3 showing {"label":"Jul 5, 2026","notes":null,"url":null}',
  ];
  expect(markers().slice(1)).toEqual([shown[0], `${shown[1]} chosen 1`, `${shown[2]} chosen 1`]);
  click("edit mode");
  click("Change home");
  click("Cancel");
  expect(markers().slice(1)).toEqual(shown);
});
