import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { Poi, Stay } from "@holiday-planner/shared";
import { afterEach, expect, test, vi } from "vitest";
import en from "../../../locales/en.json";
import nl from "../../../locales/nl.json";
import type { Locale } from "../messages.ts";
import { Provider } from "../test/poi-categories.tsx";
import { withOption } from "../test/with-option.ts";
import { TripPois } from "./trip-pois.tsx";

const refresh = vi.hoisted(() => vi.fn());
// The app's router does not exist in the test environment.
vi.mock("next/navigation", async (original) => ({ ...(await original<typeof import("next/navigation")>()), useRouter: () => ({ refresh }) }));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

const place = (name: string, lon: number) => ({ name, lat: 52.36, lon, osm: null, address: null, mapsQuery: null });
const poi = (id: string, name: string, stayId: string | null, day: string | null = null, dayOrder: number | null = null): Poi => ({
  id,
  place: place(name, 4.8852),
  category: "museum",
  url: null,
  notes: null,
  source: "search",
  stayId,
  day,
  dayOrder,
});
const berk: Stay = withOption({ id: "3", type: "camping", place: place("De Berk", 4.9), arrivalDate: "2026-07-05", departureDate: "2026-07-08" });
const maas: Stay = withOption({ id: "2", type: "hotel", place: place("Maas", 5.1), arrivalDate: "2026-07-10", departureDate: "2026-07-12" });
type Options = { readOnly?: boolean; stays?: Stay[]; locale?: Locale };
const tab = (pois: Poi[], { readOnly = false, stays = [berk, maas], locale = "en" }: Options = {}) => (
  <Provider locale={locale}>
    <TripPois tripId="7" pois={pois} stays={stays} readOnly={readOnly} locale={locale} showOnMap={{ en, nl }[locale].timeline.showOnMap} messages={{ en, nl }[locale]} />
  </Provider>
);
const show = (pois: Poi[], options?: Options) => render(tab(pois, options));
/** The rows of a list, without the items of the lists in them. */
const rows = (list: HTMLElement) => within(list).getAllByRole("listitem").filter((item) => item.parentElement === list);
/** The shared block an element is part of (layout.tsx). */
const block = (element: Element) => element.closest("[data-block]")?.getAttribute("data-block");

test.each([
  ["en", "Jul 5, 2026 – Jul 8, 2026", "Jul 10, 2026 – Jul 12, 2026", "Not assigned to a stay"],
  ["nl", "5 jul 2026 – 8 jul 2026", "10 jul 2026 – 12 jul 2026", "Niet toegewezen aan een verblijf"],
] as const)("all POIs are listed per stay in date order, then those without a stay; each group a heading and a named list (%s)", (locale, berkDates, maasDates, unassigned) => {
  show([poi("5", "Rijks", null), poi("6", "Brug", "2"), poi("7", "Strand", "3")], { locale });
  expect(screen.getAllByRole("heading", { level: 2 }).map((heading) => heading.textContent)).toEqual(["De Berk", "Maas", unassigned]);
  // The stay's name leads to its page; its dates are beside it, and in the list's name, which tells two stays at one place apart.
  expect(screen.getByRole("link", { name: "De Berk" }).getAttribute("href")).toBe("/trips/7/stays/3");
  expect(screen.getByRole("link", { name: "Maas" }).getAttribute("href")).toBe("/trips/7/stays/2");
  for (const dates of [berkDates, maasDates]) expect(block(screen.getByText(dates))).toBe("chip");
  const names = [`De Berk (${berkDates})`, `Maas (${maasDates})`, unassigned];
  expect(names.map((name) => rows(screen.getByRole("list", { name })).map((row) => within(row).getAllByRole("link")[0]!.textContent))).toEqual([["Strand"], ["Brug"], ["Rijks"]]);
});

test("a stay without POIs has no group, and without unassigned POIs there is no group for them", () => {
  show([poi("6", "Brug", "2")]);
  expect(screen.getAllByRole("heading").map((heading) => heading.textContent)).toEqual(["Maas"]);
  expect(screen.getAllByRole("list")).toHaveLength(1);
});

test("the day of a POI is in the language of the UI", () => {
  show([poi("1", "Strand", "3", "2026-07-06", 0)], { locale: "nl" });
  expect(block(screen.getByText("6 jul 2026"))).toBe("chip");
});

