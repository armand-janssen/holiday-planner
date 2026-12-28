import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MAX_OPTIONS, type Drive, type OptionDrives, type Place, type Stay, type StayOption } from "@holiday-planner/shared";
import { afterEach, expect, test, vi } from "vitest";
import en from "../../../locales/en.json";
import nl from "../../../locales/nl.json";
import { loadPage } from "../navigate.ts";
import { Provider } from "../test/poi-categories.tsx";
import { withOption } from "../test/with-option.ts";
import type { PlaceMap } from "./place-map.tsx";
import { StayActions } from "./stay-actions.tsx";

// The options of a stay as its page shows them: the card, the form of one option, and both confirmations.

// The browser's own navigation does not exist in the test environment.
vi.mock("../navigate.ts", () => ({ loadPage: vi.fn() }));
// The app's router does not exist in the test environment either.
vi.mock("next/navigation", async (original) => ({ ...(await original<typeof import("next/navigation")>()), useRouter: () => ({ refresh: vi.fn() }) }));
// The real map needs a browser that draws. This one shows its markers as text, and what their popups offer to do.
vi.mock("./place-map.tsx", () => ({
  PlaceMap: ({ markers, area }: Parameters<typeof PlaceMap>[0]) => (
    <>
      <div data-testid="map">{markers.map(({ place }) => place.name).join()}</div>
      {area && <p>an area</p>}
      {markers.map(({ kind, id, action }, index) => (
        <section key={index} aria-label={`${kind} ${id ?? ""}`}>
          {action}
        </section>
      ))}
    </>
  ),
}));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

const languages = [["nl", nl], ["en", en]] as const;
// `$&` would be replaced by a careless text substitution.
const hostile = `<b>Hotel</b> & "zo" $&`;
const berk = { id: "3", type: "camping" as const, place: { name: "De Berk", lat: 52.36, lon: 4.8852, osm: null, address: "Dorpsstraat 1", mapsQuery: null }, arrivalDate: "2026-07-08", departureDate: "2026-07-12" };
const maas: StayOption = {
  id: "21", chosen: false, type: "hotel", priceCents: 10000, notes: "Pitch 12\nCall", url: "https://example.com/book", availability: "booked",
  place: { name: hostile, lat: 51, lon: 5, osm: { type: "N", id: 43 }, address: "Maasstraat 2", mapsQuery: "Hotel, Maasstraat 2" },
};
const oma: StayOption = { id: "22", chosen: false, type: "other", place: { name: "Bij oma", lat: 50, lon: 5, osm: null, address: null, mapsQuery: null }, priceCents: null, notes: null, url: null, availability: null };

const thuis = { name: "Thuis", lat: 52.08, lon: 4.3 };
const kiel = { name: hostile, lat: 54.3, lon: 10.1 };
const bothSides: { before: Place | null; after: Place | null } = { before: thuis, after: kiel };

function open(stay: Stay, messages: typeof en = en, readOnly = false, answer: () => Promise<Response> = async () => new Response(null, { status: 204 }), around = bothSides) {
  const fetchMock = vi.fn<typeof fetch>(answer);
  vi.stubGlobal("fetch", fetchMock);
  const locale = messages === en ? "en" : "nl";
  render(
    <Provider>
      <StayActions tripId="7" stay={stay} around={around} travelMode="caravan" pois={[]} tileUrl="http://tiles.test/{z}/{x}/{y}.png" messages={messages} locale={locale} isochroneMaxMinutes={{ "driving-car": 60, "cycling-regular": 60, "foot-walking": 30 }} readOnly={readOnly} />
    </Provider>,
  );
  return fetchMock;
}
const three = withOption(berk, {}, [maas, oma]);
const click = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
const rows = (messages: typeof en = en) => within(screen.getByRole("list", { name: messages.stays.options })).getAllByRole("listitem");
const named = (text: string, name: string) => text.replace("{name}", () => name);
const buttons = (row: HTMLElement) => within(row).queryAllByRole("button").map((button) => button.getAttribute("aria-label") ?? button.textContent);

