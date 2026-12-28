import { cleanup, render, screen, within } from "@testing-library/react";
import { isValidElement, type ReactNode } from "react";
import { afterEach, expect, test, vi } from "vitest";
import en from "../../../../../../../locales/en.json";
import nl from "../../../../../../../locales/nl.json";
import { Provider } from "../../../../../components/provider.tsx";
import { PlaceDetailsCard } from "../../../../../components/place-details-card.tsx";
import { StayActions } from "../../../../../components/stay-actions.tsx";
import { requestUser } from "../../../../../request-locale.ts";
import type { Place, Stay, StayOption } from "@holiday-planner/shared";
import { apiCategories } from "../../../../../test/poi-categories.tsx";
import { withOption } from "../../../../../test/with-option.ts";
import StayPage from "./page.tsx";

// The language, the visitor's role, what is filled in about the stay's chosen option and its other options: set by a test that needs another.
const api = vi.hoisted(() => ({ locale: "en", role: "owner", facts: {}, others: [] as StayOption[], home: null as Place | null, dates: { arrivalDate: "2026-07-04", departureDate: "2026-07-08" } as Pick<Stay, "arrivalDate" | "departureDate"> }));
vi.mock("../../../../../request-locale.ts", () => ({ requestLocale: async () => api.locale, requestUser: vi.fn() }));
// What the API gives a member: the trip, its one stay and no POIs.
vi.mock("../../../../../request-api.ts", () => ({
  requestFromApi: async (path: string) => ({
    data: path.endsWith("/stays")
      ? [withOption({ id: "3", type: "camping" as const, place: { name: "Camping Zon", lat: 1, lon: 2, osm: null, address: "Dorpsstraat 1, Amsterdam", mapsQuery: null }, ...api.dates }, api.facts, api.others)]
      : path.endsWith("/pois") || path.endsWith("/crossings")
        ? []
        : path === "/poi-categories"
          ? apiCategories
          : { id: "7", name: "Zomer", role: api.role, startDate: "2026-07-04", endDate: "2026-07-18", home: api.home, travelMode: "caravan" },
  }),
}));

// The app's router does not exist in the test environment.
vi.mock("next/navigation", async (original) => ({ ...(await original<typeof import("next/navigation")>()), useRouter: () => ({ refresh: vi.fn() }) }));
// The real map needs a browser that draws.
vi.mock("../../../../../components/place-map.tsx", () => ({ PlaceMap: () => null }));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  Object.assign(api, { locale: "en", role: "owner", facts: {}, others: [], home: null, dates: { arrivalDate: "2026-07-04", departureDate: "2026-07-08" } });
});

test("when the API cannot say who the visitor is, the page says so and shows nothing of the trip", async () => {
  vi.mocked(requestUser).mockResolvedValue("unavailable");
  render(<Provider>{await StayPage({ params: Promise.resolve({ id: "7", stayId: "3" }) })}</Provider>);
  expect(screen.getByRole("heading", { name: en.unavailable.title })).toBeTruthy();
  expect(screen.queryByText("Zomer")).toBeNull();
  expect(screen.queryByText("Camping Zon")).toBeNull();
});

/** The props of the first element of `type` in the tree the page gives, without rendering it. */
function propsOf(node: ReactNode, type: unknown): Record<string, unknown> | undefined {
  if (Array.isArray(node)) return node.map((child) => propsOf(child, type)).find(Boolean);
  if (!isValidElement<{ children?: ReactNode }>(node)) return undefined;
  return node.type === type ? (node.props as Record<string, unknown>) : propsOf(node.props.children, type);
}

test("the stay's actions get the trip's dates, which the edit form offers", async () => {
  vi.mocked(requestUser).mockResolvedValue({ name: "An", isochroneMaxMinutes: {} } as never);
  const page = await StayPage({ params: Promise.resolve({ id: "7", stayId: "3" }) });
  expect(propsOf(page, StayActions)?.trip).toEqual({ startDate: "2026-07-04", endDate: "2026-07-18" });
  // And those of its stays and crossings, for the start of one that gets dates.
  expect(propsOf(page, StayActions)).toMatchObject({ stays: [{ arrivalDate: "2026-07-04", departureDate: "2026-07-08" }], crossings: [] });
});

test("the options are compared by the steps around the stay, which here are home, and by the trip's travel mode", async () => {
  vi.mocked(requestUser).mockResolvedValue({ name: "An", isochroneMaxMinutes: {} } as never);
  api.home = { name: "Thuis", lat: 52, lon: 4 };
  const page = await StayPage({ params: Promise.resolve({ id: "7", stayId: "3" }) });
  expect(propsOf(page, StayActions)).toMatchObject({ around: { before: api.home, after: api.home }, travelMode: "caravan" });
});