test.each([
  ["en", "Distances are in a straight line; by road it is further.", "Not assigned to a stay"],
  ["nl", "Afstanden zijn hemelsbreed; over de weg is het verder.", "Niet toegewezen aan een verblijf"],
] as const)("one line before the POIs without a stay says that their distances are in a straight line, only when there are distances (%s)", (locale, line, unassigned) => {
  show([poi("5", "Rijks", null), poi("6", "Strand", "3"), poi("7", "Brug", null)], { locale });
  expect(screen.getByText(line).compareDocumentPosition(screen.getByRole("list", { name: unassigned }))).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  cleanup();
  // A trip without stays has no distances, and neither has a POI with a stay.
  show([poi("5", "Rijks", null)], { locale, stays: [] });
  expect(screen.queryByText(line)).toBeNull();
  cleanup();
  show([poi("6", "Strand", "3")], { locale });
  expect(screen.queryByText(line)).toBeNull();
});

test("the POIs of a stay are by day in the day's order, each with its day, then those without a day", () => {
  show([poi("1", "No day", "3"), poi("2", "Second", "3", "2026-07-06", 1), poi("3", "First", "3", "2026-07-06", 0), poi("4", "Day before", "3", "2026-07-05", 4)]);
  expect(rows(screen.getByRole("list", { name: /^De Berk/ })).map((row) => row.textContent)).toEqual([
    "Day beforeMuseumJul 5, 2026",
    "FirstMuseumJul 6, 2026",
    "SecondMuseumJul 6, 2026",
    "No dayMuseum",
  ]);
  expect(screen.getAllByText("Jul 6, 2026").map(block)).toEqual(["chip", "chip"]);
});

test("each POI is the shared row with its category and its link to Google Maps; only one without a stay has its distance to every stay", () => {
  show([poi("5", "Rijks", null), poi("6", "Strand", "3")]);
  for (const [list, name, id] of [["Not assigned to a stay", "Rijks", "5"], [/^De Berk/, "Strand", "6"]] as const) {
    const [row] = rows(screen.getByRole("list", { name: list }));
    expect(row!.dataset.block).toBe("row");
    expect(row!.firstElementChild!.querySelector("svg")).toBeTruthy();
    expect(block(within(row!).getByText("Museum"))).toBe("chip");
    expect(within(row!).getByRole("link", { name }).getAttribute("href")).toBe(`/trips/7/pois/${id}`);
    expect(within(row!).getByRole("link", { name: `Open in Google Maps: ${name}` })).toBeTruthy();
    expect(within(row!).queryAllByRole("listitem").map((item) => item.textContent)).toEqual(
      id === "5" ? [expect.stringMatching(/^De Berk: [0-9.]+ km$/), expect.stringMatching(/^Maas: [0-9.]+ km$/)] : [],
    );
  }
});

test("without POIs there is the shared empty state; a reader is offered nothing to add", () => {
  show([]);
  expect(block(screen.getByText(en.pois.empty))).toBe("empty");
  // The tab names the card, which has no title of its own.
  expect(screen.queryByRole("heading")).toBeNull();
  expect(screen.getByRole("link", { name: en.pois.addFirst })).toBeTruthy();
  cleanup();
  show([], { readOnly: true });
  expect(block(screen.getByText(en.pois.empty))).toBe("empty");
  expect(screen.queryByRole("link")).toBeNull();
  cleanup();
  show([poi("6", "Strand", "3")]);
  expect(screen.getByRole("link", { name: en.pois.add }).getAttribute("href")).toBe("/trips/7/pois/new");
  cleanup();
  show([poi("6", "Strand", "3")], { readOnly: true });
  expect(screen.queryByRole("link", { name: /Add/ })).toBeNull();
});

