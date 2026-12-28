import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { Crossing, ListedStay, Trip, TripLegs as Legs } from "@holiday-planner/shared";
import { afterEach, expect, test, vi } from "vitest";
import en from "../../../locales/en.json";
import nl from "../../../locales/nl.json";
import type { PlaceMap } from "./place-map.tsx";
import { Provider } from "../test/poi-categories.tsx";
import { withOption } from "../test/with-option.ts";
import { TripLegs } from "./trip-legs.tsx";

vi.mock("../navigate.ts", () => ({ loadPage: vi.fn() }));
// The legs list and the route tool are on the Route tab: these tests open it (FR-80: the Timeline is the first tab).
vi.mock("next/navigation", async (original) => ({
  ...(await original<typeof import("next/navigation")>()),
  useRouter: () => ({ refresh: vi.fn() }),
  useSearchParams: () => new URLSearchParams("tab=route"),
}));
// The real map needs a browser that draws. This one shows its markers as text and its lines as buttons that select them.
vi.mock("./place-map.tsx", () => ({
  PlaceMap: ({ markers, lines = [], route }: Parameters<typeof PlaceMap>[0]) => (
    <div aria-label="map" role="group">
      <p>{markers.map(({ place }) => place.name).join(", ")}</p>
      {route && <p>{`route ${route.map(({ lat, lon }) => `${lat},${lon}`).join(" > ")}`}</p>}
      {lines.map(({ points, selected, onSelect }, index) => (
        <button key={index} type="button" onClick={onSelect}>
          {`${selected ? "selected" : "plain"} line ${points.map(({ lat, lon }) => `${lat},${lon}`).join(" > ")}`}
        </button>
      ))}
    </div>
  ),
}));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

const home = { name: "Thuis", lat: 52.08, lon: 4.3 };
const berk = { name: "De Berk", lat: 52.36, lon: 4.8852 };
const maas = { name: "Hotel Maas", lat: 50.8514, lon: 5.691 };
const summer: Trip = { id: "7", name: "Zomer", startDate: "2026-07-04", endDate: "2026-07-18", travelMode: "car", home };
const stays: ListedStay[] = [
  withOption({ id: "3", type: "camping", place: { ...berk, osm: null, address: null, mapsQuery: null }, arrivalDate: "2026-07-05", departureDate: "2026-07-08", picture: null }),
  withOption({ id: "4", type: "hotel", place: { ...maas, osm: null, address: null, mapsQuery: null }, arrivalDate: "2026-07-10", departureDate: "2026-07-14", picture: null }),
];
const point = ({ lat, lon }: typeof home) => ({ lat, lon });
const three: Legs = {
  legs: [
    { from: home, to: berk, distanceMeters: 64874, durationSeconds: 2595, geometry: [point(home), { lat: 52.22, lon: 4.5926 }, point(berk)] },
    { from: berk, to: maas, distanceMeters: 171032, durationSeconds: 6841, geometry: [point(berk), point(maas)] },
    { from: maas, to: home, distanceMeters: 185589, durationSeconds: 7424, geometry: [point(maas), point(home)] },
  ],
  totalDistanceMeters: 421495,
  totalIncomplete: false,
};
const none: Legs = { legs: [], totalDistanceMeters: 0, totalIncomplete: false };
// The first leg has its route, the second is unavailable and the third has none.
const partly: Legs = {
  legs: [three.legs[0]!, { from: berk, to: maas, status: "unavailable" }, { from: maas, to: home, status: "no_route" }],
  totalDistanceMeters: 64874,
  totalIncomplete: true,
};

function show(answer: () => Promise<Response>, messages = en, locale: "en" | "nl" = "en", trip = summer, tripStays = stays) {
  const fetchMock = vi.fn<typeof fetch>(answer);
  vi.stubGlobal("fetch", fetchMock);
  const page = (shown: Trip) => (
    <Provider>
      <TripLegs trip={shown} stays={tripStays} crossings={[]} pois={[]} tileUrl="http://tiles.test/{z}/{x}/{y}.png" messages={messages} locale={locale} />
    </Provider>
  );
  const { rerender } = render(page(trip));
  return { fetchMock, show: (next: Trip) => rerender(page(next)) };
}
const listed = (title = "Legs") => within(screen.getByRole("list", { name: title })).getAllByRole("listitem").map((item) => item.textContent);
const legButton = (name: RegExp) => within(screen.getByRole("list", { name: "Legs" })).getByRole("button", { name });
const lines = () => within(screen.getByRole("group", { name: "map" })).queryAllByRole("button").map((button) => button.textContent);

