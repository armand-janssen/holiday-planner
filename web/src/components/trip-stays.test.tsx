import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { AVAILABILITIES, type Stay, type StayOption } from "@holiday-planner/shared";
import { afterEach, expect, test } from "vitest";
import en from "../../../locales/en.json";
import nl from "../../../locales/nl.json";
import type { Locale } from "../messages.ts";
import { withOption } from "../test/with-option.ts";
import { Provider } from "./provider.tsx";
import { TripStays } from "./trip-stays.tsx";

afterEach(cleanup);

const stay = (id: string, name: string, type: Stay["type"]): Stay => withOption({ id, type, place: { name, lat: 52, lon: 4.5, osm: null, address: null, mapsQuery: null }, arrivalDate: "2026-07-05", departureDate: "2026-07-08" });
const show = (stays: Stay[], readOnly = false, theme: "default" | "beach" = "default", locale: Locale = "en") =>
  render(
    <Provider theme={theme}>
      <TripStays tripId="7" stays={stays} readOnly={readOnly} locale={locale} showOnMap={en.timeline.showOnMap} messages={{ en, nl }[locale]} />
    </Provider>,
  );
/** The shared block an element is part of (layout.tsx). */
const block = (element: Element) => element.closest("[data-block]")?.getAttribute("data-block");

test("the stays are a section card without a title (the tab names it), each the shared row with its type's icon, its type and dates chips", () => {
  show([stay("3", "De Berk", "camping"), stay("4", "Hotel Maas", "hotel")]);
  const list = screen.getByRole("list", { name: "Stays" });
  const card = list.closest("section")!;
  expect(card.dataset.block).toBe("section-card");
  expect(within(card).queryByRole("heading")).toBeNull();
  const rows = within(list).getAllByRole("listitem");
  expect(rows.map((row) => row.textContent)).toEqual(["De BerkCampingJul 5, 2026 – Jul 8, 2026", "Hotel MaasHotelJul 5, 2026 – Jul 8, 2026"]);
  for (const row of rows) {
    expect(row.dataset.block).toBe("row");
    expect(row.firstElementChild!.querySelector("svg")).toBeTruthy();
  }
  expect(within(rows[0]!).getByRole("link", { name: "De Berk" }).getAttribute("href")).toBe("/trips/7/stays/3");
  expect(within(rows[0]!).getByRole("link", { name: "Open in Google Maps: De Berk" })).toBeTruthy();
  expect([block(within(rows[0]!).getByText("Camping")), block(within(rows[0]!).getByText("Jul 5, 2026 – Jul 8, 2026"))]).toEqual(["chip", "chip"]);
  expect(screen.getByRole("link", { name: en.stays.add }).getAttribute("href")).toBe("/trips/7/stays/new");
});

test("a stay's link to Google Maps is its icon alone in a theme whose row actions show their text too (#211)", () => {
  show([stay("3", "De Berk", "camping")], true, "beach");
  expect(screen.getByRole("link", { name: "Open in Google Maps: De Berk" }).textContent).toBe("");
});

test("no stays is the shared empty state, with the first stay to add; a reader is offered nothing to add", () => {
  show([]);
  expect(block(screen.getByText(en.stays.empty))).toBe("empty");
  expect(screen.getByRole("link", { name: en.stays.addFirst })).toBeTruthy();
  cleanup();
  show([], true);
  expect(screen.getByText(en.stays.empty)).toBeTruthy();
  expect(screen.queryByRole("link")).toBeNull();
});

/** How many match as it is seen, not the same text for a screen reader a moment later. */
const seen = { ignore: "[role=status]" };
const six = [stay("1", "De Berk", "camping"), stay("2", "Hotel Maas", "hotel"), stay("3", "Tromsø", "camping"), stay("4", "Bij Anna", "bnb"), stay("5", "Fjord", "hotel"), withOption({ ...stay("6", "Huisje", "camping"), place: { ...stay("6", "Huisje", "camping").place, address: "Maasweg 1" } })];
const names = () => screen.queryAllByRole("listitem").map((row) => within(row).getAllByRole("link")[0]!.textContent);