test.each(languages)("each option has a row with what is known of it, in the order they were added, in %s", (locale, messages) => {
  // The chosen one is not the first.
  const [first, ...others] = three.options;
  open({ ...three, options: [{ ...first!, chosen: false }, { ...others[0]!, chosen: true }, others[1]!] }, messages);
  const t = messages.stays;
  const facts = rows(messages).map((row) => [...row.querySelectorAll('[data-block="chip"]')].map((chip) => chip.textContent));
  expect(facts).toEqual([[t.types.camping], [t.chosen, t.types.hotel, t.availabilities.booked, locale === "nl" ? "€\u00a0100,00 (€\u00a025,00 per nacht)" : "€100.00 (€25.00 per night)"], [t.types.other]]);
  const [camping, hotel, other] = rows(messages) as [HTMLElement, HTMLElement, HTMLElement];
  expect(within(hotel).getByText(hostile)).toBeTruthy();
  expect(within(hotel).getByText(/^Pitch 12/).textContent).toBe("Pitch 12\nCall");
  expect(within(hotel).getByText("Maasstraat 2")).toBeTruthy();
  expect(within(hotel).getAllByRole("link").map((link) => link.getAttribute("href"))).toEqual(["https://example.com/book", expect.stringContaining("google.com/maps")]);
  // Named by their option; all but the chosen one can be chosen and removed, and without an address there is none to copy.
  expect(buttons(camping)).toEqual([named(messages.places.copyAddressOf, "De Berk"), named(t.chooseNamed, "De Berk"), named(t.editNamed, "De Berk"), named(t.removeNamed, "De Berk")]);
  expect(buttons(hotel)).toEqual([named(messages.places.copyAddressOf, hostile), named(t.editNamed, hostile)]);
  expect(buttons(other)).toEqual([named(t.chooseNamed, "Bij oma"), named(t.editNamed, "Bij oma"), named(t.removeNamed, "Bij oma")]);
  expect(screen.getByRole("button", { name: t.addOption })).toBeTruthy();
});

test.each(languages)("a reader sees the same rows without a button that changes something, in %s", (_locale, messages) => {
  open(three, messages, true);
  expect(rows(messages).map(buttons)).toEqual([[named(messages.places.copyAddressOf, "De Berk")], [named(messages.places.copyAddressOf, hostile)], []]);
  expect(screen.queryByRole("button", { name: messages.stays.addOption })).toBeNull();
  // The others are on the map, without a way to choose them there.
  expect(screen.getAllByRole("region").map((popup) => [popup.getAttribute("aria-label"), popup.textContent])).toEqual(expect.arrayContaining([["option-hotel 21", ""], ["option-other 22", ""], ["camping ", ""]]));
});

test.each(languages)("another option is chosen in its row or in its popup on the map, after which the stay's page opens; a failure is said there and leaves the page, in %s", async (_locale, messages) => {
  const t = messages.stays;
  const name = named(t.chooseNamed, hostile);
  for (const place of [() => rows(messages)[1]!, () => screen.getByRole("region", { name: "option-hotel 21" })]) {
    let answer = async () => Response.json({ code: "not_found" }, { status: 404 });
    const fetchMock = open(three, messages, false, () => answer());
    // Not from the popup of the chosen one.
    expect(within(screen.getByRole("region", { name: "camping" })).queryByRole("button")).toBeNull();
    const button = within(place()).getByRole("button", { name });
    expect(button.textContent).toBe(t.choose);
    fireEvent.click(button);
    expect((await within(place()).findByRole("alert")).textContent).toBe(`${t.chooseFailed} ${messages.errors.not_found}`);
    answer = async () => {
      throw new TypeError("network down");
    };
    fireEvent.click(button);
    await waitFor(() => expect(within(place()).getByRole("alert").textContent).toBe(`${t.chooseFailed} ${messages.errors.unknown}`));
    expect(loadPage).not.toHaveBeenCalled();
    answer = async () => Response.json({});
    fireEvent.click(button);
    await waitFor(() => expect(loadPage).toHaveBeenCalledExactlyOnceWith("/trips/7/stays/3"));
    expect(fetchMock.mock.calls.map(([url, init]) => [url, init?.method])).toEqual(Array(3).fill(["/api/trips/7/stays/3/options/21/choose", "POST"]));
    cleanup();
    vi.clearAllMocks();
  }
});