test("the legs are fetched after the page is there, then listed in order with distance and travel time, and the total distance", async () => {
  const { fetchMock } = show(async () => Response.json(three));
  // The map with its markers does not wait for the routes.
  expect(screen.getByText("Thuis, De Berk, Hotel Maas")).toBeTruthy();
  expect(screen.getByRole("status").textContent).toBe("Calculating the routes…");
  // The legs are known from home and the stays: they take their place at once, and cannot be selected yet.
  expect(listed()).toEqual(["Thuis → De Berk……", "De Berk → Hotel Maas……", "Hotel Maas → Thuis……"]);
  expect(within(screen.getByRole("list", { name: "Legs" })).getAllByRole("button").every((button) => (button as HTMLButtonElement).disabled)).toBe(true);
  expect(lines()).toEqual([]);
  await waitFor(() => expect(listed()).toEqual(["Thuis → De Berk64.9 km43 min", "De Berk → Hotel Maas171.0 km1 hr 54 min", "Hotel Maas → Thuis185.6 km2 hr 4 min"]));
  expect(screen.getByText("Total distance: 421.5 km")).toBeTruthy();
  expect(screen.queryByRole("status")).toBeNull();
  expect(fetchMock.mock.calls.map(([url]) => url)).toEqual(["/api/trips/7/legs"]);
  // Each leg is a line on the map, along the route's own points.
  expect(lines()).toEqual(["plain line 52.08,4.3 > 52.22,4.5926 > 52.36,4.8852", "plain line 52.36,4.8852 > 50.8514,5.691", "plain line 50.8514,5.691 > 52.08,4.3"]);
});

test("in Dutch the legs have Dutch texts, decimals and hours", async () => {
  show(async () => Response.json(three), nl, "nl");
  await waitFor(() => expect(listed("Trajecten")[1]).toBe("De Berk → Hotel Maas171,0 km1 uur 54 min"));
  expect(screen.getByText("Totale afstand: 421,5 km")).toBeTruthy();
});

test.each([
  ["en", en, "car", "Times by car: an estimate, without traffic."],
  ["en", en, "caravan", "Times with a caravan: an estimate, without traffic."],
  ["en", en, "camper", "Times with a camper: an estimate, without traffic."],
  ["nl", nl, "car", "Tijden met de auto: een schatting, zonder verkeer."],
  ["nl", nl, "caravan", "Tijden met de caravan: een schatting, zonder verkeer."],
  ["nl", nl, "camper", "Tijden met de camper: een schatting, zonder verkeer."],
] as const)("the legs say in words for which travel mode their times are (%s, %#)", async (locale, messages, travelMode, text) => {
  show(async () => Response.json(three), messages, locale, { ...summer, travelMode });
  const card = screen.getByRole("region", { name: messages.legs.title });
  // There before the times are, so nothing moves when they come.
  expect(within(card).getByText(text)).toBeTruthy();
  await waitFor(() => expect(listed(messages.legs.title)[0]).toContain("43 min"));
  expect(within(card).getByText(text)).toBeTruthy();
});

test("a trip with fewer than two points to connect says there are no legs yet, with a total of 0", async () => {
  show(async () => Response.json(none));
  expect(await screen.findByText("No legs yet.")).toBeTruthy();
  expect(screen.getByText("Total distance: 0.0 km")).toBeTruthy();
  expect(within(screen.getByRole("region", { name: "Legs" })).queryByText(/estimate/)).toBeNull();
  expect(screen.queryByRole("list", { name: "Legs" })).toBeNull();
  expect(lines()).toEqual([]);
});

test("while the legs are being fetched, a trip with fewer than two points already says there are no legs yet", () => {
  show(() => new Promise(() => {}), en, "en", { ...summer, home: null }, stays.slice(0, 1));
  expect(screen.getByText("No legs yet.")).toBeTruthy();
  expect(screen.getByRole("status").textContent).toBe("Calculating the routes…");
  expect(screen.queryByRole("list", { name: "Legs" })).toBeNull();
});