test("from 6 stays the list can be searched and filtered by type, by a reader too; one button clears both", async () => {
  show(six.slice(0, 5), true);
  expect(screen.queryByRole("textbox")).toBeNull();
  cleanup();
  show(six, true);
  const field = screen.getByRole<HTMLInputElement>("textbox", { name: "Search stays" });
  const type = screen.getByRole("button", { name: /^Type/ });
  expect(screen.queryByRole("combobox")).toBeNull();
  fireEvent.change(field, { target: { value: "maas" } });
  // By name and by address.
  expect(names()).toEqual(["Hotel Maas", "Huisje"]);
  expect(screen.getByText("2 of 6 stays", seen)).toBeTruthy();
  await act(async () => void fireEvent.click(type));
  // Only the types the trip's stays have.
  expect(screen.getAllByRole("menuitemcheckbox").map(({ textContent }) => textContent)).toEqual(["Camping", "Hotel", "B&B"]);
  await act(async () => void fireEvent.click(screen.getByRole("menuitemcheckbox", { name: "B&B" })));
  await act(async () => void fireEvent.click(type));
  expect(names()).toEqual([]);
  expect(block(screen.getByText("No stays match your search and filters."))).toBe("empty");
  expect(screen.queryByText(en.stays.empty)).toBeNull();
  fireEvent.change(field, { target: { value: "" } });
  expect(names()).toEqual(["Bij Anna"]);
  fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));
  expect(names()).toHaveLength(6);
  expect(type.textContent).toBe("Type");
});

const other = (name: string, facts: Partial<StayOption> = {}): StayOption => ({ id: `9${name}`, chosen: false, type: "hotel", place: { name, lat: 3, lon: 4, osm: null, address: null, mapsQuery: null }, priceCents: null, notes: null, url: null, availability: null, ...facts });
/** The chips after the type and the dates. */
const chips = () => [...screen.getByRole("listitem").querySelectorAll('[data-block="chip"]')].slice(2);
const notice = () => screen.queryByRole("listitem")?.querySelector('[data-block="notice"]')?.textContent;

test.each([
  ["en", ["Asked", "Available", "Full", "Booked"], "3 options", "Another option is booked."],
  ["nl", ["Aangevraagd", "Beschikbaar", "Vol", "Geboekt"], "3 opties", "Een andere optie is geboekt."],
] as const)("a stay's row shows in %s, to a reader too, how it stands with its chosen option and how many it has", (locale, texts, number, booked) => {
  const berk = stay("3", "De Berk", "camping");
  for (const [index, availability] of AVAILABILITIES.entries()) {
    show([withOption(berk, { availability })], true, "default", locale);
    expect(chips().map((chip) => chip.textContent)).toEqual([texts[index]]);
    // Full is a warning, by its sign too, and is said once.
    expect(chips()[0]!.querySelectorAll("svg")).toHaveLength(availability === "full" ? 1 : 0);
    expect(notice()).toBeUndefined();
    cleanup();
    show([withOption(berk, { availability }, [other("Maas"), other("Rijn", { availability: "booked" })])], true, "default", locale);
    expect(chips().map((chip) => chip.textContent)).toEqual([texts[index], number]);
    expect(notice()).toBe(availability === "booked" ? undefined : booked);
    cleanup();
  }
  // Nothing filled in; and what another option has is not the stay's.
  show([berk], true, "default", locale);
  expect(chips()).toEqual([]);
  cleanup();
  show([withOption(berk, {}, [other("Maas", { availability: "full" }), other("Rijn")])], true, "default", locale);
  expect(chips().map((chip) => chip.textContent)).toEqual([number]);
  expect(notice()).toBeUndefined();
});

test.each([
  ["en", "also: "],
  ["nl", "ook: "],
] as const)("a stay found only by an option that is not chosen says which, in %s; found by its chosen one it does not", (locale, also) => {
  const field = () => screen.getByRole("textbox");
  show([...six.slice(1), withOption(stay("1", "De Berk", "camping"), {}, [other("Camping $& B", { notes: "Near the lake" }), other("Lakeside")])], true, "default", locale);
  const texts = () => screen.queryAllByRole("listitem").map((row) => within(row).queryByText(new RegExp(`^${also}`))?.textContent);
  expect(texts()).toEqual(Array(6).fill(undefined));
  fireEvent.change(field(), { target: { value: "LAKE" } });
  expect(names()).toEqual(["De Berk"]);
  expect(texts()).toEqual([`${also}Camping $& B`]);
  fireEvent.change(field(), { target: { value: "lakeside" } });
  expect(texts()).toEqual([`${also}Lakeside`]);
  fireEvent.change(field(), { target: { value: "berk" } });
  expect(names()).toEqual(["De Berk"]);
  expect(texts()).toEqual([undefined]);
  fireEvent.change(field(), { target: { value: "berk lakeside" } });
  expect(names()).toEqual([]);
});

