import { expect, type Locator, type Page } from "@playwright/test";
import en from "../../locales/en.json" with { type: "json" };
import { createTrip, createUser, expectNoSidewaysScroll, logIn, openTab, test } from "../helpers.ts";

test.use({ locale: "en-GB" });

const main = (page: Page) => page.getByRole("main");
const home = { name: "Thuis", lat: 52.08, lon: 4.3 };
const stay = (name: string, lat: number, arrivalDate: string, departureDate: string) => ({ type: "camping", place: { name, lat, lon: 4.8852 }, arrivalDate, departureDate });
const museum = { place: { name: "Rijksmuseum", lat: 52.36, lon: 4.9 }, category: "museum", url: null, notes: null, source: "coordinates", stayId: null };

/** Where every shared block of the page is, from the top of the page; the chips of the legs left out, as their numbers arrive in them. */
const blocks = (page: Page) =>
  page.evaluate(() =>
    [...document.querySelectorAll("main [data-block]")]
      .filter((element) => !(element.getAttribute("data-block") === "chip" && element.closest("ol")))
      .filter((element) => element.getBoundingClientRect().height > 0)
      .map((element) => {
        const box = element.getBoundingClientRect();
        return { block: element.getAttribute("data-block"), top: Math.round(box.top + window.scrollY), height: Math.round(box.height) };
      }),
  );

/** Where a part of the page is; it must be on the page. */
async function box(part: Locator) {
  const found = await part.boundingBox();
  expect(found).not.toBeNull();
  return found as NonNullable<typeof found>;
}

/** The leg between the two stays: its height, on how many lines its name is, and whether its chips are on a line of their own under the name. */
async function legRow(page: Page) {
  const row = main(page).getByRole("list", { name: en.legs.title }).getByRole("listitem").nth(1);
  const name = row.getByText(en.legs.leg.replace("{from}", "Camping De Duinen").replace("{to}", "Hotel Het Veer"), { exact: true });
  const [rowBox, nameBox, chipBox] = [await box(row), await box(name), await box(row.locator('[data-block="chip"]').first())];
  const lineHeight = await name.evaluate((element) => parseFloat(getComputedStyle(element).lineHeight));
  return {
    height: Math.round(rowBox.height),
    nameLines: Math.round(nameBox.height / lineHeight),
    chipsUnderName: Math.round(chipBox.y) >= Math.round(nameBox.y + nameBox.height),
  };
}

for (const theme of ["default", "forest"] as const) {
  test(`in the ${theme} theme the trip page is made of section cards; nothing moves when the legs arrive, and the page keeps its room for the map`, async ({ page, request }, testInfo) => {
    const user = await createUser(request, testInfo, "blocks");
    await logIn(page, user.username, user.password);
    await expect(page).toHaveURL("/");
    expect((await page.request.put("/api/auth/me", { data: { theme } })).status()).toBe(200);
    const tripUrl = await createTrip(page, "Zomer");
    expect((await page.request.put(`/api${tripUrl}/home`, { data: home })).status()).toBe(200);
    for (const each of [stay("Camping De Duinen", 52.36, "2026-07-05", "2026-07-08"), stay("Hotel Het Veer", 52.2, "2026-07-08", "2026-07-12")])
      expect((await page.request.post(`/api${tripUrl}/stays`, { data: each })).status()).toBe(201);
    expect((await page.request.post(`/api${tripUrl}/pois`, { data: museum })).status()).toBe(201);

    // The legs are held back until the page has been measured without them.
    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    await page.route("**/api/trips/*/legs", async (route) => {
      await held;
      await route.continue();
    });
    // The route tool and the legs are on the Route tab (FR-80).
    await page.goto(`${tripUrl}?tab=route`);
    await expect(main(page).getByRole("status")).toHaveText(en.legs.loading);
    // The header, home, the route tool and the legs are cards; the dates and the travel mode are chips.
    expect(await main(page).locator('section[data-block="section-card"]:visible').count()).toBe(4);
    await expect(main(page).locator('[data-block="chip"]').filter({ hasText: `${en.trips.travelMode}: ${en.trips.travelModes.car}` })).toBeVisible();
    const before = await blocks(page);
    const longLeg = await legRow(page);
    release();
    // The Route tab's: the hidden Timeline tab has a summary line too.
    await expect(main(page).locator('[data-block="summary"]:visible')).toHaveText(new RegExp(`^${en.legs.total.replace("{distance}", "[\\d.]+ km")}$`));
    expect(await blocks(page)).toEqual(before);
    // The leg with the longest name: no higher than before its numbers came.
    const leg = await legRow(page);
    expect(leg.height).toBeLessThanOrEqual(longLeg.height);
    if (testInfo.project.name === "phone") {
      // On a phone the numbers have a line of their own under the name, before and after they arrive, so the name has the row's width.
      expect([longLeg.chipsUnderName, leg.chipsUnderName]).toEqual([true, true]);
      expect(leg.nameLines).toBe(1);
    } else expect(leg.nameLines).toBeLessThanOrEqual(2);

    // On a phone the whole map is on the first screen; on a wide screen the page does not scroll.
    const map = (await main(page).getByRole("region", { name: en.map.label }).boundingBox())!;
    const { scrollHeight, clientHeight } = await page.evaluate(() => ({ scrollHeight: document.documentElement.scrollHeight, clientHeight: document.documentElement.clientHeight }));
    if (testInfo.project.name === "phone") {
      expect(map.height).toBeGreaterThanOrEqual(320);
      expect(map.y + map.height).toBeLessThanOrEqual(clientHeight);
    } else expect(scrollHeight).toBeLessThanOrEqual(clientHeight);
    await expectNoSidewaysScroll(page);

    // Every tab holds section cards only.
    for (const tab of [en.timeline.title, en.stays.title, en.pois.title, en.sharing.title]) {
      await openTab(page, tab);
      const panel = main(page).getByRole("tabpanel", { name: tab, exact: true });
      const parts = await panel.evaluate((element) => [...element.firstElementChild!.children].map((part) => part.getAttribute("data-block")));
      expect(parts.length).toBeGreaterThan(0);
      expect(parts.every((part) => part === "section-card")).toBe(true);
      await expectNoSidewaysScroll(page);
    }
  });
}

