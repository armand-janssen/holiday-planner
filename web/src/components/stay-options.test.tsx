import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MAX_OPTIONS, type Stay, type StayOption } from "@holiday-planner/shared";
import { afterEach, expect, test, vi } from "vitest";
import en from "../../../locales/en.json";
import nl from "../../../locales/nl.json";
import { loadPage } from "../navigate.ts";
import { Provider } from "../test/poi-categories.tsx";
import { withOption } from "../test/with-option.ts";
import { StayActions } from "./stay-actions.tsx";

// The options of a stay as its page shows them: the card, the form of one option, and both confirmations.

// The browser's own navigation does not exist in the test environment.
vi.mock("../navigate.ts", () => ({ loadPage: vi.fn() }));
// The app's router does not exist in the test environment either.
vi.mock("next/navigation", async (original) => ({ ...(await original<typeof import("next/navigation")>()), useRouter: () => ({ refresh: vi.fn() }) }));
// The real map needs a browser that draws. This one shows its markers as text.
vi.mock("./place-map.tsx", () => ({ PlaceMap: ({ markers }: { markers: { place: { name: string } }[] }) => <div data-testid="map">{markers.map(({ place }) => place.name).join()}</div> }));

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

function open(stay: Stay, messages: typeof en = en, readOnly = false, answer: () => Promise<Response> = async () => new Response(null, { status: 204 })) {
  const fetchMock = vi.fn<typeof fetch>(answer);
  vi.stubGlobal("fetch", fetchMock);
  const locale = messages === en ? "en" : "nl";
  render(
    <Provider>
      <StayActions tripId="7" stay={stay} pois={[]} tileUrl="http://tiles.test/{z}/{x}/{y}.png" messages={messages} locale={locale} isochroneMaxMinutes={{ "driving-car": 60, "cycling-regular": 60, "foot-walking": 30 }} readOnly={readOnly} />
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
  // Named by their option; all but the chosen one can be removed, and without an address there is none to copy.
  expect(buttons(camping)).toEqual([named(messages.places.copyAddressOf, "De Berk"), named(t.editNamed, "De Berk"), named(t.removeNamed, "De Berk")]);
  expect(buttons(hotel)).toEqual([named(messages.places.copyAddressOf, hostile), named(t.editNamed, hostile)]);
  expect(buttons(other)).toEqual([named(t.editNamed, "Bij oma"), named(t.removeNamed, "Bij oma")]);
  expect(screen.getByRole("button", { name: t.addOption })).toBeTruthy();
});

test.each(languages)("a reader sees the same rows without a button that changes something, in %s", (_locale, messages) => {
  open(three, messages, true);
  expect(rows(messages).map(buttons)).toEqual([[named(messages.places.copyAddressOf, "De Berk")], [named(messages.places.copyAddressOf, hostile)], []]);
  expect(screen.queryByRole("button", { name: messages.stays.addOption })).toBeNull();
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
