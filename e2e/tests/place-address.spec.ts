import { expect, type Locator, type Page } from "@playwright/test";
import en from "../../locales/en.json" with { type: "json" };
import { createTrip, createUser, expectNoSidewaysScroll, logIn, openTab, test } from "../helpers.ts";

test.use({ locale: "en-GB" });

// The address of a stay and a POI (FR-36), and the link that looks the place up in Google Maps by
// what the search found (FR-35). The link is never followed.

const t = en.places;
const main = (page: Page) => page.getByRole("main");
const heading = (page: Page) => page.getByRole("heading", { level: 1 });
const map = (page: Page) => main(page).getByRole("region", { name: en.map.label });
const field = (page: Page, label: string) => page.getByLabel(label, { exact: true });
const button = (page: Page, name: string) => main(page).getByRole("button", { name, exact: true });
const save = (page: Page) => button(page, t.save).click();

const found = "Museumstraat 1, 1071 XX Amsterdam, Nederland";

/** What the one link to Google Maps of the place `name` in `within` searches for. */
async function expectSearched(within: Locator, name: string, query: string | RegExp) {
  const link = within.getByRole("link", { name: en.map.openPlaceInGoogleMaps.replace("{name}", () => name), exact: true });
  const href = (await link.getAttribute("href"))!;
  expect(href.startsWith("https://www.google.com/maps/search/?api=1&query=")).toBe(true);
  expect(new URL(href).searchParams.get("query")).toEqual(typeof query === "string" ? query : expect.stringMatching(query));
}

async function newTrip(page: Page, ...user: Parameters<typeof createUser>) {
  const { username, password } = await createUser(...user);
  await logIn(page, username, password);
  await expect(page).toHaveURL("/");
  return createTrip(page, "Zomer");
}

async function chooseRijksmuseum(page: Page) {
  await field(page, t.search).fill("rijks");
  await main(page).getByRole("list", { name: t.results }).getByRole("button", { name: /^Rijksmuseum/ }).click();
  await expect(field(page, t.address)).toHaveValue(found);
}

test("a stay chosen from the search opens in Google Maps by its found name and address, whatever the user calls it; its address can be copied; a click on the map replaces both", async ({ page, request, context, browserName }, testInfo) => {
  const tripUrl = await newTrip(page, request, testInfo, "address");
  await page.goto(`${tripUrl}/stays/new`);
  await chooseRijksmuseum(page);
  await field(page, t.name).fill("Our hotel");
  await expectNoSidewaysScroll(page);
  await save(page);
  await expect(page).toHaveURL(`${tripUrl}?tab=stays`);

  const query = `Rijksmuseum, ${found}`;
  await expectSearched(main(page).getByRole("list", { name: en.stays.title, exact: true }), "Our hotel", query);
  await main(page).getByRole("link", { name: "Our hotel", exact: true }).click();
  await expect(heading(page)).toHaveText("Our hotel");
  await expectSearched(main(page), "Our hotel", query);
  await expect(main(page).getByText(found, { exact: true })).toBeVisible();
  await expectNoSidewaysScroll(page);
  await expect(map(page).locator("img.leaflet-tile-loaded").first()).toBeVisible();
  await map(page).getByRole("button", { name: "Our hotel", exact: true }).click();
  await expectSearched(map(page).locator(".leaflet-popup"), "Our hotel", query);

  // Copied with the keyboard, and pasted in a field to see what was copied. WebKit has no such permission to give.
  if (browserName === "chromium") await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await button(page, t.copyAddress).focus();
  await page.keyboard.press("Enter");
  await expect(main(page).getByRole("status").filter({ hasText: t.addressCopied })).toBeVisible();
  await expectNoSidewaysScroll(page);
  await button(page, en.stays.edit).click();
  await field(page, t.search).focus();
  await page.keyboard.press("ControlOrMeta+V");
  await expect(field(page, t.search)).toHaveValue(found);
  await field(page, t.search).fill("");

  // Another address by hand changes nothing about the link, and survives the save.
  await field(page, t.address).fill("Hobbemastraat 19, Amsterdam");
  await save(page);
  await expect(main(page).getByText("Hobbemastraat 19, Amsterdam", { exact: true })).toBeVisible();
  await expectSearched(main(page), "Our hotel", query);

  // Clicked elsewhere on the map: the address there, and the link at the coordinates.
  await button(page, en.stays.edit).click();
  await expect(field(page, t.address)).toHaveValue("Hobbemastraat 19, Amsterdam");
  await expect(map(page).locator("img.leaflet-tile-loaded").first()).toBeVisible();
  // Beside the marker in the middle, near enough for the fake's address lookup on a wide map too.
  const canvas = map(page).locator(".leaflet-container");
  await canvas.scrollIntoViewIfNeeded();
  const { width, height } = (await canvas.boundingBox())!;
  await canvas.click({ position: { x: width / 2 - 70, y: height / 2 } });
  await expect(field(page, t.address)).toHaveValue("Museumstraat, 1071 XX Amsterdam, Nederland");
  await save(page);
  await expect(main(page).getByText("Museumstraat, 1071 XX Amsterdam, Nederland", { exact: true })).toBeVisible();
  await expectSearched(main(page), "Museumstraat, Amsterdam", /^\d+\.\d{5},\d+\.\d{5}$/);
});

test("a POI's link carries its found text whole; its address can be typed and emptied; without a clipboard the button says that copying failed", async ({ page, request }, testInfo) => {
  // A page served without HTTPS has no clipboard.
  await page.addInitScript(() => Object.defineProperty(Navigator.prototype, "clipboard", { get: () => undefined }));
  const tripUrl = await newTrip(page, request, testInfo, "address-poi");
  const query = `Café "Zoë" & 'Zee' #1, Dorpsstraat 1, Köln`;
  const added = await page.request.post(`/api${tripUrl}/pois`, {
    data: { place: { name: "Lunch", lat: 50.94, lon: 6.96, osm: { type: "N", id: 42 }, address: null, mapsQuery: query }, category: "restaurant", source: "search" },
  });
  expect(added.status()).toBe(201);
  await page.goto(tripUrl);
  await openTab(page, en.pois.title);
  await expectSearched(main(page).getByRole("list", { name: en.pois.unassigned, exact: true }), "Lunch", query);

  // Without an address there is nothing to copy.
  await main(page).getByRole("link", { name: "Lunch", exact: true }).click();
  await expect(heading(page)).toHaveText("Lunch");
  await expect(button(page, t.copyAddress)).toHaveCount(0);
  await button(page, en.pois.edit).click();
  await field(page, t.address).fill("Dorpsstraat 1, Köln");
  await save(page);
  await expect(main(page).getByText("Dorpsstraat 1, Köln", { exact: true })).toBeVisible();
  await button(page, t.copyAddress).click();
  await expect(main(page).getByRole("status").filter({ hasText: t.addressNotCopied })).toBeVisible();
  await expectNoSidewaysScroll(page);

  await button(page, en.pois.edit).click();
  await field(page, t.address).fill("");
  await save(page);
  await expect(button(page, en.pois.edit)).toBeVisible();
  await expect(button(page, t.copyAddress)).toHaveCount(0);
  await expectSearched(main(page), "Lunch", query);
});
