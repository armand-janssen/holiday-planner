import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { Poi, PoiTravelTimes, Stay, TravelTime } from "@holiday-planner/shared";
import { afterEach, expect, test, vi } from "vitest";
import en from "../../../locales/en.json";
import nl from "../../../locales/nl.json";
import { Provider } from "../test/poi-categories.tsx";
import { withOption } from "../test/with-option.ts";
import { StayPois, StayTravelTimes } from "./stay-travel-times.tsx";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const berk: Stay = withOption({ id: "3", type: "camping", place: { name: "De Berk", lat: 52.36, lon: 4.8852, osm: null, address: null, mapsQuery: null }, arrivalDate: "2026-07-05", departureDate: "2026-07-08" });
const poi = (id: string, name: string, lat: number): Poi => ({ id, place: { name, lat, lon: 4.9, osm: null, address: null, mapsQuery: null }, category: "museum", url: null, notes: null, source: "search", stayId: "3", day: null, dayOrder: null });
// In the order they were added, which is not that of their names.
const pois = [poi("11", "Museum", 52.37), poi("12", "Strand", 52.46), poi("13", "Bakker", 52.35)];
const travel = (distanceMeters: number, durationSeconds: number): TravelTime => ({ distanceMeters, durationSeconds });
const times = (poiId: string, car: TravelTime, bike: TravelTime, foot: TravelTime): PoiTravelTimes => ({ poiId, times: { "driving-car": car, "cycling-regular": bike, "foot-walking": foot } });
// By car the baker is the nearest and the museum the quickest; by bike the beach is the nearest.
const all = [
  times("11", travel(2000, 120), travel(2500, 600), travel(1500, 1200)),
  times("12", travel(10000, 900), travel(1200, 300), travel(9000, 6840)),
  times("13", travel(1500, 300), travel(1600, 480), travel(1400, 1000)),
];

function show(answer: () => Promise<Response>, messages = en, locale: "en" | "nl" = "en", shown = pois, stay = berk) {
  const fetchMock = vi.fn<typeof fetch>(answer);
  vi.stubGlobal("fetch", fetchMock);
  const page = (list: Poi[], at: Stay) => (
    <Provider locale={locale}>
      <StayTravelTimes tripId="7" stay={at} pois={list} messages={messages} locale={locale} />
    </Provider>
  );
  const { rerender } = render(page(shown, stay));
  return { fetchMock, show: (list: Poi[], at = stay) => rerender(page(list, at)) };
}
const items = (label = "POIs") => screen.getAllByRole("listitem").filter((item) => item.parentElement?.getAttribute("aria-label") === label);
const names = (label?: string) => items(label).map((item) => within(item).getAllByRole("link")[0]!.textContent);
/** The three lines of travel times of the POI with this name. */
const lines = (name: string, label?: string) => {
  const item = items(label).find((each) => within(each).queryByRole("link", { name }))!;
  return within(item).getAllByRole("listitem").map((line) => line.textContent);
};
const choose = (label: string, option: string) => {
  const select = screen.getByLabelText(label) as HTMLSelectElement;
  fireEvent.change(select, { target: { value: [...select.options].find((each) => each.textContent === option)!.value } });
};

test("the POIs are listed by name at once, each with a place for its three travel times, and the travel times are fetched after that", async () => {
  const { fetchMock } = show(async () => Response.json(all));
  expect(names()).toEqual(["Bakker", "Museum", "Strand"]);
  expect(lines("Museum")).toEqual(["By car……", "By bike……", "On foot……"]);
  expect(screen.getByRole("list", { name: "POIs" }).getAttribute("aria-busy")).toBe("true");
  // Each POI is what it is in any list: a link to its page, its category, the link to Google Maps.
  expect(screen.getByRole("link", { name: "Museum" }).getAttribute("href")).toBe("/trips/7/pois/11");
  expect(screen.getByRole("link", { name: "Open in Google Maps: Museum" })).toBeTruthy();
  await waitFor(() => expect(lines("Museum")).toEqual(["By car2.0 km2 min", "By bike2.5 km10 min", "On foot1.5 km20 min"]));
  expect(lines("Strand")).toEqual(["By car10.0 km15 min", "By bike1.2 km5 min", "On foot9.0 km1 hr 54 min"]);
  expect(screen.getByRole("list", { name: "POIs" }).getAttribute("aria-busy")).toBe("false");
  expect(fetchMock.mock.calls.map(([url]) => url)).toEqual(["/api/trips/7/stays/3/travel-times"]);
  expect(screen.queryByRole("alert")).toBeNull();
});