// Selecting several (FR-12). `$&` would be replaced by a careless text substitution.
const bridge = poi("6", "Brug $&", "2");
// jsdom has no layout, so no scrolling either.
const scrolledTo = vi.fn<(element: Element) => void>();
Element.prototype.scrollIntoView = function (this: Element) {
  scrolledTo(this);
};
const several = [poi("5", "Rijks", null), bridge, poi("7", "Strand", "3", "2026-07-06", 1), poi("8", "Molen", "3")];
const atBerk = "De Berk (Jul 5, 2026 – Jul 8, 2026)";
const atMaas = "Maas (Jul 10, 2026 – Jul 12, 2026)";
const press = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
const box = (name: string) => screen.getByRole<HTMLInputElement>("checkbox", { name });
/** Ticks or clears a checkbox, which answers a moment after the click. */
const tick = (input: HTMLElement) => act(async () => void fireEvent.click(input));
const group = (name: string) => box(`Select all: ${name}`);
const state = (input: HTMLInputElement) => (input.indeterminate ? "some" : input.checked ? "all" : "none");
const choice = () => screen.getByRole<HTMLSelectElement>("combobox", { name: "Stay to assign to" });
const choose = (value: string) => fireEvent.change(choice(), { target: { value } });
const assignButton = () => screen.getByRole<HTMLButtonElement>("button", { name: "Assign" });
/** A fetch that answers like this, and what it was asked. */
function answering(answer: () => Promise<Response>) {
  const fetchMock = vi.fn<typeof fetch>(answer);
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}
const noContent = async () => new Response(null, { status: 204 });
const refusal = (body: object, status = 400) => async () => Response.json(body, { status });

test("several POIs can be selected by whoever may change the trip, when it has POIs and a stay", () => {
  for (const [pois, options, offered] of [
    [several, {}, true],
    [several, { readOnly: true }, false],
    [several.slice(0, 1), { stays: [] }, false],
    [[], {}, false],
  ] as const) {
    show([...pois], { ...options, stays: "stays" in options ? [...options.stays] : undefined });
    expect(screen.queryAllByRole("button", { name: "Select" })).toHaveLength(offered ? 1 : 0);
    expect(screen.queryAllByRole("checkbox")).toHaveLength(0);
    cleanup();
  }
});

test("while selecting each POI has a checkbox named after it, and each group one that selects or clears it and shows when a part is selected", async () => {
  show(several);
  press("Select");
  expect(screen.getAllByRole("checkbox").map((input) => input.closest("label")!.textContent)).toEqual([
    `Select all: ${atBerk}`, "Strand", "Molen", `Select all: ${atMaas}`, "Brug $&", "Select all: Not assigned to a stay", "Rijks",
  ]);
  // A keyboard goes on from the first of them, not from the top of the page.
  expect(document.activeElement).toBe(group(atBerk));
  expect(screen.getByText("0 selected")).toBeTruthy();
  // Leaving the page by accident would lose the selection.
  expect(screen.queryByRole("link", { name: "Add POI" })).toBeNull();

  await tick(box("Molen"));
  expect([group(atBerk), group(atMaas)].map(state)).toEqual(["some", "none"]);
  await tick(group(atBerk));
  expect([group(atBerk), box("Strand"), box("Molen"), box("Rijks")].map(state)).toEqual(["all", "all", "all", "none"]);
  expect(screen.getByText("2 selected")).toBeTruthy();
  await tick(box("Rijks"));
  await tick(group(atBerk));
  expect([group(atBerk), box("Strand"), box("Molen"), box("Rijks")].map(state)).toEqual(["none", "none", "none", "all"]);
  expect(screen.getByText("1 selected")).toBeTruthy();
});

test("a tap anywhere on a row selects its POI once, but not one on a link", async () => {
  show(several);
  press("Select");
  const row = box("Strand").closest("li")!;
  fireEvent.click(within(row).getByText("Museum"));
  expect(state(box("Strand"))).toBe("all");
  // On the checkbox's own drawing: the browser clicks the input too, which must not count twice.
  await tick(box("Strand").parentElement!);
  expect(state(box("Strand"))).toBe("none");
  for (const link of within(row).getAllByRole("link")) {
    link.addEventListener("click", (event) => event.preventDefault());
    fireEvent.click(link);
  }
  expect(state(box("Strand"))).toBe("none");
  // Not selecting: a tap on the row does nothing.
  press("Cancel");
  fireEvent.click(screen.getByText("Jul 6, 2026"));
  press("Select");
  expect(screen.getByText("0 selected")).toBeTruthy();
});

test("the bar offers the stays in date order, then no stay; assigning needs a selection and a choice", async () => {
  show(several);
  press("Select");
  expect([...choice().options].map(({ textContent }) => textContent)).toEqual(["Choose a stay", atBerk, atMaas, "Not assigned to a stay"]);
  expect(assignButton().disabled).toBe(true);
  choose("2");
  expect(assignButton().disabled).toBe(true);
  await tick(box("Rijks"));
  expect(assignButton().disabled).toBe(false);
  choose("");
  expect(assignButton().disabled).toBe(true);
});