/** The stay's actions, and a way to give them the stay as someone else left it meanwhile: with the hotel chosen. */
function openUntilHotelIsChosen(answer: () => Promise<Response>) {
  const fetchMock = vi.fn<typeof fetch>(answer);
  vi.stubGlobal("fetch", fetchMock);
  const page = (stay: Stay, around = bothSides) => (
    <Provider>
      <StayActions tripId="7" stay={stay} around={around} travelMode="caravan" pois={[]} tileUrl="http://tiles.test/{z}/{x}/{y}.png" messages={en} locale="en" isochroneMaxMinutes={{ "driving-car": 60, "cycling-regular": 60, "foot-walking": 30 }} />
    </Provider>
  );
  const { rerender } = render(page(three));
  const [first, hotel, last] = three.options as [StayOption, StayOption, StayOption];
  return { fetchMock, chooseHotel: () => rerender(page({ ...three, type: hotel.type, place: hotel.place, options: [{ ...first, chosen: false }, { ...hotel, chosen: true }, last] })) };
}

test("the stay's form is saved for the option it was opened for, also when another was chosen meanwhile", async () => {
  const { fetchMock, chooseHotel } = openUntilHotelIsChosen(async () => Response.json({}));
  click(en.stays.edit);
  fireEvent.change(screen.getByLabelText("Name"), { target: { value: "De Berk 2" } });
  chooseHotel();
  click("Save");
  await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
  const [url, init] = fetchMock.mock.calls[0]!;
  expect([url, init?.method]).toEqual(["/api/trips/7/stays/3", "PUT"]);
  expect(JSON.parse(String(init?.body))).toMatchObject({ optionId: "13", type: "camping", place: { name: "De Berk 2", lat: 52.36 }, arrivalDate: "2026-07-08", departureDate: "2026-07-12" });
});

test("a reachability area is not shown for another option that was chosen meanwhile", async () => {
  const { chooseHotel } = openUntilHotelIsChosen(async () => Response.json({ area: [[{ lat: 52, lon: 4 }]] }));
  click(en.reachability.show);
  expect(await screen.findByText("an area")).toBeTruthy();
  chooseHotel();
  expect(screen.queryByText("an area")).toBeNull();
  expect(screen.getByText(en.reachability.none)).toBeTruthy();
});

test.each(languages)("with one option there is no card, and only an editor can add one, in %s", (_locale, messages) => {
  open(withOption(berk), messages);
  expect(screen.queryByText(messages.stays.options)).toBeNull();
  expect(screen.getByRole("button", { name: messages.stays.addOption })).toBeTruthy();
  cleanup();
  open(withOption(berk), messages, true);
  expect(screen.queryByRole("button", { name: messages.stays.addOption })).toBeNull();
});

test.each(languages)("a stay with ten options says that it is full in place of the way to add one, in %s", (_locale, messages) => {
  const others = Array.from({ length: MAX_OPTIONS - 1 }, (_, index) => ({ ...oma, id: `3${index}` }));
  open(withOption(berk, {}, others.slice(1)), messages);
  expect(screen.getByRole("button", { name: messages.stays.addOption })).toBeTruthy();
  expect(screen.queryByText(messages.errors.too_many_options)).toBeNull();
  cleanup();
  open(withOption(berk, {}, others), messages);
  expect(screen.queryByRole("button", { name: messages.stays.addOption })).toBeNull();
  expect(screen.getByText(messages.errors.too_many_options)).toBeTruthy();
});

test.each(languages)("the message about too many options names the most there may be, in %s", (_locale, messages) => {
  expect(messages.errors.too_many_options).toContain(String(MAX_OPTIONS));
});

test("the chosen option is changed in the stay's form, dates included, saved through the stay", async () => {
  const fetchMock = open(three);
  click(named(en.stays.editNamed, "De Berk"));
  expect((screen.getByLabelText("Arrival date") as HTMLInputElement).value).toBe("2026-07-08");
  expect(screen.queryByText(en.stays.editOption)).toBeNull();
  // The keyboard goes on in the form, which took the place of the button.
  expect(document.activeElement?.contains(screen.getByLabelText("Name"))).toBe(true);
  click("Save");
  await waitFor(() => expect(loadPage).toHaveBeenCalledWith("/trips/7/stays/3"));
  expect(fetchMock.mock.calls[0]![0]).toBe("/api/trips/7/stays/3");
});