test("a leg selected in the list is highlighted in the list and on the map; selecting it again takes the highlight away", async () => {
  show(async () => Response.json(three));
  const pressed = () => within(screen.getByRole("list", { name: "Legs" })).getAllByRole("button").map((button) => button.getAttribute("aria-pressed"));
  await waitFor(() => expect(pressed()).toEqual(["false", "false", "false"]));
  fireEvent.click(legButton(/^De Berk → Hotel Maas/));
  expect(pressed()).toEqual(["false", "true", "false"]);
  expect(lines().map((line) => line?.split(" ")[0])).toEqual(["plain", "selected", "plain"]);
  // Filled with the selected fill (bg.selected: the default theme's gray.300 in light mode); the others are not.
  const fills = () => within(screen.getByRole("list", { name: "Legs" })).getAllByRole("button").map((button) => getComputedStyle(button).backgroundColor);
  expect(fills()[1]).toBe("rgb(212, 212, 216)");
  expect(fills().filter((fill) => fill === "rgb(212, 212, 216)")).toHaveLength(1);
  // Another leg takes the highlight over.
  fireEvent.click(legButton(/^Thuis → De Berk/));
  expect(pressed()).toEqual(["true", "false", "false"]);
  fireEvent.click(legButton(/^Thuis → De Berk/));
  expect(pressed()).toEqual(["false", "false", "false"]);
  expect(fills()).not.toContain("rgb(212, 212, 216)");
  expect(lines().map((line) => line?.split(" ")[0])).toEqual(["plain", "plain", "plain"]);
});

test("a leg selected on the map is highlighted in the list too", async () => {
  show(async () => Response.json(three));
  await waitFor(() => expect(lines()).toHaveLength(3));
  fireEvent.click(screen.getByRole("button", { name: /^plain line 50.8514,5.691 > 52.08,4.3$/ }));
  expect(legButton(/^Hotel Maas → Thuis/).getAttribute("aria-pressed")).toBe("true");
  expect(lines()[2]).toMatch(/^selected/);
  fireEvent.click(screen.getByRole("button", { name: /^selected line/ }));
  expect(legButton(/^Hotel Maas → Thuis/).getAttribute("aria-pressed")).toBe("false");
});

test("a leg without a result says why in place of its numbers, one notice says some routes are unavailable, and the total is \"at least\"", async () => {
  show(async () => Response.json(partly));
  await waitFor(() => expect(listed()).toEqual(["Thuis → De Berk64.9 km43 min", "De Berk → Hotel MaasTemporarily unavailable", "Hotel Maas → ThuisNo route found"]));
  expect(screen.getAllByRole("alert").map((alert) => alert.textContent)).toEqual(["Some routes are temporarily unavailable. Try again later."]);
  expect(screen.getByText("Total distance: at least 64.9 km")).toBeTruthy();
  expect(screen.queryByText("Total distance: 64.9 km")).toBeNull();
  // Only the leg with a route has a line; it still selects that leg, the first.
  expect(lines()).toEqual(["plain line 52.08,4.3 > 52.22,4.5926 > 52.36,4.8852"]);
  const buttons = within(screen.getByRole("list", { name: "Legs" })).getAllByRole("button") as HTMLButtonElement[];
  // Not dimmed: the messages are as readable as the numbers.
  expect(buttons.map((button) => button.disabled)).toEqual([false, false, false]);
  fireEvent.click(screen.getByRole("button", { name: /^plain line/ }));
  expect(buttons.map((button) => button.getAttribute("aria-pressed"))).toEqual(["true", "false", "false"]);
  // A leg without a line can be highlighted in the list; the map has nothing to highlight for it.
  fireEvent.click(buttons[2]!);
  expect(buttons.map((button) => button.getAttribute("aria-pressed"))).toEqual(["false", "false", "true"]);
  expect(lines()).toEqual(["plain line 52.08,4.3 > 52.22,4.5926 > 52.36,4.8852"]);
});

test("in Dutch the messages for a leg without a result, the notice and the \"at least\" total are Dutch", async () => {
  show(async () => Response.json(partly), nl, "nl");
  await waitFor(() => expect(listed("Trajecten")).toEqual(["Thuis → De Berk64,9 km43 min", "De Berk → Hotel MaasTijdelijk niet beschikbaar", "Hotel Maas → ThuisGeen route gevonden"]));
  expect(screen.getByRole("alert").textContent).toBe("Sommige routes zijn tijdelijk niet beschikbaar. Probeer het later opnieuw.");
  expect(screen.getByText("Totale afstand: minstens 64,9 km")).toBeTruthy();
});