test("Cancel leaves selecting, forgets the selection and sends nothing", async () => {
  const fetchMock = answering(noContent);
  show(several);
  press("Select");
  await tick(box("Rijks"));
  choose("2");
  press("Cancel");
  expect(screen.queryAllByRole("checkbox")).toHaveLength(0);
  expect(document.activeElement).toBe(screen.getByRole("button", { name: "Select" }));
  expect(scrolledTo).not.toHaveBeenCalled();
  press("Select");
  expect([state(box("Rijks")), choice().value]).toEqual(["none", ""]);
  expect(fetchMock).not.toHaveBeenCalled();
});

test.each([
  ["en", ["Rijks", "Strand"], "2", "2 POIs assigned to Maas (Jul 10, 2026 – Jul 12, 2026)."],
  ["en", ["Rijks"], "2", "1 POI assigned to Maas (Jul 10, 2026 – Jul 12, 2026)."],
  ["en", ["Brug $&", "Strand"], "none", "2 POIs are now not assigned to a stay."],
  ["nl", ["Rijks", "Strand"], "2", "2 POI's toegewezen aan Maas (10 jul 2026 – 12 jul 2026)."],
  ["nl", ["Strand"], "none", "1 POI is nu niet toegewezen aan een verblijf."],
] as const)("assigning sends one request, ends selecting, gets the page's data again and says how many went where (%s, %j to %s)", async (locale, names, stay, message) => {
  const fetchMock = answering(noContent);
  const t = { en, nl }[locale].pois;
  show(several, { locale });
  // There before its text, so a screen reader hears it.
  expect(screen.getByRole("status").textContent).toBe("");
  press(t.select);
  for (const name of names) await tick(box(name));
  fireEvent.change(screen.getByRole("combobox"), { target: { value: stay } });
  press(t.assign);
  await waitFor(() => expect(screen.getByRole("status").textContent).toBe(message));
  expect(fetchMock.mock.calls.map(([address, init]) => [address, init?.method, JSON.parse(String(init?.body))])).toEqual([
    ["/api/trips/7/pois/stay", "PUT", { poiIds: several.filter(({ place }) => (names as readonly string[]).includes(place.name)).map(({ id }) => id), stayId: stay === "none" ? null : stay }],
  ]);
  expect(refresh).toHaveBeenCalledTimes(1);
  expect(screen.queryAllByRole("checkbox")).toHaveLength(0);
  // In sight, also from halfway a long list: the message is beside this button. The focus moves in an effect, which can come after the message.
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("button", { name: t.select })));
  expect(scrolledTo.mock.calls).toEqual([[document.activeElement]]);
  // The next round starts without a selection and without the old message.
  press(t.select);
  expect(screen.getByRole("status").textContent).toBe("");
  expect(screen.getAllByRole<HTMLInputElement>("checkbox").map(state)).not.toContain("all");
});

const unknown = "The POIs were not assigned. Something went wrong. Try again.";
test.each([
  ["a POI that is gone", refusal({ code: "validation_failed", field: "poiIds", reason: "invalid" }), `The POIs were not assigned. ${en.pois.invalid.poiIds}`, 1],
  ["a stay that is gone", refusal({ code: "validation_failed", field: "stayId", reason: "invalid" }), `The POIs were not assigned. ${en.pois.invalid.stayId}`, 1],
  ["too many", refusal({ code: "validation_failed", field: "poiIds", reason: "too_many" }), "The POIs were not assigned. Select at most 1,000 POIs at a time.", 0],
  ["no longer allowed", refusal({ code: "forbidden" }, 403), "The POIs were not assigned. You are not allowed to do this.", 0],
  ["an unknown failure", refusal({ code: "x" }, 500), unknown, 0],
  ["no answer", () => Promise.reject(new TypeError("offline")), unknown, 0],
] as const)("when assigning is refused (%s) a message says so and the selection is kept", async (_why, answer, message, refreshed) => {
  answering(answer);
  show(several);
  press("Select");
  await tick(box("Rijks"));
  choose("2");
  press("Assign");
  expect((await screen.findByRole("alert")).textContent).toBe(message);
  // Ready to try again, once the page's data is there.
  await waitFor(() => expect(assignButton().disabled).toBe(false));
  expect([state(box("Rijks")), choice().value]).toEqual(["all", "2"]);
  expect(screen.getByRole("status").textContent).toBe("");
  // What the page shows was no longer right: it is fetched again.
  expect(refresh).toHaveBeenCalledTimes(refreshed);
});