test("the list is sorted by distance by car at first, and by distance or travel time for the mode chosen", async () => {
  show(async () => Response.json(all));
  await waitFor(() => expect(names()).toEqual(["Bakker", "Museum", "Strand"]));
  await waitFor(() => expect(lines("Bakker")[0]).toBe("By car1.5 km5 min"));
  expect((screen.getByLabelText("Travel mode") as HTMLSelectElement).selectedOptions[0]!.textContent).toBe("By car");
  expect((screen.getByLabelText("Sort by") as HTMLSelectElement).selectedOptions[0]!.textContent).toBe("Distance");
  choose("Sort by", "Travel time");
  expect(names()).toEqual(["Museum", "Bakker", "Strand"]);
  choose("Travel mode", "By bike");
  expect(names()).toEqual(["Strand", "Bakker", "Museum"]);
  choose("Sort by", "Distance");
  expect(names()).toEqual(["Strand", "Bakker", "Museum"]);
  choose("Travel mode", "On foot");
  expect(names()).toEqual(["Bakker", "Museum", "Strand"]);
  // Every POI keeps its three lines, whatever the order.
  expect(items().map((item) => within(item).getAllByRole("listitem").length)).toEqual([3, 3, 3]);
});

test("the mode chosen is told apart in every POI by more than its place: it is the current one of the three", async () => {
  show(async () => Response.json(all));
  const current = () => within(items()[0]!).getAllByRole("listitem").map((line) => line.getAttribute("aria-current"));
  expect(current()).toEqual(["true", null, null]);
  choose("Travel mode", "On foot");
  expect(current()).toEqual([null, null, "true"]);
});

test("in Dutch the list has Dutch texts, decimals and hours", async () => {
  show(async () => Response.json(all), nl, "nl");
  await waitFor(() => expect(lines("Strand", "POI's")).toEqual(["Met de auto10,0 km15 min", "Met de fiets1,2 km5 min", "Te voet9,0 km1 uur 54 min"]));
  choose("Vervoermiddel", "Met de fiets");
  choose("Sorteren op", "Reistijd");
  expect(names("POI's")).toEqual(["Strand", "Bakker", "Museum"]);
});

// The museum is unavailable by car and has no route by bike; the baker has every result.
const partly = [
  times("11", { status: "unavailable" }, { status: "no_route" }, travel(1500, 1200)),
  times("12", travel(10000, 900), travel(1200, 300), { status: "unavailable" }),
  times("13", travel(1500, 300), travel(1600, 480), travel(1400, 1000)),
];

test("a travel time without a result says why in its place, such a POI comes last, and one notice says some are unavailable", async () => {
  show(async () => Response.json(partly));
  await waitFor(() => expect(lines("Museum")).toEqual(["By carTemporarily unavailable", "By bikeNo route found", "On foot1.5 km20 min"]));
  // In the list the reason is a chip, as the numbers in its place are.
  const museum = items().find((each) => within(each).queryByRole("link", { name: "Museum" }))!;
  expect([block(within(museum).getByText(en.travelTimes.unavailable)), block(within(museum).getByText(en.travelTimes.noRoute))]).toEqual(["chip", "chip"]);
  expect(names()).toEqual(["Bakker", "Strand", "Museum"]);
  expect(screen.getAllByRole("alert").map((alert) => alert.textContent)).toEqual(["Some travel times are temporarily unavailable. Try again later."]);
  // By bike it is the museum without a route that comes last; on foot the beach.
  choose("Travel mode", "By bike");
  expect(names()).toEqual(["Strand", "Bakker", "Museum"]);
  choose("Travel mode", "On foot");
  choose("Sort by", "Travel time");
  expect(names()).toEqual(["Bakker", "Museum", "Strand"]);
});

test("in Dutch the messages for a travel time without a result and the notice are Dutch", async () => {
  show(async () => Response.json(partly), nl, "nl");
  await waitFor(() => expect(lines("Museum", "POI's")).toEqual(["Met de autoTijdelijk niet beschikbaar", "Met de fietsGeen route gevonden", "Te voet1,5 km20 min"]));
  expect(screen.getByRole("alert").textContent).toBe("Sommige reistijden zijn tijdelijk niet beschikbaar. Probeer het later opnieuw.");
});

