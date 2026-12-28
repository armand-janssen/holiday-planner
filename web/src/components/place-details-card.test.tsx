import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { PlaceDetails, Poi } from "@holiday-planner/shared";
import { afterEach, expect, test, vi } from "vitest";
import en from "../../../locales/en.json";
import nl from "../../../locales/nl.json";
import { offersWebsite, PlaceDetailsCard, safeWebsite } from "./place-details-card.tsx";
import { Provider } from "./provider.tsx";

const refresh = vi.fn();
vi.mock("next/navigation", async (original) => ({ ...(await original<typeof import("next/navigation")>()), useRouter: () => ({ refresh }) }));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  vi.restoreAllMocks();
});

const rijksmuseum = { name: "Rijksmuseum", lat: 52.36, lon: 4.8852, osm: { type: "W" as const, id: 29989787 }, address: null, mapsQuery: null };
const museum: Poi = { id: "9", place: rijksmuseum, category: "museum", url: null, notes: "Nachtwacht", source: "search", stayId: "3", day: "2026-07-06", dayOrder: 1 };
const full: PlaceDetails = { description: "national museum in Amsterdam", website: "https://www.rijksmuseum.nl/nl", openingHours: "Mo-Su 09:00-17:00", picture: null };
const none: PlaceDetails = { description: null, website: null, openingHours: null, picture: null };
const credit = {
  author: "Jan & Fotograaf",
  licence: "CC BY-SA 4.0",
  licenceUrl: "https://creativecommons.org/licenses/by-sa/4.0",
  page: "https://commons.wikimedia.org/wiki/File:Rijksmuseum.jpg",
};

function open({ details = full as PlaceDetails | (() => Promise<Response>), poi = museum as Poi | undefined, canEdit = true, messages = en, locale = "en" as "en" | "nl", stay = false, url = null as string | null } = {}) {
  const fetchMock = vi.fn<typeof fetch>(typeof details === "function" ? details : async () => Response.json(details));
  vi.stubGlobal("fetch", fetchMock);
  render(
    <Provider>
      <PlaceDetailsCard tripId="7" of={stay ? { stays: "3", optionId: "21", url } : { pois: "9" }} place={poi?.place ?? rijksmuseum} poi={stay ? undefined : poi} canEdit={canEdit} locale={locale} messages={messages} />
    </Provider>,
  );
  return fetchMock;
}
const card = () => screen.findByRole("region", { name: "About this place" });

test("the card shows the description, the website as a link that opens apart, the opening hours as OpenStreetMap has them, and where they come from", async () => {
  const fetchMock = open();
  const shown = await card();
  expect(shown.textContent).toContain("national museum in Amsterdam");
  expect(shown.textContent).toContain("Opening hours: Mo-Su 09:00-17:00");
  expect(shown.textContent).toContain("From OpenStreetMap and Wikidata");
  const link = screen.getByRole("link", { name: "https://www.rijksmuseum.nl/nl" });
  expect(link.getAttribute("href")).toBe("https://www.rijksmuseum.nl/nl");
  expect(link.getAttribute("target")).toBe("_blank");
  expect(link.getAttribute("rel")).toBe("noopener noreferrer");
  expect(fetchMock.mock.calls.map(([url]) => url)).toEqual(["/api/trips/7/pois/9/details?lang=en"]);
});

test("the details are asked in the UI's language, for a stay at the stay's address, and shown in Dutch", async () => {
  const fetchMock = open({ stay: true, locale: "nl", messages: nl });
  expect((await screen.findByRole("region", { name: "Over deze plek" })).textContent).toContain("Openingstijden: Mo-Su 09:00-17:00");
  expect(fetchMock.mock.calls[0]![0]).toBe("/api/trips/7/stays/3/details?lang=nl&optionId=21");
  expect(screen.getByRole("button", { name: "Gegevens vernieuwen" })).toBeTruthy();
});

test("a place made by a click or coordinates asks nothing and shows nothing", async () => {
  const fetchMock = open({ poi: { ...museum, place: { ...rijksmuseum, osm: null } } });
  await act(async () => {});
  expect(fetchMock).not.toHaveBeenCalled();
  expect(screen.queryByRole("region")).toBeNull();
});