test.each(languages)("another option is changed in the form without dates, saved as that option, after which the stay's page opens, in %s", async (locale, messages) => {
  const fetchMock = open(three, messages, false, async () => Response.json(maas));
  click(named(messages.stays.editNamed, hostile));
  expect(screen.getByRole("heading", { name: messages.stays.editOption })).toBeTruthy();
  expect(screen.queryByLabelText(messages.stays.arrivalDate)).toBeNull();
  expect(screen.queryByLabelText(messages.stays.departureDate)).toBeNull();
  // The picker's map is the only one, and the list makes way.
  expect(screen.getByTestId("map").textContent).toBe(hostile);
  expect(screen.queryByRole("list", { name: messages.stays.options })).toBeNull();
  const value = (label: string) => (screen.getByLabelText(label) as HTMLInputElement).value;
  expect([messages.stays.type, messages.stays.price, messages.stays.availability, messages.pois.url, messages.pois.notes].map(value)).toEqual(["hotel", "100", "booked", maas.url, maas.notes]);
  fireEvent.change(screen.getByLabelText(messages.stays.price), { target: { value: locale === "nl" ? "12,5" : "12.5" } });
  click(messages.places.save);
  await waitFor(() => expect(loadPage).toHaveBeenCalledWith("/trips/7/stays/3"));
  const [url, init] = fetchMock.mock.calls[0]!;
  expect([url, init?.method]).toEqual(["/api/trips/7/stays/3/options/21", "PUT"]);
  const { type, place, notes, url: website, availability } = maas;
  expect(JSON.parse(String(init?.body))).toEqual({ type, place, priceCents: 1250, notes, url: website, availability });
});

test.each(languages)("a new option starts empty and is added to the stay; cancelling brings the stay back, in %s", async (_locale, messages) => {
  const fetchMock = open(withOption(berk, { priceCents: 5000, notes: "x" }), messages, false, async () => Response.json(maas, { status: 201 }));
  click(messages.stays.addOption);
  expect(screen.getByRole("heading", { name: messages.stays.newOption })).toBeTruthy();
  click(messages.places.cancel);
  expect(screen.getByTestId("map").textContent).toBe("De Berk");
  click(messages.stays.addOption);
  const value = (label: string) => (screen.getByLabelText(label) as HTMLInputElement).value;
  expect([messages.places.name, messages.places.coordinates, messages.stays.type, messages.stays.price, messages.pois.notes].map(value)).toEqual(["", "", "camping", "", ""]);
  expect(screen.queryByLabelText(messages.stays.arrivalDate)).toBeNull();
  fireEvent.change(screen.getByLabelText(messages.places.coordinates), { target: { value: "51, 5" } });
  fireEvent.change(screen.getByLabelText(messages.places.name), { target: { value: "Hotel" } });
  click(messages.places.save);
  await waitFor(() => expect(loadPage).toHaveBeenCalledExactlyOnceWith("/trips/7/stays/3"));
  const [url, init] = fetchMock.mock.calls[0]!;
  expect([url, init?.method]).toEqual(["/api/trips/7/stays/3/options", "POST"]);
  expect(JSON.parse(String(init?.body))).toEqual({ type: "camping", place: { name: "Hotel", lat: 51, lon: 5, osm: null, address: null }, priceCents: null, notes: "", url: "", availability: "" });
});

test.each(languages)("the form of an option says why it was refused, and stays open, in %s", async (_locale, messages) => {
  open(three, messages, false, async () => Response.json({ code: "too_many_options" }, { status: 409 }));
  click(messages.stays.addOption);
  fireEvent.change(screen.getByLabelText(messages.places.coordinates), { target: { value: "51, 5" } });
  click(messages.places.save);
  expect((await screen.findByRole("alert")).textContent).toBe(messages.errors.too_many_options);
  expect(loadPage).not.toHaveBeenCalled();
});

test.each(languages)("removing an option asks first, naming it, and then opens the stay's page; a refusal is said there, in %s", async (_locale, messages) => {
  let answer = Response.json({ code: "option_chosen" }, { status: 409 });
  const fetchMock = open(three, messages, false, async () => answer);
  const question = named(messages.stays.removeOptionConfirm, hostile);
  click(named(messages.stays.removeNamed, hostile));
  const box = screen.getByText(question).closest("[data-block]")!;
  expect(box.getAttribute("data-block")).toBe("confirm");
  expect(rows(messages)[1]!.contains(box)).toBe(true);
  click(messages.stays.cancel);
  expect(screen.queryByText(question)).toBeNull();
  expect(fetchMock).not.toHaveBeenCalled();
  click(named(messages.stays.removeNamed, hostile));
  click(messages.stays.removeOptionConfirmed);
  expect((await screen.findByRole("alert")).textContent).toBe(messages.errors.option_chosen);
  expect(loadPage).not.toHaveBeenCalled();
  answer = new Response(null, { status: 204 });
  click(messages.stays.removeOptionConfirmed);
  await waitFor(() => expect(loadPage).toHaveBeenCalledWith("/trips/7/stays/3"));
  const [url, init] = fetchMock.mock.calls[1]!;
  expect([url, init?.method]).toEqual(["/api/trips/7/stays/3/options/21", "DELETE"]);
});