test("a POI without a route alone gives no notice that travel times are unavailable", async () => {
  const noRoute = { status: "no_route" } as const;
  show(async () => Response.json([all[0], all[1], times("13", noRoute, noRoute, noRoute)]));
  await waitFor(() => expect(lines("Bakker")).toEqual(["By carNo route found", "By bikeNo route found", "On footNo route found"]));
  expect(names()).toEqual(["Museum", "Strand", "Bakker"]);
  expect(screen.queryByRole("alert")).toBeNull();
});

test("a POI too far to walk or to cycle says so in its place, comes last for that mode, and gives no notice", async () => {
  const tooFar = { status: "too_far" } as const;
  // The beach is too far to walk; the baker too far to walk and to cycle.
  show(async () => Response.json([all[0], times("12", travel(25000, 900), travel(25000, 3000), tooFar), times("13", travel(41000, 1800), tooFar, tooFar)]));
  await waitFor(() => expect(lines("Bakker")).toEqual(["By car41.0 km30 min", "By bikeToo far to cycle", "On footToo far to walk"]));
  expect(lines("Strand")).toEqual(["By car25.0 km15 min", "By bike25.0 km50 min", "On footToo far to walk"]);
  const baker = items().find((each) => within(each).queryByRole("link", { name: "Bakker" }))!;
  expect([block(within(baker).getByText(en.travelTimes.tooFarToCycle)), block(within(baker).getByText(en.travelTimes.tooFarToWalk))]).toEqual(["chip", "chip"]);
  expect(screen.queryByRole("alert")).toBeNull();
  choose("Travel mode", "By bike");
  expect(names()).toEqual(["Museum", "Strand", "Bakker"]);
  choose("Travel mode", "On foot");
  choose("Sort by", "Travel time");
  expect(names()).toEqual(["Museum", "Bakker", "Strand"]);
  cleanup();
  show(async () => Response.json([times("13", travel(41000, 1800), tooFar, tooFar)]), nl, "nl", [pois[2]!]);
  await waitFor(() => expect(lines("Bakker", "POI's")).toEqual(["Met de auto41,0 km30 min", "Met de fietsTe ver om te fietsen", "Te voetTe ver om te lopen"]));
});

test.each([
  ["the web app cannot reach the API", async () => new Response("Internal Server Error", { status: 500 })],
  ["an error answer is JSON without the API's code", async () => Response.json({ message: "no" }, { status: 500 })],
  ["nothing answers", async () => Promise.reject(new TypeError("fetch failed"))],
])("when %s every travel time is unavailable, with the notice, and the POIs stay listed by name", async (_what, answer) => {
  show(answer);
  expect((await screen.findByRole("alert")).textContent).toBe("Some travel times are temporarily unavailable. Try again later.");
  expect(names()).toEqual(["Bakker", "Museum", "Strand"]);
  expect(lines("Strand")).toEqual(["By carTemporarily unavailable", "By bikeTemporarily unavailable", "On footTemporarily unavailable"]);
});

test.each([
  ["the session has ended", async () => Response.json({ code: "not_authenticated" }, { status: 401 }), "Your session has ended. Log in again."],
  ["the stay is gone", async () => Response.json({ code: "not_found" }, { status: 404 }), "This page does not exist."],
  ["the API fails", async () => Response.json({ code: "internal_error" }, { status: 500 }), "Something went wrong. Try again."],
])("when %s the API's message is shown: no numbers, and nothing says routing is down", async (_what, answer, message) => {
  show(answer);
  expect((await screen.findAllByRole("alert")).map((alert) => alert.textContent)).toEqual([message]);
  expect(names()).toEqual(["Bakker", "Museum", "Strand"]);
  expect(lines("Strand")).toEqual(["By car–", "By bike–", "On foot–"]);
  expect(screen.queryByText(/[Tt]emporarily unavailable/)).toBeNull();
  expect(screen.getByRole("list", { name: "POIs" }).getAttribute("aria-busy")).toBe("false");
});