test("a leg without a route alone gives no notice that routes are unavailable: only the \"at least\" total", async () => {
  show(async () => Response.json({ legs: [three.legs[0], three.legs[1], partly.legs[2]], totalDistanceMeters: 235906, totalIncomplete: true }));
  await waitFor(() => expect(listed()[2]).toBe("Hotel Maas → ThuisNo route found"));
  expect(screen.queryByRole("alert")).toBeNull();
  expect(screen.getByText("Total distance: at least 235.9 km")).toBeTruthy();
});

test.each([
  // What Next answers when its rewrite to the API fails or times out (proxy-request.js).
  ["the web app cannot reach the API", async () => new Response("Internal Server Error", { status: 500 })],
  ["an error answer is JSON without the API's code", async () => Response.json({ message: "no" }, { status: 500 })],
  ["a gateway in between cannot reach the web app", async () => new Response("<html>", { status: 502 })],
  ["the web app gives up waiting for the API", async () => new Response("<html>", { status: 504 })],
  ["nothing answers", async () => Promise.reject(new TypeError("fetch failed"))],
])("when %s every leg is unavailable, with the notice, and the map stays", async (_what, answer) => {
  show(answer);
  expect((await screen.findByRole("alert")).textContent).toBe("Some routes are temporarily unavailable. Try again later.");
  expect(listed()).toEqual(["Thuis → De BerkTemporarily unavailable", "De Berk → Hotel MaasTemporarily unavailable", "Hotel Maas → ThuisTemporarily unavailable"]);
  expect(screen.getByText("Total distance: at least 0.0 km")).toBeTruthy();
  expect(screen.queryByRole("status")).toBeNull();
  expect(lines()).toEqual([]);
  expect(screen.getByText("Thuis, De Berk, Hotel Maas")).toBeTruthy();
  expect(within(screen.getByRole("region", { name: "Home" })).getByRole("link", { name: "Open in Google Maps: Thuis" })).toBeTruthy();
});

test.each([
  ["the session has ended", async () => Response.json({ code: "not_authenticated" }, { status: 401 }), "Your session has ended. Log in again."],
  ["the trip is gone", async () => Response.json({ code: "not_found" }, { status: 404 }), "This page does not exist."],
  ["the API fails", async () => Response.json({ code: "internal_error" }, { status: 500 }), "Something went wrong. Try again."],
  ["the API answers a code the app has no text for", async () => Response.json({ code: "brand_new" }, { status: 400 }), "Something went wrong. Try again."],
])("when %s the API's message takes the place of the total: no numbers, and nothing says routing is down", async (_what, answer, message) => {
  show(answer);
  expect((await screen.findAllByRole("alert")).map((alert) => alert.textContent)).toEqual([message]);
  // The legs keep their place and their names; they cannot be selected.
  expect(listed()).toEqual(["Thuis → De Berk–", "De Berk → Hotel Maas–", "Hotel Maas → Thuis–"]);
  expect(within(screen.getByRole("list", { name: "Legs" })).getAllByRole("button").every((button) => (button as HTMLButtonElement).disabled)).toBe(true);
  expect(screen.queryByText(/Total distance/)).toBeNull();
  expect(screen.queryByText(/[Tt]emporarily unavailable/)).toBeNull();
  expect(screen.queryByRole("status")).toBeNull();
  expect(lines()).toEqual([]);
  expect(screen.getByText("Thuis, De Berk, Hotel Maas")).toBeTruthy();
  expect(within(screen.getByRole("region", { name: "Home" })).getByRole("link", { name: "Open in Google Maps: Thuis" })).toBeTruthy();
});

test("when the trip changes (another travel mode, a moved home) the legs are fetched again, and the highlight is gone", async () => {
  const caravan: Legs = { ...three, legs: three.legs.map((leg) => ("status" in leg ? leg : { ...leg, durationSeconds: Math.round(leg.durationSeconds * 1.125) })) };
  let answer = three;
  const { fetchMock, show: showTrip } = show(async () => Response.json(answer));
  await waitFor(() => expect(listed()[1]).toBe("De Berk → Hotel Maas171.0 km1 hr 54 min"));
  fireEvent.click(legButton(/^De Berk → Hotel Maas/));
  answer = caravan;
  showTrip({ ...summer, travelMode: "caravan" });
  await waitFor(() => expect(listed()[1]).toBe("De Berk → Hotel Maas171.0 km2 hr 8 min"));
  expect(legButton(/^De Berk → Hotel Maas/).getAttribute("aria-pressed")).toBe("false");
  showTrip({ ...summer, travelMode: "caravan", home: { ...home, lat: 52.09 } });
  await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(3));
  // Shown again with nothing changed, nothing is fetched.
  showTrip({ ...summer, travelMode: "caravan", home: { ...home, lat: 52.09 } });
  await waitFor(() => expect(listed()).toHaveLength(3));
  expect(fetchMock).toHaveBeenCalledTimes(3);
});