test.each(languages)("the question before removing the stay says how many other options go with it, in %s", (locale, messages) => {
  const question = (options: StayOption[]) => {
    open(withOption(berk, {}, options), messages);
    click(messages.stays.remove);
    const text = screen.getByText(new RegExp(`^${messages.stays.removeConfirm.split("“")[0]}`)).textContent;
    cleanup();
    return text;
  };
  const without = named(messages.stays.removeConfirm, "De Berk");
  expect(question([])).toBe(without);
  expect(question([maas])).toBe(`${without} ${locale === "nl" ? "De 1 andere optie van dit verblijf wordt ook verwijderd." : "Its 1 other option is removed too."}`);
  expect(question([maas, oma])).toBe(`${without} ${locale === "nl" ? "De 2 andere opties van dit verblijf worden ook verwijderd." : "Its 2 other options are removed too."}`);
});

const km = (kilometers: number, minutes: number): Drive => ({ distanceMeters: kilometers * 1000, durationSeconds: minutes * 60 });
const drives = (optionId: string, before: Drive | null, after: Drive | null): OptionDrives => ({ optionId, before, after });
/** What each row says about its drives, line by line. */
const compared = (messages: typeof en = en) =>
  rows(messages).map((row) => [...within(row).getByRole("group").children].map((line) => [...line.children].map((part) => [...(part.children.length ? part.children : [part])].map((text) => text.textContent).join(" "))));

test.each(languages)("the drives are asked for with the button only; each row then has its own, and the others the difference with the chosen one, in %s", async (locale, messages) => {
  const t = messages.stays;
  let release: (answer: Response) => void = () => {};
  // A reader compares too.
  const fetchMock = open(three, messages, true, () => new Promise((resolve) => (release = resolve)));
  const [from, to] = [named(t.driveFrom, "Thuis"), named(t.driveTo, hostile)];
  const without = (value: string) => [[[from, value], [to, value]], ...Array(2).fill([[from, value], [to, value], [t.driveDifference, value]])];
  expect(rows(messages).map((row) => within(row).getByRole("group")).map((group) => group.getAttribute("aria-label"))).toEqual(["De Berk", hostile, "Bij oma"].map((name) => named(t.drivesOf, name)));
  expect(compared(messages)).toEqual(without("–"));
  expect(screen.getByText(messages.legs.times.caravan)).toBeTruthy();
  // After those of the buttons that copy an address.
  const status = within(screen.getByRole("region", { name: t.options })).getAllByRole("status").at(-1)!;
  expect(status.textContent).toBe("");
  expect(fetchMock).not.toHaveBeenCalled();

  click(t.compareDrives);
  expect(status.textContent).toBe(t.calculatingDrives);
  expect(compared(messages)).toEqual(without("… …"));
  release(Response.json([drives("13", km(100, 60), km(50, 30)), drives("21", km(1234.5, 725), km(10, 9)), drives("22", km(100, 60), km(20, 25))]));
  await waitFor(() => expect(status.textContent).toBe(t.drivesThere));
  expect(fetchMock.mock.calls.map(([url, init]) => [url, init?.method])).toEqual([["/api/trips/7/stays/3/options/drives", "GET"]]);
  const text = locale === "nl"
    ? [["100,0 km 1 uur 0 min", "50,0 km 30 min"], ["1.234,5 km 12 uur 5 min", "10,0 km 9 min", "+1.094,5 km +10 uur 44 min"], ["100,0 km 1 uur 0 min", "20,0 km 25 min", "−30,0 km −5 min"]]
    : [["100.0 km 1 hr 0 min", "50.0 km 30 min"], ["1,234.5 km 12 hr 5 min", "10.0 km 9 min", "+1,094.5 km +10 hr 44 min"], ["100.0 km 1 hr 0 min", "20.0 km 25 min", "−30.0 km −5 min"]];
  expect(compared(messages).map((lines) => lines.map(([, value]) => value))).toEqual(text);
});