test("when a POI or the stay is moved, or a POI is added, the travel times are fetched again; a new name or category alone fetches nothing", async () => {
  let answer = all;
  const { fetchMock, show: showAgain } = show(async () => Response.json(answer));
  await waitFor(() => expect(lines("Museum")[0]).toBe("By car2.0 km2 min"));
  answer = [times("11", travel(7000, 420), travel(7000, 420), travel(7000, 420)), all[1]!, all[2]!];
  const moved = [{ ...pois[0]!, place: { ...pois[0]!.place, lat: 52.4 } }, pois[1]!, pois[2]!];
  showAgain(moved);
  // The numbers of before are not shown for the POIs of now.
  expect(lines("Museum")[0]).toBe("By car……");
  await waitFor(() => expect(lines("Museum")[0]).toBe("By car7.0 km7 min"));
  expect(names()).toEqual(["Bakker", "Museum", "Strand"]);
  showAgain(moved, { ...berk, place: { ...berk.place, lon: 4.9 } });
  await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(3));
  showAgain([...moved, poi("14", "Abdij", 52.3)], { ...berk, place: { ...berk.place, lon: 4.9 } });
  await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(4));
  // A POI the answer does not have (added since) has no numbers.
  await waitFor(() => expect(lines("Abdij")).toEqual(["By car–", "By bike–", "On foot–"]));
  showAgain([...moved, { ...poi("14", "Abdij van Egmond", 52.3), category: "other" }], { ...berk, place: { ...berk.place, name: "Camping De Berk", lon: 4.9 } });
  expect(screen.getByRole("link", { name: "Abdij van Egmond" })).toBeTruthy();
  expect(fetchMock).toHaveBeenCalledTimes(4);
});

/** The shared block an element is part of (layout.tsx). */
const block = (element: Element) => element.closest("[data-block]")?.getAttribute("data-block");
function showSection(shown: Poi[], readOnly = false, answer: () => Promise<Response> = async () => Response.json(all)) {
  const fetchMock = vi.fn<typeof fetch>(answer);
  vi.stubGlobal("fetch", fetchMock);
  render(
    <Provider>
      <StayPois tripId="7" stay={berk} pois={shown} readOnly={readOnly} messages={en} locale="en" />
    </Provider>,
  );
  return fetchMock;
}

test("the stay's POIs are a section card named by its title, each the shared row with its category's icon first, its distances and times chips once they are there", async () => {
  showSection(pois);
  const card = screen.getByRole("region", { name: en.pois.title });
  expect(card.dataset.block).toBe("section-card");
  expect(card.querySelector("h2 svg")).toBeTruthy();
  for (const item of items()) {
    expect(item.dataset.block).toBe("row");
    expect(item.firstElementChild!.querySelector("svg")).toBeTruthy();
  }
  await waitFor(() => expect(lines("Museum")[0]).toBe("By car2.0 km2 min"));
  const museum = items().find((each) => within(each).queryByRole("link", { name: "Museum" }))!;
  expect([block(within(museum).getByText("2.0 km")), block(within(museum).getByText("2 min")), block(within(museum).getAllByText("By car")[0]!)]).toEqual(["chip", "chip", "row"]);
  expect(within(card).getByRole("link", { name: en.pois.add }).getAttribute("href")).toBe("/trips/7/pois/new?stay=3");
});

test("a stay without POIs is the shared empty state with the first POI to add, and asks for no travel times; a reader is offered nothing to add", () => {
  const fetchMock = showSection([]);
  expect(block(screen.getByText(en.pois.emptyAtStay))).toBe("empty");
  expect(screen.getByRole("link", { name: en.pois.addFirst }).getAttribute("href")).toBe("/trips/7/pois/new?stay=3");
  expect(fetchMock).not.toHaveBeenCalled();
  cleanup();
  showSection(pois, true);
  expect(screen.queryByRole("link", { name: en.pois.add })).toBeNull();
});

test.each([
  ["en", en, false],
  ["nl", nl, true],
] as const)("the POIs of a stay without dates are a plain list by name: no travel times, no choice of mode or order, nothing asked for (%s)", (locale, messages, readOnly) => {
  const loose: Stay = { ...berk, arrivalDate: null, departureDate: null };
  const fetchMock = vi.fn<typeof fetch>();
  vi.stubGlobal("fetch", fetchMock);
  const section = (shown: Poi[]) =>
    render(
      <Provider locale={locale}>
        <StayPois tripId="7" stay={loose} pois={shown} readOnly={readOnly} messages={messages} locale={locale} />
      </Provider>,
    );
  section(pois);
  expect(names(messages.pois.title)).toEqual(["Bakker", "Museum", "Strand"]);
  // Only the POIs themselves: no lines of travel times in them.
  expect(screen.getAllByRole("listitem")).toHaveLength(3);
  expect(screen.queryAllByRole("combobox")).toEqual([]);
  expect(screen.queryByRole("link", { name: messages.pois.add })?.getAttribute("href")).toBe(readOnly ? undefined : "/trips/7/pois/new?stay=3");
  cleanup();
  section([]);
  expect(block(screen.getByText(messages.pois.emptyAtStay))).toBe("empty");
  expect(fetchMock).not.toHaveBeenCalled();
});