test("a route calculated between two places of the trip is drawn on the map; a new one takes its place, and it is gone when a place is somewhere else", async () => {
  const walk = { distanceMeters: 440, durationSeconds: 352, geometry: [point(home), point(berk)] };
  const ride = { distanceMeters: 171032, durationSeconds: 6841, geometry: [point(home), { lat: 51, lon: 5 }, point(maas)] };
  const routes = [walk, ride];
  const { fetchMock, show: showTrip } = show(async () => Response.json(none));
  fetchMock.mockImplementation(async (url) => Response.json(url === "/api/routes/directions" ? routes.shift() : none));
  const drawn = () => within(screen.getByRole("group", { name: "map" })).queryByText(/^route /)?.textContent;
  // Home, the stays and the POIs can be chosen.
  expect([...(screen.getByLabelText("From") as HTMLSelectElement).options].map((option) => option.text)).toEqual(["Thuis", "De Berk", "Hotel Maas"]);
  expect(drawn()).toBeUndefined();
  fireEvent.click(screen.getByRole("button", { name: "Calculate route" }));
  await waitFor(() => expect(drawn()).toBe("route 52.08,4.3 > 52.36,4.8852"));
  fireEvent.change(screen.getByLabelText("To"), { target: { value: "2" } });
  expect(drawn()).toBeUndefined();
  fireEvent.click(screen.getByRole("button", { name: "Calculate route" }));
  await waitFor(() => expect(drawn()).toBe("route 52.08,4.3 > 51,5 > 50.8514,5.691"));
  // The legs were asked for once: a route on request is no reason to fetch them again.
  expect(fetchMock.mock.calls.map(([url]) => url)).toEqual(["/api/trips/7/legs", "/api/routes/directions", "/api/routes/directions"]);
  // Home is moved: the route was one from where it used to be.
  showTrip({ ...summer, home: { ...home, lat: 52.1 } });
  expect(drawn()).toBeUndefined();
  expect(screen.getByText("No route calculated yet.")).toBeTruthy();
});

test("the legs go over the trip's crossings, and are fetched again when one is added, changed or removed", async () => {
  const harbour = (name: string, lat: number) => ({ name, lat, lon: 10, osm: null, address: null, mapsQuery: null });
  const crossing = (to: string, lat: number): Crossing => ({
    id: "8", from: harbour("Kiel", 54), to: harbour(to, lat), departureDate: "2026-07-04", arrivalDate: "2026-07-05", departureTime: null, arrivalTime: null,
  });
  // Never answered: what is listed are the legs as the trip's steps tell them.
  const fetchMock = vi.fn<typeof fetch>(() => new Promise(() => {}));
  vi.stubGlobal("fetch", fetchMock);
  const page = (crossings: Crossing[]) => (
    <Provider>
      <TripLegs trip={summer} stays={stays} crossings={crossings} pois={[]} tileUrl="http://tiles.test/{z}/{x}/{y}.png" messages={en} locale="en" />
    </Provider>
  );
  const { rerender } = render(page([]));
  const first = "Thuis → De Berk……";
  const rest = ["De Berk → Hotel Maas……", "Hotel Maas → Thuis……"];
  expect(listed()).toEqual([first, ...rest]);
  for (const [crossings, legs] of [
    [[crossing("Göteborg", 57)], ["Thuis → Kiel……", "Göteborg → De Berk……"]],
    [[crossing("Oslo", 59)], ["Thuis → Kiel……", "Oslo → De Berk……"]],
    [[], [first]],
  ] as const) {
    fetchMock.mockClear();
    rerender(page([...crossings]));
    expect(listed()).toEqual([...legs, ...rest]);
    await waitFor(() => expect(fetchMock.mock.calls.map(([url]) => url)).toEqual(["/api/trips/7/legs"]));
  }
});