test("a POI and a stay that are gone from the page's new data are no longer selected or chosen; the rest of the selection is", async () => {
  const fetchMock = answering(noContent);
  const { rerender } = show(several);
  press("Select");
  for (const name of ["Rijks", "Molen"]) await tick(box(name));
  choose("2");
  rerender(tab(several.filter(({ id }) => id !== "8" && id !== "6"), { stays: [berk] }));
  expect(screen.getByText("1 selected")).toBeTruthy();
  expect([state(box("Rijks")), choice().value, assignButton().disabled]).toEqual(["all", "", true]);
  choose("3");
  await act(async () => press("Assign"));
  expect(JSON.parse(String(fetchMock.mock.calls[0]![1]?.body))).toEqual({ poiIds: ["5"], stayId: "3" });
});

// Searching and filtering, from 6 POIs.
/** How many match as it is seen, not the same text for a screen reader a moment later. */
const seen = { ignore: "[role=status]" };
const seven: Poi[] = [
  { ...poi("1", "Göteborg Museum", "3"), notes: "Closed on Monday" },
  { ...poi("2", "Strand", "3"), category: "viewpoint" },
  { ...poi("3", "Fuel stop", "2"), category: "parking" },
  { ...poi("4", "Brug", "2"), category: "viewpoint" },
  { ...poi("5", "Oslo Museum", null), place: { ...place("Oslo Museum", 5), address: "Main street 1" } },
  { ...poi("6", "Loose view", null), category: "viewpoint" },
  // Made after the page asked for the categories: it shows as "Other".
  { ...poi("7", "New kind", null), category: "zoo" },
];
const searchField = () => screen.getByRole<HTMLInputElement>("textbox", { name: "Search POIs" });
const search = (text: string) => fireEvent.change(searchField(), { target: { value: text } });
const stayFilter = () => screen.getByRole<HTMLSelectElement>("combobox", { name: "Stay" });
const byStay = (value: string) => fireEvent.change(stayFilter(), { target: { value } });
const categoryButton = () => screen.getByRole("button", { name: /^Category/ });
/** Ticks or clears categories in their menu, and closes it. */
async function byCategory(...names: string[]) {
  await act(async () => void fireEvent.click(categoryButton()));
  for (const name of names) await act(async () => void fireEvent.click(screen.getByRole("menuitemcheckbox", { name })));
  await act(async () => void fireEvent.click(categoryButton()));
}
const shownPois = () => screen.queryAllByRole("link", { name: /^Open in Google Maps/ }).map((link) => link.getAttribute("aria-label")!.replace("Open in Google Maps: ", ""));
const groups = () => screen.queryAllByRole("heading", { level: 2 }).map(({ textContent }) => textContent);
const clearButton = () => screen.queryByRole("button", { name: "Clear filters" });

test("with fewer than 6 POIs there is nothing to search or filter with; from 6 there is, for a reader too", () => {
  show(seven.slice(0, 5), { readOnly: true });
  expect([screen.queryByRole("textbox"), screen.queryByRole("combobox"), screen.queryByRole("button", { name: /^Category/ })]).toEqual([null, null, null]);
  cleanup();
  show(seven.slice(0, 6), { readOnly: true });
  expect([searchField().value, stayFilter().value, categoryButton().textContent, clearButton()]).toEqual(["", "", "Category", null]);
  expect(shownPois()).toHaveLength(6);
  search("oslo");
  expect(shownPois()).toEqual(["Oslo Museum"]);
});

test("the list shows what matches the search, the categories and the stay together, without the groups that have none", async () => {
  show(seven);
  search("museum");
  expect([groups(), shownPois()]).toEqual([["De Berk", "Not assigned to a stay"], ["Göteborg Museum", "Oslo Museum"]]);
  expect(screen.getByText("2 of 7 POIs", seen)).toBeTruthy();
  search("goteborg monday");
  expect(shownPois()).toEqual(["Göteborg Museum"]);
  search("");
  await byCategory("Viewpoint", "Parking");
  expect(categoryButton().textContent).toBe("Category (2)");
  expect(shownPois()).toEqual(["Strand", "Fuel stop", "Brug", "Loose view"]);
  byStay("2");
  expect([groups(), shownPois()]).toEqual([["Maas"], ["Fuel stop", "Brug"]]);
  byStay("none");
  expect([groups(), shownPois()]).toEqual([["Not assigned to a stay"], ["Loose view"]]);
  search("oslo");
  expect([groups(), shownPois()]).toEqual([[], []]);
  expect(block(screen.getByText("No POIs match your search and filters."))).toBe("empty");
  expect(screen.queryByText(en.pois.empty)).toBeNull();
  expect(screen.getByText("0 of 7 POIs", seen)).toBeTruthy();
});

