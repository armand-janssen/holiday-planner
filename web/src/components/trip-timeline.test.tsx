import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { AVAILABILITIES, type Crossing, type ListedStay, type Poi, type Trip, type TripLegs as Legs } from "@holiday-planner/shared";
import { afterEach, expect, test, vi } from "vitest";
import en from "../../../locales/en.json";
import nl from "../../../locales/nl.json";
import type { Locale } from "../messages.ts";
import { Provider } from "../test/poi-categories.tsx";
import { withOption } from "../test/with-option.ts";
import { TripTimeline } from "./trip-timeline.tsx";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const home = { name: "Thuis", lat: 52.08, lon: 4.3 };
const berk = { name: "De Berk", lat: 52.36, lon: 4.8852 };
const maas = { name: "Hotel Maas", lat: 50.8514, lon: 5.691 };
const summer: Trip = { id: "7", name: "Zomer", startDate: "2026-07-04", endDate: "2026-07-18", travelMode: "caravan", home };
// Listed as the API does: by arrival. A gap of two nights between them, one before and four after.
const stays: ListedStay[] = [
  withOption({ id: "3", type: "camping", place: { ...berk, osm: null, address: null, mapsQuery: null }, arrivalDate: "2026-07-05", departureDate: "2026-07-08", picture: "example" }),
  withOption({ id: "4", type: "hotel", place: { ...maas, osm: null, address: null, mapsQuery: null }, arrivalDate: "2026-07-10", departureDate: "2026-07-14", picture: null }),
];
const poi = (id: string, name: string, stayId: string | null, day: string | null, dayOrder: number | null): Poi => ({
  id,
  place: { name, lat: 52, lon: 5, osm: null, address: null, mapsQuery: null },
  category: "museum",
  url: null,
  notes: null,
  source: "coordinates",
  stayId,
  day,
  dayOrder,
});
const pois = [
  poi("11", "Strand", "3", "2026-07-06", 1),
  poi("12", "Rijksmuseum", "3", "2026-07-06", 0),
  poi("13", "Bakker", "3", null, null),
  poi("14", "Vrijthof", "4", "2026-07-11", 0),
  poi("15", "Nergens", null, null, null),
];
const point = ({ lat, lon }: typeof home) => ({ lat, lon });
const three: Legs = {
  legs: [
    { from: home, to: berk, distanceMeters: 64874, durationSeconds: 2595, geometry: [point(home), point(berk)] },
    { from: berk, to: maas, status: "no_route" },
    { from: maas, to: home, distanceMeters: 185589, durationSeconds: 7424, geometry: [point(maas), point(home)] },
  ],
  totalDistanceMeters: 250463,
  totalIncomplete: true,
};

function show({ trip = summer, tripStays = stays, legs = three as Legs | null, error = null as string | null, readOnly = false, onShowOnMap = vi.fn(), crossings = [] as Crossing[], locale = "en" as Locale } = {}) {
  render(
    <Provider locale={locale}>
      <TripTimeline trip={trip} stays={tripStays} crossings={crossings} pois={pois} legs={legs} error={error} readOnly={readOnly} locale={locale} messages={{ en, nl }[locale]} onShowOnMap={onShowOnMap} />
    </Provider>,
  );
  return onShowOnMap;
}
const timeline = () => screen.getByRole("list", { name: en.timeline.label });
const steps = () => within(timeline()).getAllByRole("listitem").filter((item) => item.parentElement === timeline());

test("the timeline runs from home through each stay in date order back home, with each leg's numbers and the gaps between them, and the total under home", () => {
  show();
  expect(steps().map((item) => [item.dataset.block, item.textContent])).toEqual([
    ["step", "Thuis"],
    ["step", "1 day not plannedJul 4, 2026 – Jul 5, 2026Add a stay hereAdd a crossing here"],
    ["connector", "Thuis → De Berk64.9 km43 min"],
    // "Show on map" is its icon alone in the default theme (FR-74).
    ["step", "De BerkCampingJul 5, 2026 – Jul 8, 20263 nightsJul 6, 2026RijksmuseumStrandNo dayBakker"],
    ["step", "2 days not plannedJul 8, 2026 – Jul 10, 2026Add a stay hereAdd a crossing here"],
    ["connector", "De Berk → Hotel MaasNo route found"],
    ["step", "Hotel MaasHotelJul 10, 2026 – Jul 14, 20264 nightsJul 11, 2026Vrijthof"],
    ["step", "4 days not plannedJul 14, 2026 – Jul 18, 2026Add a stay hereAdd a crossing here"],
    ["connector", "Hotel Maas → Thuis185.6 km2 hr 4 min"],
    ["step", "ThuisThe whole journey: at least 250.5 km"],
  ]);
  // The total is the shared summary line.
  expect(steps().at(-1)!.querySelector("[data-block=summary]")).toBeTruthy();
});