test.each(languages)("a missing drive says why and leaves the difference out; pressed again what is there stays until the new answer, in %s", async (_locale, messages) => {
  const t = messages.stays;
  const answers = [
    [drives("13", km(1, 1), km(1, 1)), drives("21", { status: "no_route" }, km(1, 1)), drives("22", km(1, 1), { status: "unavailable" })],
    [drives("13", km(1, 1), km(1, 1)), drives("21", { status: "no_route" }, km(1, 1)), drives("22", km(1, 1), km(1, 1))],
  ];
  open(three, messages, false, async () => Response.json(answers.shift()));
  click(t.compareDrives);
  await screen.findByText(t.someDrivesUnavailable);
  const values = () => compared(messages).map((lines) => lines.map(([, value]) => value));
  const one = values()[0]![0]!;
  expect(values()).toEqual([[one, one], [messages.legs.noRoute, one, "–"], [one, messages.legs.unavailable, "–"]]);
  click(t.compareDrives);
  expect(screen.queryByText(t.someDrivesUnavailable)).toBeNull();
  expect(values()[2]).toEqual([one, messages.legs.unavailable, "–"]);
  await screen.findByText(t.drivesThere);
  expect(values()[2]!.slice(0, 2)).toEqual([one, one]);
});

test.each(languages)("why the drives cannot be had is said, and the button can be pressed again, in %s", async (_locale, messages) => {
  const answers = [async () => Response.json({ code: "not_authenticated" }, { status: 401 }), async () => new Response("Internal Server Error", { status: 500 })];
  open(three, messages, false, () => answers.shift()!());
  click(messages.stays.compareDrives);
  await screen.findByText(messages.errors.not_authenticated);
  click(messages.stays.compareDrives);
  await screen.findByText(messages.errors.unknown);
  expect(compared(messages)[0]![0]![1]).toBe("–");
});

test("a side without a step has no line; without a step on either side there is nothing to compare, nor with one option", async () => {
  open(three, en, false, undefined, { before: null, after: thuis });
  expect(compared()[0]!.map(([name]) => name)).toEqual(["To Thuis"]);
  cleanup();
  open(three, en, false, undefined, { before: null, after: null });
  expect(screen.getByText(en.stays.noDrives)).toBeTruthy();
  expect(screen.queryByRole("button", { name: en.stays.compareDrives })).toBeNull();
  expect(rows().flatMap((row) => within(row).queryAllByRole("group"))).toEqual([]);
  expect(screen.getByRole("button", { name: en.stays.addOption })).toBeTruthy();
  cleanup();
  open(withOption(berk));
  expect(screen.queryByRole("button", { name: en.stays.compareDrives })).toBeNull();
});

test("drives that were asked for are not shown for a stay that is changed since", async () => {
  const { chooseHotel } = openUntilHotelIsChosen(async () => Response.json(three.options.map(({ id }) => drives(id, km(1, 1), km(1, 1)))));
  click(en.stays.compareDrives);
  await screen.findByText(en.stays.drivesThere);
  chooseHotel();
  expect(compared()[1]).toEqual([["From Thuis", "–"], [named(en.stays.driveTo, hostile), "–"]]);
  expect(screen.queryByText(en.stays.drivesThere)).toBeNull();
});

test.each(languages)("the options of a stay without dates have their price alone, and nothing about drives; they can be changed as any, in %s", (locale, messages) => {
  const loose: Stay = { ...three, arrivalDate: null, departureDate: null };
  const t = messages.stays;
  for (const readOnly of [false, true]) {
    open(loose, messages, readOnly, undefined, { before: null, after: null });
    const price = [...rows(messages)[1]!.querySelectorAll('[data-block="chip"]')].at(-1)!.textContent;
    expect(price).toBe(locale === "nl" ? "€\u00a0100,00" : "€100.00");
    expect(screen.queryByRole("button", { name: t.compareDrives })).toBeNull();
    expect(screen.queryByText(t.noDrives)).toBeNull();
    expect(screen.queryAllByRole("button", { name: t.addOption })).toHaveLength(readOnly ? 0 : 1);
    // On the maps and in the rows of whoever may edit.
    expect(screen.queryAllByRole("button", { name: named(t.chooseNamed, "Bij oma") })).toHaveLength(readOnly ? 0 : 2);
    // The chosen one has the marker of its type, the others that of an option.
    expect(screen.getAllByRole("region").map((marker) => marker.getAttribute("aria-label")?.trim())).toEqual(expect.arrayContaining(["option-hotel 21", "option-other 22", "camping"]));
    cleanup();
  }
  // With dates but no step around it, it is said why there is nothing to compare.
  open(three, messages, true, undefined, { before: null, after: null });
  expect(screen.getByText(t.noDrives)).toBeTruthy();
});