test("the place card is about the chosen option, whichever that is", async () => {
  vi.mocked(requestUser).mockResolvedValue({ name: "An", isochroneMaxMinutes: {} } as never);
  const card = async () => propsOf(await StayPage({ params: Promise.resolve({ id: "7", stayId: "3" }) }), PlaceDetailsCard);
  expect(await card()).toMatchObject({ of: { stays: "3", optionId: "13", url: null }, place: { name: "Camping Zon" } });
  api.facts = { id: "21", url: "https://example.com" };
  expect(await card()).toMatchObject({ of: { stays: "3", optionId: "21", url: "https://example.com" } });
});

/** The shared block an element is part of (layout.tsx). */
const block = (element: Element) => element.closest("[data-block]")?.getAttribute("data-block");

test("the stay's facts are a section card without rows, under the way back to the trip: its name as the page's title, its type and dates chips", async () => {
  vi.mocked(requestUser).mockResolvedValue({ name: "An", isochroneMaxMinutes: { "driving-car": 60, "cycling-regular": 60, "foot-walking": 30 } } as never);
  vi.stubGlobal("fetch", vi.fn<typeof fetch>(async () => Response.json([])));
  render(<Provider>{await StayPage({ params: Promise.resolve({ id: "7", stayId: "3" }) })}</Provider>);
  const title = screen.getByRole("heading", { level: 1 });
  expect(title.textContent).toBe("Camping Zon");
  const card = title.closest("section")!;
  expect(card.dataset.block).toBe("section-card");
  expect(card.querySelector('[data-block="row"]')).toBeNull();
  // The one way back, first on the page and not in the card.
  const back = screen.getByRole("link", { name: "Zomer" });
  expect(back.getAttribute("href")).toBe("/trips/7?tab=stays");
  expect(screen.getAllByRole("link")[0]).toBe(back);
  expect(card.contains(back)).toBe(false);
  expect([block(within(card).getByText(en.stays.types.camping)), block(within(card).getByText("Jul 4, 2026 – Jul 8, 2026"))]).toEqual(["chip", "chip"]);
  expect(within(card).getByRole("link", { name: "Open in Google Maps: Camping Zon" })).toBeTruthy();
  expect(within(card).getByText("Dorpsstraat 1, Amsterdam")).toBeTruthy();
  expect(within(card).getByRole("button", { name: en.places.copyAddress })).toBeTruthy();
  // One title: every section of the page is titled one step under it.
  expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
});

/** The card with the stay's facts, as a visitor with this role sees it in this language. */
async function factsCard(locale: "nl" | "en", role: string, facts: object) {
  Object.assign(api, { locale, role, facts });
  vi.mocked(requestUser).mockResolvedValue({ name: "An", isochroneMaxMinutes: { "driving-car": 60, "cycling-regular": 60, "foot-walking": 30 } } as never);
  vi.stubGlobal("fetch", vi.fn<typeof fetch>(async () => Response.json([])));
  render(<Provider>{await StayPage({ params: Promise.resolve({ id: "7", stayId: "3" }) })}</Provider>);
  return screen.getByRole("heading", { level: 1 }).closest("section")!;
}
const chips = (card: HTMLElement) => [...card.querySelectorAll('[data-block="chip"]')].map((chip) => chip.textContent);

test.each([
  ["nl", "owner", ["Camping", "4 jul 2026 – 8 jul 2026", "Aangevraagd", "€\u00a01.234,50 (€\u00a0308,63 per nacht)"]],
  ["en", "reader", ["Camping", "Jul 4, 2026 – Jul 8, 2026", "Asked", "€1,234.50 (€308.63 per night)"]],
] as const)("what is filled in about the stay shows, in %s to its %s: availability, price with the price per night, note and website", async (locale, role, texts) => {
  const card = await factsCard(locale, role, { priceCents: 123450, notes: "Pitch 12\n<b>Call</b> first", url: "https://example.com/book", availability: "asked" });
  expect(chips(card)).toEqual(texts);
  // As text, line breaks and all.
  expect(within(card).getByText(/^Pitch 12/).textContent).toBe("Pitch 12\n<b>Call</b> first");
  const link = within(card).getByRole("link", { name: "https://example.com/book" });
  expect([link.getAttribute("href"), link.getAttribute("target"), link.getAttribute("rel")]).toEqual(["https://example.com/book", "_blank", "noopener noreferrer"]);
  // It is not full: nothing to warn about.
  expect(card.querySelector('[data-block="notice"]')).toBeNull();
  expect(screen.queryAllByRole("button", { name: (locale === "nl" ? nl : en).stays.edit })).toHaveLength(role === "reader" ? 0 : 1);
});