test("above the journey, in words, for which travel mode the times are and that they are estimates; not when it has no legs", () => {
  show();
  const words = screen.getByText(en.legs.times.caravan);
  expect(words.compareDocumentPosition(timeline()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  cleanup();
  show({ trip: { ...summer, travelMode: "camper" }, locale: "nl" });
  expect(screen.getByText(nl.legs.times.camper)).toBeTruthy();
  cleanup();
  show({ trip: { ...summer, home: null }, tripStays: [stays[0]!], legs: { legs: [], totalDistanceMeters: 0, totalIncomplete: false } });
  expect(screen.queryByText(en.legs.times.caravan)).toBeNull();
});

test("a stay shows its name as the link to its page, its type, dates and nights as chips, its stored picture, and its POIs per day in their order, then those without a day", () => {
  show();
  const card = steps()[3]!;
  expect(within(card).getByRole("heading", { level: 2, name: "De Berk" })).toBeTruthy();
  expect(within(card).getByRole("link", { name: "De Berk" }).getAttribute("href")).toBe("/trips/7/stays/3");
  expect([...card.querySelectorAll("[data-block=chip]")].map((chip) => chip.textContent)).toEqual(["Camping", "Jul 5, 2026 – Jul 8, 2026", "3 nights"]);
  expect(card.querySelector("img")!.getAttribute("src")).toBe("/api/trips/7/stays/3/example-photo/file");
  expect(within(card).getAllByRole("heading", { level: 3 }).map((heading) => heading.textContent)).toEqual(["Jul 6, 2026", en.days.noDay]);
  expect(within(card).getByRole("list", { name: "Jul 6, 2026" }).textContent).toBe("RijksmuseumStrand");
  expect(within(card).getByRole("link", { name: "Strand" }).getAttribute("href")).toBe("/trips/7/pois/11");
  expect(within(card).getByRole("list", { name: en.days.noDay }).textContent).toBe("Bakker");
  // A POI without a stay is not on the timeline; a stay without a picture shows none.
  expect(timeline().textContent).not.toContain("Nergens");
  expect(steps()[6]!.querySelector("img")).toBeNull();
});

test("a place's own picture is shown from its picture address", () => {
  show({ tripStays: [{ ...stays[0]!, picture: "place" }] });
  expect(timeline().querySelector("img")!.getAttribute("src")).toBe("/api/trips/7/stays/3/picture");
});

test("a stay's picture that already failed before the page was ready leaves its card without a picture", () => {
  // jsdom gives every picture a naturalWidth of 0: complete then means it failed.
  vi.spyOn(HTMLImageElement.prototype, "complete", "get").mockReturnValue(true);
  show();
  const card = steps()[3]!;
  expect(within(card).getByRole("heading", { level: 2, name: "De Berk" })).toBeTruthy();
  expect(card.querySelector("img")).toBeNull();
});

test("a gap's \"add a stay here\" and \"add a crossing here\" open the new stay and the new crossing with the gap's dates; \"show on map\" chooses the stay", () => {
  const onShowOnMap = show();
  expect(within(steps()[4]!).getByRole("link", { name: en.timeline.addHere }).getAttribute("href")).toBe("/trips/7/stays/new?arrival=2026-07-08&departure=2026-07-10");
  expect(within(steps()[4]!).getByRole("link", { name: en.timeline.addCrossingHere }).getAttribute("href")).toBe("/trips/7/crossings/new?arrival=2026-07-08&departure=2026-07-10");
  fireEvent.click(within(steps()[6]!).getByRole("button", { name: `${en.timeline.showOnMap}: Hotel Maas` }));
  expect(onShowOnMap).toHaveBeenCalledWith("4", "stay");
});

test("a reader sees the whole timeline without anything to add", () => {
  show({ readOnly: true });
  for (const name of [en.timeline.addHere, en.timeline.addCrossingHere]) expect(within(timeline()).queryAllByRole("link", { name })).toEqual([]);
  expect(steps()[1]!.textContent).toBe("1 day not plannedJul 4, 2026 – Jul 5, 2026");
  // Showing a stay on the map changes nothing: a reader has it too.
  expect(within(timeline()).getAllByRole("button", { name: new RegExp(`^${en.timeline.showOnMap}: `) })).toHaveLength(2);
});

test("until the legs are there the connectors keep their place with placeholders; refused legs leave them without numbers and say why once", () => {
  show({ legs: null });
  expect(steps()[2]!.textContent).toBe("Thuis → De Berk……");
  expect(screen.getByRole("status").textContent).toBe(en.legs.loading);
  cleanup();
  show({ legs: null, error: en.errors.unknown });
  expect(steps()[2]!.textContent).toBe("Thuis → De Berk–");
  expect(screen.getAllByRole("alert").map((alert) => alert.textContent)).toEqual([en.errors.unknown]);
  // The stays are still there.
  expect(within(timeline()).getByRole("link", { name: "Hotel Maas" })).toBeTruthy();
});

test("without a home there are no home steps: only the leg between the stays", () => {
  show({ trip: { ...summer, home: null }, legs: { legs: [{ from: berk, to: maas, distanceMeters: 171032, durationSeconds: 6841, geometry: [] }], totalDistanceMeters: 171032, totalIncomplete: false } });
  expect(steps().map((item) => item.textContent!.split("Jul")[0])).toEqual(["1 day not planned", "De BerkCamping", "2 days not planned", "De Berk → Hotel Maas171.0 km1 hr 54 min", "Hotel MaasHotel", "4 days not planned"]);
  expect(screen.getByText("The whole journey: 171.0 km")).toBeTruthy();
});

test("a trip without stays shows the empty state, with \"add the first stay\" for someone who may edit", () => {
  show({ tripStays: [] });
  expect(screen.queryByRole("list")).toBeNull();
  expect(screen.getByText(en.timeline.empty).closest("[data-block=empty]")).toBeTruthy();
  expect(screen.getByRole("link", { name: en.stays.addFirst }).getAttribute("href")).toBe("/trips/7/stays/new");
  cleanup();
  show({ tripStays: [], readOnly: true });
  expect(screen.queryByRole("link")).toBeNull();
});

const harbour = (name: string, lat: number) => ({ name, lat, lon: 10, osm: null, address: null, mapsQuery: null });
const boat: Crossing = { id: "8", from: harbour("Kiel", 54), to: harbour("Göteborg", 57), departureDate: "2026-07-04", arrivalDate: "2026-07-05", departureTime: "18:45", arrivalTime: null };
const ferry: Crossing = { ...boat, id: "9", from: harbour("Puttgarden", 54.5), to: harbour("Rødby", 54.6), departureDate: "2026-07-09", arrivalDate: "2026-07-09", departureTime: null };

test("a crossing is a card between its drives: both harbours as the link to its page, dates, known times and nights on board; its night is no gap, and one within a day splits its gap", () => {
  // Until the legs are there, each drive by its ends.
  show({ crossings: [boat, ferry], legs: null });
  expect(steps().map((item) => [item.dataset.block, item.textContent])).toEqual([
    ["step", "Thuis"],
    ["connector", "Thuis → Kiel……"],
    ["step", "Kiel → GöteborgCrossingJul 4, 2026 18:45 – Jul 5, 20261 night on board"],
    ["connector", "Göteborg → De Berk……"],
    ["step", "De BerkCampingJul 5, 2026 – Jul 8, 20263 nightsJul 6, 2026RijksmuseumStrandNo dayBakker"],
    ["step", "1 day not plannedJul 8, 2026 – Jul 9, 2026Add a stay hereAdd a crossing here"],
    ["connector", "De Berk → Puttgarden……"],
    ["step", "Puttgarden → RødbyCrossingJul 9, 2026 – Jul 9, 2026"],
    ["step", "1 day not plannedJul 9, 2026 – Jul 10, 2026Add a stay hereAdd a crossing here"],
    ["connector", "Rødby → Hotel Maas……"],
    ["step", "Hotel MaasHotelJul 10, 2026 – Jul 14, 20264 nightsJul 11, 2026Vrijthof"],
    ["step", "4 days not plannedJul 14, 2026 – Jul 18, 2026Add a stay hereAdd a crossing here"],
    ["connector", "Hotel Maas → Thuis……"],
    ["step", "ThuisCalculating the routes…"],
  ]);
  const card = steps()[2]!;
  expect(within(within(card).getByRole("heading", { level: 2 })).getByRole("link", { name: "Kiel → Göteborg" }).getAttribute("href")).toBe("/trips/7/crossings/8");
  expect(card.querySelector("svg.lucide-ship")).toBeTruthy();
});

test("a crossing's card is in the language of the UI", () => {
  show({ crossings: [boat], legs: null, locale: "nl" });
  const card = screen.getByRole("link", { name: "Kiel → Göteborg" }).closest("li")!;
  expect(card.textContent).toBe("Kiel → GöteborgOvertocht4 jul 2026 18:45 – 5 jul 20261 nacht aan boord");
  expect(within(card).getByRole("button", { name: "Op de kaart tonen: Kiel → Göteborg" })).toBeTruthy();
});

test("\"show on map\" on a crossing's card names both harbours and chooses the crossing, also for a reader", () => {
  const onShowOnMap = show({ crossings: [boat, ferry], readOnly: true });
  fireEvent.click(within(timeline()).getByRole("button", { name: `${en.timeline.showOnMap}: Puttgarden → Rødby` }));
  expect(onShowOnMap.mock.calls).toEqual([["9", "crossing"]]);
});

test("a trip with crossings and no stays shows its timeline, also to a reader", () => {
  show({ tripStays: [], crossings: [boat], legs: null, readOnly: true });
  expect(steps().map((item) => item.textContent!.split("Jul")[0])).toEqual([
    "Thuis", "Thuis → Kiel……", "Kiel → GöteborgCrossing", "13 days not planned", "Göteborg → Thuis……", "ThuisCalculating the routes…",
  ]);
  expect(screen.queryByText(en.timeline.empty)).toBeNull();
});

test.each([
  ["en", ["Asked", "Available", "Full", "Booked"], "2 options", "Another option is booked."],
  ["nl", ["Aangevraagd", "Beschikbaar", "Vol", "Geboekt"], "2 opties", "Een andere optie is geboekt."],
] as const)("a stay's card shows in %s, to a reader too, how it stands with its chosen option and how many it has", (locale, texts, number, booked) => {
  const [berkStay, maasStay] = stays as [ListedStay, ListedStay];
  const rijn = { ...maasStay.options[0]!, id: "99", chosen: false, availability: "booked" as const };
  const card = () => {
    const step = document.querySelector<HTMLElement>('[data-timeline-stay="3"]')!;
    return { chips: [...step.querySelectorAll('[data-block="chip"]')].slice(3), notice: step.querySelector('[data-block="notice"]')?.textContent };
  };
  for (const [index, availability] of AVAILABILITIES.entries()) {
    show({ tripStays: [withOption(berkStay, { availability }), maasStay], locale, readOnly: true });
    expect(card().chips.map((chip) => chip.textContent)).toEqual([texts[index]]);
    // Full is a warning, by its sign too, and is said once.
    expect(card().chips[0]!.querySelectorAll("svg")).toHaveLength(availability === "full" ? 1 : 0);
    expect(card().notice).toBeUndefined();
    cleanup();
    show({ tripStays: [withOption(berkStay, { availability }, [rijn]), maasStay], locale, readOnly: true });
    expect(card().chips.map((chip) => chip.textContent)).toEqual([texts[index], number]);
    expect(card().notice).toBe(availability === "booked" ? undefined : booked);
    cleanup();
  }
  show({ locale, readOnly: true });
  expect(card()).toEqual({ chips: [], notice: undefined });
});

const loose: ListedStay = { ...stays[0]!, id: "9", arrivalDate: null, departureDate: null };

test("a stay without dates is not on the timeline", () => {
  show();
  const without = timeline().textContent;
  cleanup();
  show({ tripStays: [...stays, loose] });
  expect(timeline().textContent).toBe(without);
});

test.each([
  ["en", "There are no stays with dates yet: the timeline starts at the first stay with dates.", "Add stay"],
  ["nl", "Er zijn nog geen verblijven met datums: de tijdlijn begint bij het eerste verblijf met datums.", "Verblijf toevoegen"],
] as const)("with only stays without dates the timeline says that none has dates yet, with the way to add one for who may edit (%s)", (locale, text, add) => {
  show({ tripStays: [loose], locale });
  expect(screen.getByText(text).closest("[data-block=empty]")).toBeTruthy();
  expect(screen.getByRole("link", { name: add }).getAttribute("href")).toBe("/trips/7/stays/new");
  expect(screen.queryByText({ en, nl }[locale].timeline.empty)).toBeNull();
  cleanup();
  show({ tripStays: [loose], locale, readOnly: true });
  expect(screen.getByText(text)).toBeTruthy();
  expect(screen.queryByRole("link")).toBeNull();
});