const loose = (id: string, name: string, type: Stay["type"]): Stay => ({ ...stay(id, name, type), arrivalDate: null, departureDate: null });
/** What the card shows from top to bottom: the names of its headings and lists, and the stays in each list. */
const groups = () => screen.getAllByRole("list").map((list) => [list.getAttribute("aria-label"), within(list).getAllByRole("listitem").map((row) => within(row).getAllByRole("link")[0]!.textContent)]);

test.each([["en", "Without dates", "Stays", false], ["nl", "Zonder datum", "Verblijven", true]] as const)(
  "stays without dates are a group with a heading under those with dates, in the order they came, with their chips and the button that shows them on the map (%s)",
  (locale, title, all, readOnly) => {
    show([stay("3", "De Berk", "camping"), withOption(loose("9", "Los", "hotel"), { availability: "booked" }), loose("4", "Vrij", "camping")], readOnly, "default", locale);
    expect(groups()).toEqual([[all, ["De Berk"]], [title, ["Los", "Vrij"]]]);
    expect(screen.getAllByRole("heading").map((heading) => heading.textContent)).toEqual([title]);
    const row = within(screen.getByRole("list", { name: title })).getAllByRole("listitem")[0]!;
    expect([...row.querySelectorAll('[data-block="chip"]')].map((chip) => chip.textContent)).toEqual(["Hotel", title, locale === "nl" ? "Geboekt" : "Booked"]);
    expect(within(row).getAllByRole("link")[0]!.getAttribute("href")).toBe("/trips/7/stays/9");
    expect(within(row).getAllByRole("link")).toHaveLength(2);
    expect(within(row).getAllByRole("button")).toHaveLength(1);
    expect(screen.getAllByRole("button")).toHaveLength(3);
    expect(screen.queryByRole("link", { name: { en, nl }[locale].stays.add }) === null).toBe(readOnly);
  },
);

test("with only stays without dates the group is there without \"No stays yet\", and without such stays its heading is not", () => {
  show([loose("9", "Los", "hotel")]);
  expect(groups()).toEqual([["Without dates", ["Los"]]]);
  expect(screen.queryByText(en.stays.empty)).toBeNull();
  expect(screen.getByRole("link", { name: en.stays.add })).toBeTruthy();
  cleanup();
  show([stay("3", "De Berk", "camping")]);
  expect(screen.queryByText("Without dates")).toBeNull();
});

test("the search, the filter and their count are about the stays with and without dates together", async () => {
  // Three of each: only together they are the 6 from which there is a search.
  show([...six.slice(0, 3), loose("7", "Maaszicht", "other"), loose("8", "Los", "other"), loose("9", "Vrij", "camping")]);
  const field = screen.getByRole<HTMLInputElement>("textbox", { name: "Search stays" });
  const search = (value: string) => fireEvent.change(field, { target: { value } });
  search("maas");
  expect(groups()).toEqual([["Stays", ["Hotel Maas"]], ["Without dates", ["Maaszicht"]]]);
  expect(screen.getByText("2 of 6 stays", seen)).toBeTruthy();
  search("berk");
  expect(groups()).toEqual([["Stays", ["De Berk"]]]);
  expect(screen.queryByText("Without dates")).toBeNull();
  search("los");
  expect(groups()).toEqual([["Without dates", ["Los"]]]);
  expect(screen.queryByText(en.stays.noMatch)).toBeNull();
  search("nergens");
  expect(screen.getByText(en.stays.noMatch)).toBeTruthy();
  search("");
  const type = screen.getByRole("button", { name: /^Type/ });
  await act(async () => void fireEvent.click(type));
  // Other is the type of stays without dates only.
  expect(screen.getAllByRole("menuitemcheckbox").map(({ textContent }) => textContent)).toEqual(["Camping", "Hotel", "Other"]);
  await act(async () => void fireEvent.click(screen.getByRole("menuitemcheckbox", { name: "Other" })));
  await act(async () => void fireEvent.click(type));
  expect(groups()).toEqual([["Without dates", ["Maaszicht", "Los"]]]);
});