test.each([
  ["nl", "4 jul 2026 – 8 jul 2026", "€\u00a00,00 (€\u00a00,00 per nacht)"],
  ["en", "Jul 4, 2026 – Jul 8, 2026", "€0.00 (€0.00 per night)"],
] as const)("a stay without any of it shows its type and dates only, in %s; a price of 0 is a price", async (locale, dates, free) => {
  const card = await factsCard(locale, "reader", {});
  expect(chips(card)).toEqual(["Camping", dates]);
  expect(within(card).getAllByRole("link")).toHaveLength(1);
  expect(card.querySelector('[data-block="notice"]')).toBeNull();
  cleanup();
  expect(chips(await factsCard(locale, "reader", { priceCents: 0 }))).toContain(free);
});

test("a stored address that is not a web address is no link", async () => {
  const card = await factsCard("en", "owner", { url: "javascript:alert(1)" });
  expect(within(card).getAllByRole("link")).toHaveLength(1);
});

test.each([["nl", nl], ["en", en]] as const)("a stay whose place is full says so in words, in %s", async (locale, messages) => {
  const card = await factsCard(locale, "reader", { availability: "full" });
  expect(chips(card)).toContain(messages.stays.availabilities.full);
  expect(card.querySelector('[data-block="notice"]')?.textContent).toBe(messages.stays.chosenFull);
});

const other = (name: string, facts: Partial<StayOption> = {}): StayOption => ({ id: `9${name}`, chosen: false, type: "hotel", place: { name, lat: 3, lon: 4, osm: null, address: null, mapsQuery: null }, priceCents: null, notes: null, url: null, availability: null, ...facts });

test.each([["nl", nl], ["en", en]] as const)("with several options what is filled in about the chosen one is in its row, not also with the stay's facts, in %s", async (locale, messages) => {
  api.others = [other("Hotel Maas")];
  const card = await factsCard(locale, "reader", { priceCents: 40000, notes: "Pitch 12", url: "https://example.com/book", availability: "full" });
  expect(chips(card)).toHaveLength(2);
  expect(within(card).queryByText("Pitch 12")).toBeNull();
  // The address, the way to Google Maps and the warning are still about the stay.
  expect(within(card).getByText("Dorpsstraat 1, Amsterdam")).toBeTruthy();
  expect(within(card).getAllByRole("link")).toHaveLength(1);
  expect(card.querySelector('[data-block="notice"]')?.textContent).toBe(messages.stays.chosenFull);
  const row = within(screen.getByRole("list", { name: messages.stays.options })).getAllByRole("listitem")[0]!;
  expect(chips(row)).toEqual([messages.stays.chosen, "Camping", messages.stays.availabilities.full, locale === "nl" ? "€\u00a0400,00 (€\u00a0100,00 per nacht)" : "€400.00 (€100.00 per night)"]);
  expect(within(row).getByText("Pitch 12")).toBeTruthy();
});

test.each([["nl", nl], ["en", en]] as const)("a booked option that is not chosen is said in words, unless the chosen one is booked too, in %s", async (locale, messages) => {
  api.others = [other("Hotel Maas"), other("Hotel Rijn", { availability: "booked" })];
  expect((await factsCard(locale, "reader", { availability: "asked" })).querySelector('[data-block="notice"]')?.textContent).toBe(messages.stays.otherBooked);
  cleanup();
  expect((await factsCard(locale, "reader", { availability: "booked" })).querySelector('[data-block="notice"]')).toBeNull();
});

test("a stay with one option has no card of options", async () => {
  await factsCard("en", "owner", {});
  expect(screen.queryByText(en.stays.options)).toBeNull();
});

test.each([
  ["nl", nl, "owner", ["Camping", "Zonder datum", "Vol", "€\u00a01.234,50"], "Deze plek is vol. Zoek een andere plek."],
  ["en", en, "reader", ["Camping", "Without dates", "Full", "€1,234.50"], "This place is full. Find another place."],
] as const)("a stay without dates says so, with its price alone and no word about nights; it has the place card and the POIs, and no card for days (%s, %s)", async (locale, messages, role, texts, notice) => {
  api.dates = { arrivalDate: null, departureDate: null };
  api.home = { name: "Thuis", lat: 52, lon: 4 };
  const card = await factsCard(locale, role, { priceCents: 123450, availability: "full" });
  expect(chips(card)).toEqual(texts);
  expect(card.querySelector('[data-block="notice"]')?.textContent).toBe(notice);
  const titles = screen.getAllByRole("heading", { level: 2 }).map((heading) => heading.textContent);
  expect(titles).toContain(messages.pois.title);
  expect(titles).not.toContain(messages.days.title);
  expect(titles).toContain(messages.reachability.title);
  // Travel times are not asked for.
  expect(vi.mocked(fetch).mock.calls.filter(([url]) => String(url).includes("travel-times"))).toEqual([]);
  const page = await StayPage({ params: Promise.resolve({ id: "7", stayId: "3" }) });
  expect(propsOf(page, StayActions)?.around).toEqual({ before: null, after: null });
  expect(propsOf(page, PlaceDetailsCard)).toMatchObject({ of: { stays: "3" }, place: { name: "Camping Zon" } });
});