test("the route tool offers the harbours of a crossing at its place in the journey, and sends the location of the chosen one", async () => {
  const harbour = (name: string, lat: number) => ({ name, lat, lon: 10, osm: null, address: "Kai 1", mapsQuery: null });
  // Between the two stays.
  const boat: Crossing = { id: "8", from: harbour("Kiel", 54), to: harbour("Göteborg", 57), departureDate: "2026-07-08", arrivalDate: "2026-07-09", departureTime: null, arrivalTime: null };
  const fetchMock = vi.fn<typeof fetch>(async () => Response.json(none));
  vi.stubGlobal("fetch", fetchMock);
  render(
    <Provider>
      <TripLegs trip={summer} stays={stays} crossings={[boat]} pois={[]} tileUrl="http://tiles.test/{z}/{x}/{y}.png" messages={en} locale="en" />
    </Provider>,
  );
  for (const label of ["From", "To"])
    expect([...(screen.getByLabelText(label) as HTMLSelectElement).options].map((option) => option.text)).toEqual(["Thuis", "De Berk", "Kiel", "Göteborg", "Hotel Maas"]);
  fireEvent.change(screen.getByLabelText("From"), { target: { value: "1" } });
  fireEvent.change(screen.getByLabelText("To"), { target: { value: "2" } });
  fireEvent.click(screen.getByRole("button", { name: "Calculate route" }));
  await waitFor(() => expect(fetchMock).toHaveBeenCalledWith("/api/routes/directions", expect.anything()));
  expect(JSON.parse(String(fetchMock.mock.calls.at(-1)![1]?.body))).toEqual({ from: point(berk), to: { lat: 54, lon: 10 }, profile: "driving-car" });
});

/** The shared block an element is part of (layout.tsx). */
const block = (element: Element) => element.closest("[data-block]")?.getAttribute("data-block");

test("the legs are a section card named Legs; each leg the shared row with its icon, its numbers chips, its total the summary line", async () => {
  show(async () => Response.json(partly));
  const card = screen.getByRole("region", { name: "Legs" });
  expect(block(card)).toBe("section-card");
  // While the routes are on their way, their places are chips already, and the line under the list is the summary line.
  expect(within(card).getAllByText("…").map(block)).toEqual(Array(6).fill("chip"));
  expect(block(screen.getByRole("status"))).toBe("summary");
  await waitFor(() => expect(listed()[0]).toBe("Thuis → De Berk64.9 km43 min"));
  for (const leg of within(card).getAllByRole("button")) {
    expect(leg.dataset.block).toBe("row");
    expect(leg.firstElementChild!.querySelector("svg")).toBeTruthy();
  }
  for (const fact of ["64.9 km", "43 min", "Temporarily unavailable", "No route found"]) expect(block(within(card).getByText(fact))).toBe("chip");
  expect(block(screen.getByText("Total distance: at least 64.9 km"))).toBe("summary");
});

test("no legs is the shared empty state; the route tool is a section card without a title, the tab names it", async () => {
  show(async () => Response.json(none));
  expect(block(await screen.findByText("No legs yet."))).toBe("empty");
  const tool = screen.getByRole("button", { name: "Calculate route" }).closest("section")!;
  expect(block(tool)).toBe("section-card");
  expect(within(tool).queryByRole("heading")).toBeNull();
});

test("a stay without dates is on the map, not in the legs or in the places of the route tool, and nothing is fetched again when it is added", async () => {
  const loose: ListedStay = { ...stays[0]!, id: "9", place: { ...stays[0]!.place, name: "Los" }, arrivalDate: null, departureDate: null };
  const fetchMock = vi.fn<typeof fetch>(async () => Response.json(three));
  vi.stubGlobal("fetch", fetchMock);
  const page = (tripStays: ListedStay[]) => (
    <Provider>
      <TripLegs trip={summer} stays={tripStays} crossings={[]} pois={[]} tileUrl="http://tiles.test/{z}/{x}/{y}.png" messages={en} locale="en" />
    </Provider>
  );
  const { rerender } = render(page(stays));
  await waitFor(() => expect(screen.getByText("Total distance: 421.5 km")).toBeTruthy());
  const before = listed();
  rerender(page([...stays, loose]));
  expect(screen.getByText("Thuis, Los, De Berk, Hotel Maas")).toBeTruthy();
  expect(lines()).toHaveLength(3);
  expect(listed()).toEqual(before);
  expect([...screen.getByLabelText<HTMLSelectElement>(en.route.from).options].map(({ text }) => text)).toEqual(["Thuis", "De Berk", "Hotel Maas"]);
  expect(fetchMock).toHaveBeenCalledTimes(1);
});