test.each([
  ["no details", async () => Response.json(none)],
  ["a refusal", async () => Response.json({ code: "not_found" }, { status: 404 })],
  ["no answer", async () => { throw new TypeError("network"); }],
])("%s shows no card and no error", async (_what, answer) => {
  const fetchMock = open({ details: answer });
  await waitFor(() => expect(fetchMock).toHaveBeenCalled());
  await act(async () => {});
  expect(screen.queryByRole("region")).toBeNull();
  expect(screen.queryByRole("alert")).toBeNull();
});

test("text from the services is shown as text, never as HTML, and a website that is not http or https is no link", async () => {
  open({ details: { description: "<img src=x onerror=alert(1)>museum", website: "javascript:alert(1)", openingHours: "<b>24/7</b>", picture: null } });
  const shown = await card();
  expect(shown.textContent).toContain("<img src=x onerror=alert(1)>museum");
  expect(shown.textContent).toContain("Opening hours: <b>24/7</b>");
  expect(shown.querySelector("img, b")).toBeNull();
  expect(screen.queryByRole("link")).toBeNull();
  expect(shown.textContent).not.toContain("javascript:");
  expect(screen.queryByRole("button", { name: "Use this website" })).toBeNull();
});

test("only a website the card would show is one to use, and only someone who may edit uses it for a POI whose url differs", () => {
  expect(safeWebsite(full)).toBe("https://www.rijksmuseum.nl/nl");
  for (const website of ["javascript:alert(1)", "www.rijksmuseum.nl", "//rijksmuseum.nl", "data:text/html,x"]) {
    expect(safeWebsite({ ...full, website }), website).toBeNull();
    expect(offersWebsite({ ...full, website }, museum, true), website).toBe(false);
  }
  expect(offersWebsite(full, museum, true)).toBe(true);
  expect(offersWebsite(full, { ...museum, url: "https://www.rijksmuseum.nl/nl" }, true)).toBe(false);
  expect(offersWebsite(full, { ...museum, url: "https://example.com" }, true)).toBe(true);
  expect(offersWebsite(full, museum, false)).toBe(false);
  expect(offersWebsite(full, undefined, true)).toBe(false);
  expect(offersWebsite(none, museum, true)).toBe(false);
});

test("a reader sees the card without the buttons", async () => {
  open({ canEdit: false });
  await card();
  expect(screen.queryByRole("button")).toBeNull();
});

test("using the website saves it as the POI's url through the POI's update, with everything else as it is", async () => {
  const fetchMock = open();
  await card();
  fetchMock.mockImplementation(async () => Response.json({ ...museum, url: full.website }));
  fireEvent.click(screen.getByRole("button", { name: "Use this website" }));
  await waitFor(() => expect(refresh).toHaveBeenCalledTimes(1));
  const [url, init] = fetchMock.mock.calls.at(-1)!;
  expect(url).toBe("/api/trips/7/pois/9");
  expect(init?.method).toBe("PUT");
  expect(JSON.parse(String(init?.body))).toEqual({
    place: rijksmuseum, category: "museum", url: "https://www.rijksmuseum.nl/nl", notes: "Nachtwacht", source: "search", stayId: "3",
  });
});

test("a website that could not be saved says so", async () => {
  const fetchMock = open();
  await card();
  fetchMock.mockImplementation(async () => Response.json({ code: "forbidden" }, { status: 403 }));
  fireEvent.click(screen.getByRole("button", { name: "Use this website" }));
  expect((await screen.findByRole("alert")).textContent).toBe(`The website was not saved. ${en.errors.forbidden}`);
  expect(refresh).not.toHaveBeenCalled();
});

test("refreshing fetches the details anew and shows them", async () => {
  const fetchMock = open();
  await card();
  fetchMock.mockImplementation(async () => Response.json({ ...full, description: "fresh" }));
  fireEvent.click(screen.getByRole("button", { name: "Refresh details" }));
  await waitFor(() => expect(screen.getByRole("region").textContent).toContain("fresh"));
  const [url, init] = fetchMock.mock.calls.at(-1)!;
  expect(url).toBe("/api/trips/7/pois/9/details/refresh?lang=en");
  expect(init?.method).toBe("POST");
  expect(new Headers(init?.headers).get("content-type")).toBe("application/json");
  expect(init?.body).toBe("{}");
  expect(refresh).not.toHaveBeenCalled();
});