test("one button clears the search and every filter, and the keyboard goes on from the filters", async () => {
  show(seven);
  search("museum");
  byStay("3");
  await byCategory("Museum");
  expect(shownPois()).toEqual(["Göteborg Museum"]);
  fireEvent.click(clearButton()!);
  expect([searchField().value, stayFilter().value, categoryButton().textContent, clearButton()]).toEqual(["", "", "Category", null]);
  expect(shownPois()).toHaveLength(7);
  expect(screen.queryByText("7 of 7 POIs", seen)).toBeNull();
  expect(document.activeElement).toBe(categoryButton());
});

test("the categories offered are those of the trip's POIs in their own order, the stays all of the trip's; without stays there is no choice of one", async () => {
  show(seven);
  expect([...stayFilter().options].map(({ textContent }) => textContent)).toEqual(["All stays", atBerk, atMaas, "Not assigned to a stay"]);
  await act(async () => void fireEvent.click(categoryButton()));
  expect(screen.getAllByRole("menuitemcheckbox").map(({ textContent }) => textContent)).toEqual(["Museum", "Parking", "Viewpoint", "Other"]);
  await act(async () => void fireEvent.click(screen.getByRole("menuitemcheckbox", { name: "Other" })));
  // The menu stays open for the next one.
  expect(screen.getByRole("menuitemcheckbox", { name: "Other" }).getAttribute("aria-checked")).toBe("true");
  expect(shownPois()).toEqual(["New kind"]);
  cleanup();
  show(seven.map((each) => ({ ...each, stayId: null })), { stays: [] });
  expect(searchField()).toBeTruthy();
  expect(screen.queryByRole("combobox")).toBeNull();
});

test("a disabled category is still a filter for the POIs that have it", async () => {
  render(<Provider disabled="parking">{tab(seven).props.children}</Provider>);
  await byCategory("Parking");
  expect(shownPois()).toEqual(["Fuel stop"]);
});

test("how many match is read out once the typing stops, not at every key", () => {
  vi.useFakeTimers();
  try {
    show(seven);
    const [status] = screen.getAllByRole("status");
    for (const text of ["m", "mu", "museum"]) {
      search(text);
      act(() => void vi.advanceTimersByTime(300));
      expect(status!.textContent).toBe("");
    }
    act(() => void vi.advanceTimersByTime(1000));
    expect(status!.textContent).toBe("2 of 7 POIs");
  } finally {
    vi.useRealTimers();
  }
});

test("a chosen category or stay that is gone from the page's new data no longer filters; under 6 POIs nothing does", async () => {
  const { rerender } = show(seven);
  await byCategory("Parking");
  byStay("2");
  expect(shownPois()).toEqual(["Fuel stop"]);
  const changed = seven.map((each) => ({ ...each, category: each.category === "parking" ? "museum" : each.category, stayId: each.stayId === "2" ? null : each.stayId }));
  rerender(tab(changed, { stays: [berk] }));
  expect([categoryButton().textContent, stayFilter().value, clearButton()]).toEqual(["Category", "", null]);
  expect(shownPois()).toHaveLength(7);
  search("oslo");
  expect(shownPois()).toEqual(["Oslo Museum"]);
  rerender(tab(changed.slice(0, 5), { stays: [berk] }));
  expect(shownPois()).toHaveLength(5);
});

