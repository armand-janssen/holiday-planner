import { expect, type Locator, type Page } from "@playwright/test";
import en from "../../locales/en.json" with { type: "json" };
import nl from "../../locales/nl.json" with { type: "json" };
import { admin, createTrip, createUser, expectNoSidewaysScroll, logIn, test } from "../helpers.ts";

test.use({ locale: "en-GB" });

const main = (page: Page) => page.getByRole("main");
const home = (page: Page, messages = en) => page.getByRole("navigation").getByRole("link", { name: messages.trips.title, exact: true });

/** Within the first screen and as high as a button (36 px), to tap on a phone. */
async function expectToTap(link: Locator) {
  await expect(link).toBeInViewport({ ratio: 1 });
  expect((await link.boundingBox())!.height).toBeGreaterThanOrEqual(36);
}

/** A trip with a stay, a POI and a crossing, made through the API. Answers its address and that of each page below it, with the tab its way back opens. */
async function tripWithPages(page: Page, name: string) {
  const tripUrl = await createTrip(page, name);
  const add = async (part: string, data: object) => {
    const created = await page.request.post(`/api${tripUrl}/${part}`, { data });
    expect(created.status()).toBe(201);
    return `${tripUrl}/${part}/${(await created.json()).id}`;
  };
  const stay = await add("stays", { type: "camping", place: { name: "Camping De Berk", lat: 52.36, lon: 4.8852 }, arrivalDate: "2026-07-05", departureDate: "2026-07-08" });
  const poi = await add("pois", { place: { name: "Rijksmuseum", lat: 52.36, lon: 4.88 }, category: "museum", source: "search", stayId: null });
  const crossing = await add("crossings", { from: { name: "Kiel", lat: 54.3233, lon: 10.1394 }, to: { name: "Göteborg", lat: 57.7089, lon: 11.9746 }, departureDate: "2026-07-08", arrivalDate: "2026-07-09" });
  const below = [
    { url: stay, tab: "stays" },
    { url: `${tripUrl}/stays/new`, tab: "stays" },
    { url: crossing, tab: "stays" },
    { url: `${tripUrl}/crossings/new`, tab: "stays" },
    { url: poi, tab: "pois" },
    { url: `${tripUrl}/pois/new`, tab: "pois" },
  ] as const;
  return { tripUrl, below };
}

test("every page below the trip list starts with the way back to the page above it, also when it is the first page opened", async ({ page, request }, testInfo) => {
  const user = await createUser(request, testInfo, "back");
  await logIn(page, user.username, user.password);
  await expect(page).toHaveURL("/");
  const { tripUrl, below } = await tripWithPages(page, "Zomer");

  for (const { url, tab } of below) {
    // Loaded by its address, as from a link someone sent.
    await page.goto(url);
    const back = main(page).getByRole("link", { name: "Zomer", exact: true });
    await expect(back).toHaveCount(1);
    await expect(main(page).getByRole("link").first()).toHaveAccessibleName("Zomer");
    await expectToTap(back);
    await expectNoSidewaysScroll(page);
    await back.click();
    await expect(page).toHaveURL(`${tripUrl}?tab=${tab}`);
    await expect(main(page).getByRole("tab", { name: en[tab].title, exact: true })).toHaveAttribute("aria-selected", "true");
  }

  for (const url of [tripUrl, "/trips/new"]) {
    await page.goto(url);
    const back = main(page).getByRole("link", { name: en.trips.title, exact: true });
    await expectToTap(back);
    // By keyboard, with a focus that shows.
    await back.focus();
    await expect(back).not.toHaveCSS("outline-style", "none");
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL("/");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(en.trips.title);
  }
});

test("Trips is first in the menu of every page and opens the trip list, where it is the current page", async ({ page, request }, testInfo) => {
  const user = await createUser(request, testInfo, "menu");
  await logIn(page, user.username, user.password);
  await expect(page).toHaveURL("/");
  const { tripUrl, below } = await tripWithPages(page, "Zomer");
  for (const url of [tripUrl, below[0].url, "/trips/new", "/profile", "/credits"]) {
    await page.goto(url);
    await expect(page.getByRole("navigation").getByRole("link").first()).toHaveAccessibleName(en.trips.title);
    await expect(home(page)).not.toHaveAttribute("aria-current");
    await expectToTap(home(page));
    // Without loading the frame again: it follows the page.
    await home(page).click();
    await expect(page).toHaveURL("/");
    await expect(home(page)).toHaveAttribute("aria-current", "page");
  }
});

test("the header of an admin fits in Dutch, with Trips in sight", async ({ browser }) => {
  const context = await browser.newContext({ locale: "nl-NL" });
  try {
    const page = await context.newPage();
    await logIn(page, admin.username, admin.password, nl);
    await expect(page).toHaveURL("/");
    await expectToTap(home(page, nl));
    await expectNoSidewaysScroll(page);
  } finally {
    await context.close();
  }
});

test("the header of a user who is no admin is one line in Dutch, also on a phone with the pin mark in it", async ({ browser, request }, testInfo) => {
  const user = await createUser(request, testInfo, "header");
  const context = await browser.newContext({ locale: "nl-NL" });
  try {
    const page = await context.newPage();
    await logIn(page, user.username, user.password, nl);
    await expect(page).toHaveURL("/");
    await expectToTap(home(page, nl));
    const name = (await page.getByRole("banner").getByRole("link", { name: nl.app.name, exact: true }).boundingBox())!;
    const menu = (await page.getByRole("navigation").boundingBox())!;
    expect(menu.y).toBeLessThan(name.y + name.height);
    expect(menu.height).toBeLessThan(2 * 36);
  } finally {
    await context.close();
  }
});
