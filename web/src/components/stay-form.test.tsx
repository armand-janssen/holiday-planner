import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { Poi, Stay, WithDates } from "@holiday-planner/shared";
import { afterEach, expect, test, vi } from "vitest";
import en from "../../../locales/en.json";
import nl from "../../../locales/nl.json";
import type { Locale } from "../messages.ts";
import { loadPage } from "../navigate.ts";
import { clearTypedBeforeReady, typedBeforeReady } from "../test/typed-before-ready.tsx";
import { withOption } from "../test/with-option.ts";
import { Provider } from "./provider.tsx";
import { StayForm } from "./stay-form.tsx";

// The browser's own navigation does not exist in the test environment.
vi.mock("../navigate.ts", () => ({ loadPage: vi.fn() }));
// The real map needs a browser that draws.
vi.mock("./place-map.tsx", () => ({ PlaceMap: () => <div>the map</div> }));

afterEach(() => {
  clearTypedBeforeReady();
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

const berk: WithDates<Stay> = withOption({
  id: "3",
  type: "hotel",
  place: { name: `<b>De Berk & "zo"</b>`, lat: 52.36, lon: 4.8852, osm: { type: "N", id: 1000000001 }, address: "Dorpsstraat 1, Amsterdam", mapsQuery: "De Berk, Dorpsstraat 1, Amsterdam" },
  arrivalDate: "2026-07-08",
  departureDate: "2026-07-12",
});

function open(stay?: Stay, answer: () => Promise<Response> = async () => Response.json(berk), messages = en, onCancel?: () => void, pois?: Poi[], locale: Locale = "en") {
  const fetchMock = vi.fn<typeof fetch>(answer);
  vi.stubGlobal("fetch", fetchMock);
  render(
    <Provider>
      <StayForm tripId="7" stay={stay} tileUrl="http://tiles.test/{z}/{x}/{y}.png" messages={messages} locale={locale} onCancel={onCancel} pois={pois} />
    </Provider>,
  );
  return fetchMock;
}
const field = (label: string) => screen.getByLabelText(label) as HTMLInputElement;
const fill = (label: string, value: string) => fireEvent.change(field(label), { target: { value } });
const click = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
/**
 * Ticks or clears a checkbox and waits until it has settled. Its library puts the box right in effects that run a moment after the form
 * is made and after each change: a click before that is undone. A browser runs them before the next click, a test does not (#240).
 */
const tick = (input: HTMLElement) => act(async () => void fireEvent.click(input));
/** The message that belongs to the field `label`, and whether the field is marked as wrong. */
function messageAt(label: string) {
  const ids = (field(label).getAttribute("aria-describedby") ?? "").split(" ");
  const text = ids.map((id) => document.getElementById(id)?.textContent ?? "").join("");
  return { invalid: field(label).getAttribute("aria-invalid") === "true", text };
}

test("a new stay is sent with its type, place and dates, and the trip is loaded afresh", async () => {
  const fetchMock = open();
  expect(within(field("Type")).getAllByRole("option").map((option) => option.textContent)).toEqual(["Camping", "Hotel", "B&B", "Other"]);
  fill("Coordinates", "52.3600, 4.8852");
  fill("Name", "De Berk");
  fill("Address", " Dorpsstraat 1 ");
  fill("Type", "bnb");
  fill("Arrival date", "2026-07-08");
  fill("Departure date", "2026-07-12");
  click("Save");
  await waitFor(() => expect(loadPage).toHaveBeenCalledWith("/trips/7?tab=stays"));
  const [url, init] = fetchMock.mock.calls[0];
  expect(url).toBe("/api/trips/7/stays");
  expect(init?.method).toBe("POST");
  expect(new Headers(init?.headers).get("content-type")).toBe("application/json");
  expect(JSON.parse(String(init?.body))).toEqual({
    type: "bnb",
    place: { name: "De Berk", lat: 52.36, lon: 4.8852, osm: null, address: "Dorpsstraat 1" },
    arrivalDate: "2026-07-08",
    departureDate: "2026-07-12",
    priceCents: null,
    availability: "",
    url: "",
    notes: "",
  });
});

test("a change starts from the stay as it is, in the UI's language, and saves it to the stay's own address", async () => {
  const fetchMock = open(berk, undefined, nl);
  expect(field("Type").value).toBe("hotel");
  expect(within(field("Type")).getAllByRole("option").map((option) => option.textContent)).toEqual(["Camping", "Hotel", "B&B", "Anders"]);
  expect(field("Naam").value).toBe(berk.place.name);
  expect(field("Coördinaten").value).toBe("52.36000, 4.88520");
  expect(field("Aankomstdatum").value).toBe("2026-07-08");
  expect(field("Vertrekdatum").value).toBe("2026-07-12");
  fill("Vertrekdatum", "2026-07-13");
  click("Opslaan");
  await waitFor(() => expect(loadPage).toHaveBeenCalledWith("/trips/7/stays/3"));
  const [url, init] = fetchMock.mock.calls[0];
  expect(url).toBe("/api/trips/7/stays/3");
  expect(init?.method).toBe("PUT");
  expect(JSON.parse(String(init?.body))).toEqual({ optionId: "13", type: "hotel", place: berk.place, arrivalDate: "2026-07-08", departureDate: "2026-07-13", priceCents: null, availability: "", url: "", notes: "" });
});

const sent = (fetchMock: ReturnType<typeof open>) => JSON.parse(String(fetchMock.mock.calls[0][1]?.body));
const facts = { priceCents: 123450, notes: "Pitch 12\nCall first", url: "https://example.com/book", availability: "asked" as const };

test.each([
  [en, "en", "1234.50", ["Not filled in", "Asked", "Available", "Full", "Booked"]],
  [nl, "nl", "1234,50", ["Niet ingevuld", "Aangevraagd", "Beschikbaar", "Vol", "Geboekt"]],
] as const)("the price, availability, website and notes show as they are, and an untouched form saves the same (%#)", async (messages, locale, price, codes) => {
  const fetchMock = open(withOption(berk, facts), undefined, messages, undefined, undefined, locale);
  const t = messages.stays;
  expect([field(t.price).value, field(t.availability).value, field(messages.pois.url).value, field(messages.pois.notes).value]).toEqual([price, "asked", facts.url, facts.notes]);
  expect(messageAt(t.price)).toEqual({ invalid: false, text: t.priceHint });
  expect(within(field(t.availability)).getAllByRole("option").map((option) => option.textContent)).toEqual(codes);
  // Other dates leave the price as it was typed.
  fill(t.departureDate, "2026-07-13");
  expect(field(t.price).value).toBe(price);
  click(messages.places.save);
  await waitFor(() => expect(loadPage).toHaveBeenCalledWith("/trips/7/stays/3"));
  expect(sent(fetchMock)).toMatchObject(facts);
});

test.each([
  ["1234,5", 123450],
  [" 1234.50 ", 123450],
  ["0", 0],
  ["", null],
])("a price typed as %j is sent as %j cents", async (typed, priceCents) => {
  const fetchMock = open(withOption(berk, facts));
  fill("Price (€)", typed);
  click("Save");
  await waitFor(() => expect(fetchMock).toHaveBeenCalled());
  expect(sent(fetchMock)).toMatchObject({ priceCents });
});

test.each([
  [en, "en", "1.234"],
  [en, "en", "€ 12"],
  [nl, "nl", "1.234,50"],
  [nl, "nl", "100000"],
] as const)("a price that cannot be read says at its field how to write it, and nothing is saved (%#)", async (messages, locale, typed) => {
  const fetchMock = open(berk, undefined, messages, undefined, [planned("1", "2026-07-08")], locale);
  const t = messages.stays;
  fill(t.price, typed);
  // Said before the question about POIs that lose their day.
  fill(t.arrivalDate, "2026-07-09");
  click(messages.places.save);
  await waitFor(() => expect(messageAt(t.price)).toMatchObject({ invalid: true, text: expect.stringContaining(t.invalid.priceCents) }));
  expect(screen.queryByRole("button", { name: t.datesConfirmed })).toBeNull();
  expect(screen.queryByRole("alert")).toBeNull();
  expect(field(t.price).value).toBe(typed);
  expect(fetchMock).not.toHaveBeenCalled();
});

test.each([
  ["stay_overlaps", en.errors.stay_overlaps],
  ["stay_outside_trip", en.errors.stay_outside_trip],
  ["stay_overlaps_crossing", en.errors.stay_overlaps_crossing],
  ["invalid_coordinates", en.errors.invalid_coordinates],
  ["not_found", en.errors.not_found],
  ["something_new", en.errors.unknown],
])("a stay the API refuses with %s stays in the form with the message for it", async (code, message) => {
  open(berk, async () => Response.json({ code }, { status: 409 }));
  fill("Arrival date", "2026-07-09");
  click("Save");
  expect((await screen.findByRole("alert")).textContent).toBe(message);
  expect(field("Arrival date").value).toBe("2026-07-09");
  expect(loadPage).not.toHaveBeenCalled();
});

test.each([
  ["type", "invalid", "Type", en.stays.invalid.type],
  ["arrivalDate", "required", "Arrival date", en.stays.invalid.arrivalDate],
  ["departureDate", "invalid", "Departure date", en.stays.invalid.departureDate],
  ["departureDate", "not_after_arrival", "Departure date", en.stays.invalid.departureNotAfterArrival],
  ["priceCents", "invalid", "Price (€)", en.stays.invalid.priceCents + en.stays.priceHint],
  ["notes", "too_long", "Notes", en.pois.invalid.notes],
  ["url", "invalid", "Website", en.pois.invalid.url + en.pois.urlHint],
  ["availability", "invalid", "Availability", en.stays.invalid.availability],
])("a refused %s (%s) shows its message at that field", async (refusedField, reason, label, message) => {
  open(berk, async () => Response.json({ code: "validation_failed", field: refusedField, reason }, { status: 400 }));
  click("Save");
  await waitFor(() => expect(messageAt(label)).toEqual({ invalid: true, text: message }));
  expect(screen.queryByRole("alert")).toBeNull();
  expect(loadPage).not.toHaveBeenCalled();
});

test("a refused place name or address, and an answer that never comes, show a message at the save button", async () => {
  open(berk, async () => Response.json({ code: "validation_failed", field: "name", reason: "invalid_characters" }, { status: 400 }));
  click("Save");
  expect((await screen.findByRole("alert")).textContent).toBe(en.places.invalidName);
  cleanup();
  open(berk, async () => Response.json({ code: "validation_failed", field: "address", reason: "invalid_characters" }, { status: 400 }));
  click("Save");
  expect((await screen.findByRole("alert")).textContent).toBe(en.places.invalidAddress);
  cleanup();
  open(berk, async () => {
    throw new TypeError("network down");
  });
  click("Save");
  expect((await screen.findByRole("alert")).textContent).toBe(en.errors.unknown);
});

test("a new stay for a gap starts with the gap's dates, and after saving or cancelling goes back to where it was opened from", async () => {
  vi.stubGlobal("fetch", vi.fn<typeof fetch>(async () => Response.json(berk)));
  render(
    <Provider>
      <StayForm
        tripId="7"
        trip={{ startDate: "2026-07-04", endDate: "2026-07-18" }}
        stays={[{ arrivalDate: "2026-07-04", departureDate: "2026-07-09" }, { arrivalDate: "2026-07-12", departureDate: "2026-07-18" }]}
        dates={{ arrivalDate: "2026-07-09", departureDate: "2026-07-12" }}
        back="/trips/7"
        tileUrl="http://tiles.test/{z}/{x}/{y}.png"
        messages={en}
        locale="en"
      />
    </Provider>,
  );
  // Not the day the last stay departs and the day after: the gap's own dates.
  expect([field("Arrival date").value, field("Departure date").value]).toEqual(["2026-07-09", "2026-07-12"]);
  click("Cancel");
  expect(loadPage).toHaveBeenLastCalledWith("/trips/7");
  fill("Coordinates", "52.3600, 4.8852");
  fill("Name", "De Berk");
  click("Save");
  await waitFor(() => expect(loadPage).toHaveBeenCalledTimes(2));
  expect(loadPage).toHaveBeenLastCalledWith("/trips/7");
});

test("cancelling a new stay goes back to the trip; cancelling a change is up to whoever opened the form", () => {
  const fetchMock = open();
  click("Cancel");
  expect(loadPage).toHaveBeenCalledWith("/trips/7?tab=stays");
  cleanup();
  vi.clearAllMocks();
  const onCancel = vi.fn();
  open(berk, undefined, en, onCancel);
  click("Cancel");
  expect(onCancel).toHaveBeenCalled();
  expect(loadPage).not.toHaveBeenCalled();
  expect(fetchMock).not.toHaveBeenCalled();
});

const planned = (id: string, day: string | null): Poi => ({
  id,
  place: { name: `POI ${id}`, lat: 52.3, lon: 4.9, osm: null, address: null, mapsQuery: null },
  category: "museum",
  url: null,
  notes: null,
  source: "search",
  stayId: "3",
  day,
  dayOrder: day === null ? null : 1,
});

test("dates that leave planned POIs without their day ask first, saying how many; changing the dates takes the question back, confirming saves", async () => {
  const pois = [planned("1", "2026-07-08"), planned("2", "2026-07-12"), planned("3", "2026-07-10"), planned("4", null)];
  const fetchMock = open(berk, undefined, en, undefined, pois);
  // A place moved as well still asks.
  fill("Coordinates", "52.3700, 4.9000");
  fill("Arrival date", "2026-07-09");
  fill("Departure date", "2026-07-11");
  click("Save");
  expect(screen.getByText(/^With these dates/).textContent).toBe("With these dates the stay no longer has the days 2 POIs are planned on. They are kept and get no day.");
  expect(fetchMock).not.toHaveBeenCalled();
  // One POI.
  fill("Arrival date", "2026-07-08");
  expect(screen.queryByText(/^With these dates/)).toBeNull();
  click("Save");
  expect(screen.getByText(/^With these dates/).textContent).toBe("With these dates the stay no longer has the day 1 POI is planned on. It is kept and gets no day.");
  // Changing a date again asks again at the next save.
  fill("Departure date", "2026-07-12");
  expect(screen.queryByText(/^With these dates/)).toBeNull();
  fill("Departure date", "2026-07-11");
  click("Save");
  click("Save stay");
  await waitFor(() => expect(loadPage).toHaveBeenCalledWith("/trips/7/stays/3"));
  expect(JSON.parse(String(fetchMock.mock.calls[0][1]?.body))).toMatchObject({ arrivalDate: "2026-07-08", departureDate: "2026-07-11" });
});

test("confirming saves the place as it is then, also when it changed after the question appeared", async () => {
  const fetchMock = open(berk, undefined, en, undefined, [planned("1", "2026-07-12")]);
  fill("Departure date", "2026-07-11");
  click("Save");
  fill("Coordinates", "52.4000, 5.0000");
  fill("Name", "Nieuwe plek");
  click("Save stay");
  await waitFor(() => expect(loadPage).toHaveBeenCalledWith("/trips/7/stays/3"));
  expect(JSON.parse(String(fetchMock.mock.calls[0][1]?.body))).toMatchObject({
    place: { name: "Nieuwe plek", lat: 52.4, lon: 5 },
    departureDate: "2026-07-11",
  });
});

test("cancelling the question takes it back and saves nothing; the next save asks again", () => {
  const fetchMock = open(berk, undefined, en, undefined, [planned("1", "2026-07-12")]);
  fill("Departure date", "2026-07-11");
  click("Save");
  const question = screen.getByText(/^With these dates/).parentElement!;
  fireEvent.click(within(question).getByRole("button", { name: "Cancel" }));
  expect(screen.queryByText(/^With these dates/)).toBeNull();
  click("Save");
  expect(screen.getByText(/^With these dates/)).toBeTruthy();
  expect(fetchMock).not.toHaveBeenCalled();
});

test("dates that keep every planned day, or a stay without planned POIs, save without asking", async () => {
  const fetchMock = open(berk, undefined, en, undefined, [planned("1", "2026-07-09"), planned("2", null)]);
  fill("Departure date", "2026-07-10");
  click("Save");
  await waitFor(() => expect(loadPage).toHaveBeenCalledWith("/trips/7/stays/3"));
  expect(fetchMock).toHaveBeenCalledTimes(1);
});

test("a refused website shows its message at that field in Dutch", async () => {
  open(berk, async () => Response.json({ code: "validation_failed", field: "url", reason: "invalid" }, { status: 400 }), nl);
  click("Opslaan");
  await waitFor(() => expect(messageAt("Website")).toEqual({ invalid: true, text: nl.pois.invalid.url + nl.pois.urlHint }));
  expect(loadPage).not.toHaveBeenCalled();
});

test("the question in Dutch", () => {
  open(berk, undefined, nl, undefined, [planned("1", "2026-07-12")]);
  fill("Vertrekdatum", "2026-07-11");
  click("Opslaan");
  expect(screen.getByText(/^Met deze datums/).textContent).toBe("Met deze datums heeft het verblijf de dag niet meer waarop 1 POI gepland is. Die blijft bewaard en krijgt geen dag.");
  expect(screen.getByRole("button", { name: "Verblijf opslaan" })).toBeTruthy();
});

const summer = { startDate: "2026-07-04", endDate: "2026-07-18" };

/** The form in the trip `summer` (or `trip`), with the trip's stays for the start of a new one. */
function openInTrip(stay?: Stay, stays: WithDates<Stay>[] = [], trip = summer, answer: () => Promise<Response> = async () => Response.json(berk)) {
  const fetchMock = vi.fn<typeof fetch>(answer);
  vi.stubGlobal("fetch", fetchMock);
  render(
    <Provider>
      <StayForm tripId="7" trip={trip} stays={stays} stay={stay} tileUrl="http://tiles.test/{z}/{x}/{y}.png" messages={en} locale="en" />
    </Provider>,
  );
  return fetchMock;
}
const dates = () => [field("Arrival date").value, field("Departure date").value];
const limits = (label: string) => [field(label).min, field(label).max];

test("a new stay in a trip without stays starts on the trip's first day, departing the day after", () => {
  openInTrip();
  expect(dates()).toEqual(["2026-07-04", "2026-07-05"]);
  // A stay needs a night: it arrives at the latest the day before the trip ends.
  expect(limits("Arrival date")).toEqual(["2026-07-04", "2026-07-17"]);
  expect(limits("Departure date")).toEqual(["2026-07-05", "2026-07-18"]);
});

test("a new stay starts when the trip's last stay departs", () => {
  openInTrip(undefined, [{ ...berk, arrivalDate: "2026-07-04", departureDate: "2026-07-08" }, berk]);
  expect(dates()).toEqual(["2026-07-12", "2026-07-13"]);
});

test("after a stay that departs on the trip's last day, a new one gets no dates; an arrival typed on that day moves no departure beyond the trip", async () => {
  const fetchMock = openInTrip(undefined, [{ ...berk, departureDate: "2026-07-18" }], summer, async () =>
    Response.json({ code: "validation_failed", field: "departureDate", reason: "required" }, { status: 400 }),
  );
  expect(dates()).toEqual(["", ""]);
  expect(limits("Departure date")).toEqual(["2026-07-05", "2026-07-18"]);
  fill("Coordinates", "52.3600, 4.8852");
  fill("Arrival date", "2026-07-18");
  expect(dates()).toEqual(["2026-07-18", ""]);
  // No first day after the last one, and nothing outside the trip.
  expect(limits("Departure date")).toEqual(["2026-07-04", "2026-07-18"]);
  click("Save");
  await waitFor(() => expect(messageAt("Departure date")).toEqual({ invalid: true, text: en.stays.invalid.departureDate }));
  expect(JSON.parse(String(fetchMock.mock.calls[0][1]?.body))).toMatchObject({ arrivalDate: "2026-07-18", departureDate: "" });
});

test.each(["20273-07-01", "9999-12-31"])("a stay arriving %s, a year the browser's field allows, still shows its form", (arrivalDate) => {
  openInTrip({ ...berk, arrivalDate });
  expect(dates()).toEqual([arrivalDate, "2026-07-12"]);
  expect(limits("Departure date")).toEqual(["2026-07-04", "2026-07-18"]);
  fill("Arrival date", "2026-07-08");
  expect(limits("Departure date")).toEqual(["2026-07-09", "2026-07-18"]);
});

test("choosing an arrival moves an empty, earlier or same-day departure to the day after, and offers no earlier departure", () => {
  openInTrip();
  fill("Departure date", "");
  fill("Arrival date", "2026-07-10");
  expect(dates()).toEqual(["2026-07-10", "2026-07-11"]);
  expect(limits("Departure date")).toEqual(["2026-07-11", "2026-07-18"]);
  fill("Arrival date", "2026-07-14");
  expect(dates()).toEqual(["2026-07-14", "2026-07-15"]);
  fill("Departure date", "2026-07-17");
  fill("Arrival date", "2026-07-12");
  expect(dates()).toEqual(["2026-07-12", "2026-07-17"]);
});

test("a stay being changed keeps its dates when the form opens; only a later arrival moves its departure", () => {
  openInTrip(berk, [berk]);
  expect(dates()).toEqual(["2026-07-08", "2026-07-12"]);
  expect(limits("Departure date")).toEqual(["2026-07-09", "2026-07-18"]);
  fill("Arrival date", "2026-07-10");
  expect(dates()).toEqual(["2026-07-10", "2026-07-12"]);
  fill("Arrival date", "2026-07-12");
  expect(dates()).toEqual(["2026-07-12", "2026-07-13"]);
});

test("a trip without dates gives a new stay no dates and its fields no limits", () => {
  openInTrip(undefined, [], { startDate: "", endDate: "" });
  expect(dates()).toEqual(["", ""]);
  expect(limits("Arrival date")).toEqual(["", ""]);
  expect(limits("Departure date")).toEqual(["", ""]);
});

test("a date typed outside the trip still goes to the API, which says why", async () => {
  const fetchMock = openInTrip(berk, [berk], summer, async () => Response.json({ code: "stay_outside_trip" }, { status: 409 }));
  fill("Departure date", "2026-07-25");
  click("Save");
  expect((await screen.findByRole("alert")).textContent).toBe(en.errors.stay_outside_trip);
  expect(JSON.parse(String(fetchMock.mock.calls[0][1]?.body))).toMatchObject({ departureDate: "2026-07-25" });
});

test("dates typed before the page was ready are kept, and an arrival typed then moves the departure", async () => {
  const newStay = <Provider><StayForm tripId="7" trip={summer} tileUrl="http://tiles.test/{z}/{x}/{y}.png" messages={en} locale="en" /></Provider>;
  await typedBeforeReady(newStay, { "Arrival date": "2026-07-10", "Departure date": "2026-07-15" });
  expect(dates()).toEqual(["2026-07-10", "2026-07-15"]);
  expect(limits("Departure date")).toEqual(["2026-07-11", "2026-07-18"]);
  await typedBeforeReady(newStay, { "Arrival date": "2026-07-10" });
  expect(dates()).toEqual(["2026-07-10", "2026-07-11"]);
});

test("the question about POIs losing their day is the shared confirm box", () => {
  open(berk, undefined, en, undefined, [planned("1", "2026-07-08")]);
  fill("Arrival date", "2026-07-09");
  click("Save");
  expect(screen.getByText(/^With these dates/).closest("[data-block]")!.getAttribute("data-block")).toBe("confirm");
});

test.each([["en", en], ["nl", nl]] as const)("a new stay has the choice for no dates, off at first: on, it hides the dates and sends none; off again, the dates come back (%s)", async (locale, messages) => {
  const fetchMock = open(undefined, undefined, messages, undefined, undefined, locale);
  const t = messages.stays;
  const choice = () => screen.getByRole<HTMLInputElement>("checkbox", { name: locale === "nl" ? "Nog geen datums" : "No dates yet" });
  expect(choice().checked).toBe(false);
  // Its label is there to see, not only for a screen reader.
  expect(getComputedStyle(screen.getByText(t.noDatesYet)).position).not.toBe("absolute");
  fill(messages.places.coordinates, "52.3600, 4.8852");
  fill(messages.places.name, "De Berk");
  fill(t.arrivalDate, "2026-07-08");
  fill(t.departureDate, "2026-07-12");
  await tick(choice());
  await waitFor(() => expect(screen.queryByLabelText(t.arrivalDate)).toBeNull());
  expect(screen.queryByLabelText(t.departureDate)).toBeNull();
  await tick(choice());
  await waitFor(() => expect(field(t.arrivalDate).value).toBe("2026-07-08"));
  expect(field(t.departureDate).value).toBe("2026-07-12");
  await tick(choice());
  await waitFor(() => expect(screen.queryByLabelText(t.arrivalDate)).toBeNull());
  click(messages.places.save);
  await waitFor(() => expect(loadPage).toHaveBeenCalledWith("/trips/7?tab=stays"));
  expect(JSON.parse(String(fetchMock.mock.calls[0]![1]?.body))).toMatchObject({ type: "camping", arrivalDate: null, departureDate: null });
});

test("a new stay without dates opens the Stays tab, also from a gap of the timeline; with dates it goes back there", async () => {
  for (const noDates of [true, false]) {
    vi.stubGlobal("fetch", vi.fn<typeof fetch>(async () => Response.json(berk)));
    render(
      <Provider>
        <StayForm tripId="7" trip={summer} dates={{ arrivalDate: "2026-07-06", departureDate: "2026-07-08" }} back="/trips/7" tileUrl="http://tiles.test/{z}/{x}/{y}.png" messages={en} locale="en" />
      </Provider>,
    );
    expect(dates()).toEqual(["2026-07-06", "2026-07-08"]);
    if (noDates) {
      await tick(screen.getByRole("checkbox", { name: "No dates yet" }));
      await waitFor(() => expect(screen.queryByLabelText("Arrival date")).toBeNull());
    }
    fill("Coordinates", "52.3600, 4.8852");
    fill("Name", "De Berk");
    click("Save");
    await waitFor(() => expect(loadPage).toHaveBeenLastCalledWith(noDates ? "/trips/7?tab=stays" : "/trips/7"));
    cleanup();
  }
});

const choice = (messages = en) => screen.getByRole<HTMLInputElement>("checkbox", { name: messages.stays.noDatesYet });
const loose: Stay = { ...berk, arrivalDate: null, departureDate: null };
const last = { arrivalDate: "2026-07-04", departureDate: "2026-07-08" };
const boat = { departureDate: "2026-07-08", arrivalDate: "2026-07-09" };
/** The form of an existing stay in the trip `summer`, which has these other stays and this crossing. */
function openExisting(stay: Stay, { stays = [last], pois = [], messages = en, locale = "en", answer = async () => Response.json(berk) }: { stays?: { arrivalDate: string; departureDate: string }[]; pois?: Poi[]; messages?: typeof en; locale?: Locale; answer?: () => Promise<Response> } = {}) {
  const fetchMock = vi.fn<typeof fetch>(answer);
  vi.stubGlobal("fetch", fetchMock);
  render(
    <Provider>
      <StayForm tripId="7" trip={summer} stays={stays} crossings={[boat]} stay={stay} pois={pois} tileUrl="http://tiles.test/{z}/{x}/{y}.png" messages={messages} locale={locale} />
    </Provider>,
  );
  return fetchMock;
}
const toggle = async (messages = en, on: boolean) => {
  await tick(choice(messages));
  await waitFor(() => expect(screen.queryByLabelText(messages.stays.arrivalDate) === null).toBe(on));
};

test("the form of a stay without dates opens with the choice on and no date fields, and saving keeps it without dates", async () => {
  const fetchMock = openExisting(loose);
  expect(choice().checked).toBe(true);
  expect(screen.queryByLabelText("Arrival date")).toBeNull();
  expect(screen.queryByLabelText("Departure date")).toBeNull();
  click("Save");
  await waitFor(() => expect(loadPage).toHaveBeenCalledWith("/trips/7/stays/3"));
  expect(sent(fetchMock)).toMatchObject({ arrivalDate: null, departureDate: null, optionId: "13" });
});

test.each([["en", en], ["nl", nl]] as const)("with the choice taken off a stay without dates starts on the dates of a new stay, and keeps what was filled in; it is saved with them as the option it was opened for (%s)", async (locale, messages) => {
  const fetchMock = openExisting(loose, { messages, locale });
  const t = messages.stays;
  const shown = () => [field(t.arrivalDate).value, field(t.departureDate).value];
  await toggle(messages, false);
  // The last stay departs on the day of the boat, which arrives a day later.
  expect(shown()).toEqual(["2026-07-09", "2026-07-10"]);
  expect([field(t.arrivalDate).min, field(t.arrivalDate).max]).toEqual(["2026-07-04", "2026-07-17"]);
  fill(t.arrivalDate, "2026-07-12");
  fill(t.departureDate, "2026-07-16");
  await toggle(messages, true);
  await toggle(messages, false);
  expect(shown()).toEqual(["2026-07-12", "2026-07-16"]);
  click(messages.places.save);
  await waitFor(() => expect(loadPage).toHaveBeenCalledWith("/trips/7/stays/3"));
  expect(fetchMock.mock.calls[0]![0]).toBe("/api/trips/7/stays/3");
  expect(sent(fetchMock)).toMatchObject({ arrivalDate: "2026-07-12", departureDate: "2026-07-16", optionId: "13" });
});

test("without a night left the dates of a stay without dates start empty, and saving them so shows the message at the field", async () => {
  openExisting(loose, { stays: [{ arrivalDate: "2026-07-04", departureDate: "2026-07-18" }], answer: async () => Response.json({ code: "validation_failed", field: "arrivalDate", reason: "required" }, { status: 400 }) });
  await toggle(en, false);
  expect(dates()).toEqual(["", ""]);
  click("Save");
  await waitFor(() => expect(messageAt("Arrival date")).toEqual({ invalid: true, text: en.stays.invalid.arrivalDate }));
  expect(loadPage).not.toHaveBeenCalled();
});

test.each([
  ["stay_outside_trip", en],
  ["stay_overlaps", nl],
  ["stay_overlaps_crossing", en],
] as const)("dates given that are refused with %s say why and stay in the form", async (code, messages) => {
  openExisting(loose, { messages, answer: async () => Response.json({ code }, { status: 409 }) });
  await toggle(messages, false);
  fill(messages.stays.arrivalDate, "2026-07-12");
  fill(messages.places.name, "Nieuwe naam");
  click(messages.places.save);
  expect((await screen.findByRole("alert")).textContent).toBe(messages.errors[code]);
  expect([field(messages.stays.arrivalDate).value, field(messages.places.name).value]).toEqual(["2026-07-12", "Nieuwe naam"]);
  expect(choice(messages).checked).toBe(false);
  expect(loadPage).not.toHaveBeenCalled();
});

test("the dates of a stay come back when the choice is made and taken off again", async () => {
  openExisting(berk);
  expect(choice().checked).toBe(false);
  await toggle(en, true);
  await toggle(en, false);
  expect(dates()).toEqual(["2026-07-08", "2026-07-12"]);
});

test.each([
  ["en", en, ["2026-07-08"], "Without dates the stay no longer has the day 1 POI is planned on. It is kept and gets no day."],
  ["en", en, ["2026-07-08", "2026-07-10"], "Without dates the stay no longer has the days 2 POIs are planned on. They are kept and get no day."],
  ["nl", nl, ["2026-07-08"], "Zonder datum heeft het verblijf de dag niet meer waarop 1 POI gepland is. Die blijft bewaard en krijgt geen dag."],
  ["nl", nl, ["2026-07-08", "2026-07-10"], "Zonder datum heeft het verblijf de dagen niet meer waarop 2 POI's gepland zijn. Die blijven bewaard en krijgen geen dag."],
] as const)("taking the dates away asks first when POIs lose their day; cancelling or changing the choice takes the question back, confirming saves (%s, %#)", async (locale, messages, days, question) => {
  const fetchMock = openExisting(berk, { messages, locale, pois: [...days.map((day, index) => planned(String(index), day)), planned("9", null)] });
  await toggle(messages, true);
  click(messages.places.save);
  const asked = screen.getByText(question);
  fireEvent.click(within(asked.closest<HTMLElement>("[data-block]")!).getByRole("button", { name: messages.stays.cancel }));
  expect(screen.queryByText(question)).toBeNull();
  click(messages.places.save);
  expect(screen.getByText(question)).toBeTruthy();
  // With the dates back there is nothing to ask.
  await toggle(messages, false);
  expect(screen.queryByText(question)).toBeNull();
  await toggle(messages, true);
  expect(screen.queryByText(question)).toBeNull();
  click(messages.places.save);
  expect(fetchMock).not.toHaveBeenCalled();
  click(messages.stays.datesConfirmed);
  await waitFor(() => expect(loadPage).toHaveBeenCalledWith("/trips/7/stays/3"));
  expect(sent(fetchMock)).toMatchObject({ arrivalDate: null, departureDate: null });
});

test("taking the dates away without a planned POI asks nothing", async () => {
  const fetchMock = openExisting(berk, { pois: [planned("1", null)] });
  await toggle(en, true);
  click("Save");
  await waitFor(() => expect(loadPage).toHaveBeenCalledWith("/trips/7/stays/3"));
  expect(fetchMock).toHaveBeenCalledTimes(1);
});

test("the form of an option on its own has no dates and no choice about them", () => {
  for (const option of ["new", berk.options[0]!] as const) {
    render(
      <Provider>
        <StayForm tripId="7" trip={summer} stay={loose} option={option} tileUrl="http://tiles.test/{z}/{x}/{y}.png" messages={en} locale="en" />
      </Provider>,
    );
    expect(screen.queryByRole("checkbox")).toBeNull();
    expect(screen.queryByLabelText("Arrival date")).toBeNull();
    cleanup();
  }
});