test.each([
  ["refused", async () => Response.json({ code: "forbidden" }, { status: 403 }), en.errors.forbidden],
  ["failing", async () => Response.json({ code: "internal_error" }, { status: 500 }), en.errors.unknown],
  ["unanswered", async () => { throw new TypeError("network"); }, en.errors.unknown],
])("a %s refresh says so, and the details shown stay", async (_what, answer, why) => {
  const fetchMock = open();
  await card();
  fetchMock.mockImplementation(answer);
  fireEvent.click(screen.getByRole("button", { name: "Refresh details" }));
  expect((await screen.findByRole("alert")).textContent).toBe(`The details were not refreshed. ${why}`);
  expect(screen.getByRole("region").textContent).toContain("national museum in Amsterdam");
});

test("the picture is shown from the app, with an alt text naming the place, and its credit under it: author, licence and the file's page on Commons", async () => {
  open({ details: { ...full, picture: credit } });
  const shown = await card();
  const picture = screen.getByRole("img", { name: "Picture of Rijksmuseum" });
  expect(picture.getAttribute("src")).toBe("/api/trips/7/pois/9/picture");
  expect(shown.querySelector("figcaption")!.textContent).toBe("Picture: Jan & Fotograaf · CC BY-SA 4.0 · Wikimedia Commons");
  expect(screen.getByRole("link", { name: "CC BY-SA 4.0" }).getAttribute("href")).toBe("https://creativecommons.org/licenses/by-sa/4.0");
  const page = screen.getByRole("link", { name: "Wikimedia Commons" });
  expect(page.getAttribute("href")).toBe("https://commons.wikimedia.org/wiki/File:Rijksmuseum.jpg");
  expect(page.getAttribute("rel")).toBe("noopener noreferrer");
});

test("a stay's picture is asked at the stay's address, its alt text in Dutch", async () => {
  open({ details: { ...none, picture: credit }, stay: true, locale: "nl", messages: nl });
  await screen.findByRole("region", { name: "Over deze plek" });
  expect(screen.getByRole("img", { name: "Foto van Rijksmuseum" }).getAttribute("src")).toBe("/api/trips/7/stays/3/picture?optionId=21&v=0");
});

test("a place with a picture but nothing else shows the card with the picture", async () => {
  open({ details: { ...none, picture: credit } });
  await card();
  expect(screen.getByRole("img", { name: "Picture of Rijksmuseum" })).toBeTruthy();
});

test("a credit's texts are text, never HTML; a licence or page that is no safe address is no link", async () => {
  open({ details: { ...full, picture: { author: "<img src=x onerror=alert(1)>Ann", licence: "<b>PD</b>", licenceUrl: "javascript:alert(1)", page: "https://evil.example/wiki/File:X.jpg" } } });
  const shown = await card();
  expect(shown.querySelector("figcaption")!.textContent).toBe("Picture: <img src=x onerror=alert(1)>Ann · <b>PD</b>");
  expect(shown.querySelectorAll("img")).toHaveLength(1);
  expect(screen.queryByRole("link", { name: "<b>PD</b>" })).toBeNull();
  expect(screen.queryByRole("link", { name: "Wikimedia Commons" })).toBeNull();
});

test("a picture that cannot be loaded is left out, and the card stays; without other details the card goes", async () => {
  open({ details: { ...full, picture: credit } });
  fireEvent.error(await screen.findByRole("img", { name: "Picture of Rijksmuseum" }));
  expect(screen.queryByRole("img")).toBeNull();
  expect((await card()).textContent).toContain("national museum in Amsterdam");
  cleanup();
  open({ details: { ...none, picture: credit } });
  fireEvent.error(await screen.findByRole("img", { name: "Picture of Rijksmuseum" }));
  expect(screen.queryByRole("region")).toBeNull();
});

test("a picture that already failed before it was shown is left out as well, and the card stays", async () => {
  // jsdom gives every picture a naturalWidth of 0: complete then means it failed.
  vi.spyOn(HTMLImageElement.prototype, "complete", "get").mockReturnValue(true);
  open({ details: { ...full, picture: credit } });
  expect((await card()).textContent).toContain("national museum in Amsterdam");
  expect(screen.queryByRole("img")).toBeNull();
});