/** Where every section of the page and its map are, from the top of the page, in the page's order. */
const sections = (page: Page) =>
  page.evaluate(() =>
    [...document.querySelectorAll('main section, main [role="region"]')]
      .filter((element) => element.getBoundingClientRect().height > 0)
      .map((element) => {
        const box = element.getBoundingClientRect();
        return { name: element.getAttribute("aria-label") ?? element.querySelector("h1, h2")?.textContent ?? "", top: Math.round(box.top + window.scrollY), height: Math.round(box.height) };
      }),
  );

// The fake's Rijksmuseum, which its Nominatim and Wikidata know all about: its place card has details to fetch.
const rijksmuseum = { name: "Rijksmuseum", lat: 52.36, lon: 4.8852, osm: { type: "W", id: 29989787 } };

/** Holds back every request to `pattern` until the returned function is called. */
async function holdBack(page: Page, pattern: string) {
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route(pattern, async (route) => {
    await held;
    await route.continue();
  });
  return release;
}

for (const [kind, of] of [["stay", "stays"], ["POI", "pois"]] as const) {
  test(`on a ${kind}'s page nothing moves when its place details${kind === "stay" ? " and travel times" : ""} arrive: the place card comes last`, async ({ page, request }, testInfo) => {
    const user = await createUser(request, testInfo, "blocks");
    await logIn(page, user.username, user.password);
    await expect(page).toHaveURL("/");
    const tripUrl = await createTrip(page, "Zomer");
    const stayAnswer = await page.request.post(`/api${tripUrl}/stays`, {
      data: { type: "hotel", place: kind === "stay" ? rijksmuseum : { name: "Hotel Het Veer", lat: 52.35, lon: 4.88 }, arrivalDate: "2026-07-05", departureDate: "2026-07-08" },
    });
    expect(stayAnswer.status()).toBe(201);
    const stayId = (await stayAnswer.json()).id;
    const poiAnswer = await page.request.post(`/api${tripUrl}/pois`, { data: { ...museum, place: kind === "POI" ? rijksmuseum : museum.place, stayId } });
    expect(poiAnswer.status()).toBe(201);
    const id = kind === "stay" ? stayId : (await poiAnswer.json()).id;

    const releaseDetails = await holdBack(page, `**/api/trips/*/${of}/*/details*`);
    const releaseTimes = await holdBack(page, "**/api/trips/*/stays/*/travel-times");
    await page.goto(`${tripUrl}/${of}/${id}`);
    await expect(main(page).getByRole("region", { name: en.map.label })).toBeVisible();
    if (kind === "stay") await expect(main(page).getByRole("list", { name: en.pois.title })).toHaveAttribute("aria-busy", "true");
    await expect(main(page).getByRole("region", { name: en.placeDetails.title })).toHaveCount(0);
    const before = await sections(page);
    releaseDetails();
    releaseTimes();
    await expect(main(page).getByRole("region", { name: en.placeDetails.title })).toBeVisible();
    if (kind === "stay") await expect(main(page).getByRole("list", { name: en.pois.title })).toHaveAttribute("aria-busy", "false");
    // The sections that were there are where they were; the place card came after them.
    const after = await sections(page);
    expect(after.slice(0, before.length)).toEqual(before);
    expect(after.slice(before.length).map((section) => section.name)).toContain(en.placeDetails.title);
    await expectNoSidewaysScroll(page);
  });
}