test("while selecting, a group's checkbox is about the rows that show; what a filter hides stays selected, is counted in the bar and is assigned too", async () => {
  const fetchMock = answering(noContent);
  show(seven);
  press("Select");
  await tick(box("Strand"));
  await tick(box("Oslo Museum"));
  expect(screen.getByText("2 selected")).toBeTruthy();
  search("museum");
  expect(screen.getByText("2 selected, 1 hidden")).toBeTruthy();
  // Strand is selected but hidden: of what shows at De Berk nothing is.
  expect([group(atBerk), group("Not assigned to a stay")].map(state)).toEqual(["none", "all"]);
  await tick(group(atBerk));
  expect(screen.getByText("3 selected, 1 hidden")).toBeTruthy();
  await tick(group("Not assigned to a stay"));
  expect(screen.getByText("2 selected, 1 hidden")).toBeTruthy();
  fireEvent.click(clearButton()!);
  expect(["Göteborg Museum", "Strand", "Oslo Museum", "Loose view"].map((name) => state(box(name)))).toEqual(["all", "all", "none", "none"]);
  search("strand");
  choose("2");
  await act(async () => press("Assign"));
  expect(JSON.parse(String(fetchMock.mock.calls[0]![1]?.body))).toEqual({ poiIds: ["1", "2"], stayId: "2" });
  // The filter stays, and so does the button to select more.
  expect(searchField().value).toBe("strand");
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("button", { name: "Select" })));
});

test("selecting starts at the first checkbox that shows, and without a match at the filters", () => {
  show(seven);
  search("brug");
  press("Select");
  expect(document.activeElement).toBe(group(atMaas));
  press("Cancel");
  search("nowhere");
  press("Select");
  expect(document.activeElement).toBe(categoryButton());
});

test("the search and filters are in the language of the UI", () => {
  show(seven, { locale: "nl" });
  fireEvent.change(screen.getByRole("textbox", { name: "POI's zoeken" }), { target: { value: "museum" } });
  expect(screen.getByText("2 van 7 POI's", seen)).toBeTruthy();
  expect(screen.getByRole("button", { name: "Filters wissen" })).toBeTruthy();
});

const loose: Stay = { ...berk, id: "9", place: place("Los", 5.3), arrivalDate: null, departureDate: null };

test.each([
  ["en", "Los (Without dates)", "De Berk (Jul 5, 2026 – Jul 8, 2026)"],
  ["nl", "Los (Zonder datum)", "De Berk (5 jul 2026 – 8 jul 2026)"],
] as const)("a stay without dates is a group after those with dates and before the POIs without a stay, and so in the filter and the assignment; no distance is from it (%s)", (locale, looseName, berkName) => {
  const t = { en, nl }[locale].pois;
  const pois = [poi("5", "Rijks", null), poi("6", "Brug", "9"), ...["a", "b", "c", "d"].map((name) => poi(name, name, "3"))];
  show(pois, { stays: [berk, loose], locale });
  const lists = screen.getAllByRole("list").map((list) => list.getAttribute("aria-label")).filter(Boolean);
  expect(lists).toEqual([berkName, looseName, t.unassigned]);
  const unassigned = within(screen.getByRole("list", { name: t.unassigned }));
  expect(unassigned.queryByText(/Los/)).toBeNull();
  expect(unassigned.getByText(/De Berk/)).toBeTruthy();
  const names = (label: string) => [...screen.getByLabelText<HTMLSelectElement>(label).options].map(({ text }) => text);
  expect(names(t.stay)).toEqual([t.allStays, berkName, looseName, t.unassigned]);
  fireEvent.click(screen.getByRole("button", { name: t.select }));
  expect(names(t.assignTo)).toEqual([t.chooseStay, berkName, looseName, t.unassigned]);
  fireEvent.change(screen.getByLabelText(t.stay), { target: { value: "9" } });
  expect(screen.getAllByRole("list").map((list) => list.getAttribute("aria-label")).filter(Boolean)).toEqual([looseName]);
});

test("with only stays without dates POIs can be assigned to them, by who may edit, and there is no distance to explain", async () => {
  const fetchMock = answering(noContent);
  show([poi("5", "Rijks", null)], { stays: [loose] });
  expect(screen.queryByText(en.pois.straightLine)).toBeNull();
  press(en.pois.select);
  await tick(box("Rijks"));
  fireEvent.change(choice(), { target: { value: "9" } });
  press(en.pois.assign);
  await waitFor(() => expect(screen.getByRole("status").textContent).toBe("1 POI assigned to Los (Without dates)."));
  expect(fetchMock.mock.calls.map(([address, init]) => [address, JSON.parse(String(init?.body))])).toEqual([["/api/trips/7/pois/stay", { poiIds: ["5"], stayId: "9" }]]);
  cleanup();
  show([poi("6", "Brug", "9")], { stays: [loose], readOnly: true });
  expect(rows(screen.getByRole("list", { name: "Los (Without dates)" }))).toHaveLength(1);
  expect(screen.queryByRole("button", { name: en.pois.select })).toBeNull();
});