test("without a picture the card shows no picture and no credit", async () => {
  open();
  const shown = await card();
  expect(shown.querySelector("img, figure")).toBeNull();
});

test("a refresh asks for the picture anew under a new address", async () => {
  const fetchMock = open({ details: { ...full, picture: credit } });
  await screen.findByRole("img", { name: "Picture of Rijksmuseum" });
  fetchMock.mockImplementation(async () => Response.json({ ...full, picture: { ...credit, author: "Someone Else" } }));
  fireEvent.click(screen.getByRole("button", { name: "Refresh details" }));
  await waitFor(() => expect(screen.getByRole("img", { name: "Picture of Rijksmuseum" }).getAttribute("src")).toBe("/api/trips/7/pois/9/picture?v=1"));
  expect((await card()).querySelector("figcaption")!.textContent).toContain("Someone Else");
});

test("the card is a section card named by its title, with the section's icon, and without rows", async () => {
  open();
  const shown = await card();
  expect(shown.dataset.block).toBe("section-card");
  expect(shown.querySelector("h2 svg")).toBeTruthy();
  expect(shown.querySelector('[data-block="row"]')).toBeNull();
});

/** What a stay's card says and sends, in both languages. */
const languages = [["en", en, "Use this website", "Refresh details"], ["nl", nl, "Gebruik deze website", "Gegevens vernieuwen"]] as const;

test.each(languages)("a stay's card offers its website in %s to who may edit, only when the option has another one or none", async (locale, messages, use, renew) => {
  const buttons = async (props: { url?: string | null; canEdit?: boolean }) => {
    cleanup();
    open({ stay: true, locale, messages, ...props } as Parameters<typeof open>[0]);
    await screen.findByRole("region", { name: messages.placeDetails.title });
    return screen.queryAllByRole("button").map((button) => button.textContent || button.getAttribute("aria-label"));
  };
  expect(await buttons({})).toEqual([use, renew]);
  expect(await buttons({ url: "https://example.com" })).toEqual([use, renew]);
  expect(await buttons({ url: full.website })).toEqual([renew]);
  expect(await buttons({ canEdit: false })).toEqual([]);
});

test("using the website of a stay sends only that, to the option the card was shown for, and brings the page up to date", async () => {
  const fetchMock = open({ stay: true });
  await card();
  fireEvent.click(screen.getByRole("button", { name: "Use this website" }));
  await waitFor(() => expect(refresh).toHaveBeenCalledTimes(1));
  const [url, init] = fetchMock.mock.calls.at(-1)!;
  expect([url, init?.method, init?.body]).toEqual(["/api/trips/7/stays/3/options/21/url", "PUT", JSON.stringify({ url: full.website })]);
});

test("refreshing a stay's card asks for the option it was shown for, and shows that option's new picture", async () => {
  const fetchMock = open({ stay: true, details: { ...full, picture: credit } });
  await card();
  fireEvent.click(screen.getByRole("button", { name: "Refresh details" }));
  await waitFor(() => expect(screen.getByRole("img").getAttribute("src")).toBe("/api/trips/7/stays/3/picture?optionId=21&v=1"));
  const [url, init] = fetchMock.mock.calls.at(-1)!;
  expect([url, init?.method, init?.body]).toEqual(["/api/trips/7/stays/3/details/refresh?lang=en", "POST", JSON.stringify({ optionId: "21" })]);
});

test.each(languages)("when the option is gone a stay's card says so in %s, for its website and for a refresh, and stays", async (locale, messages, use, renew) => {
  const fetchMock = open({ stay: true, locale, messages } as Parameters<typeof open>[0]);
  await screen.findByRole("region", { name: messages.placeDetails.title });
  fetchMock.mockImplementation(async () => Response.json({ code: "not_found" }, { status: 404 }));
  for (const [name, action] of [[use, messages.placeDetails.useWebsiteFailed], [renew, messages.placeDetails.refreshFailed]] as const) {
    fireEvent.click(screen.getByRole("button", { name }));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toBe(`${action} ${messages.errors.not_found}`));
  }
  expect(screen.getByRole("region").textContent).toContain("national museum in Amsterdam");
  expect(refresh).not.toHaveBeenCalled();
});
