import { expect, type Page } from "@playwright/test";
import en from "../../locales/en.json" with { type: "json" };
import nl from "../../locales/nl.json" with { type: "json" };
import { createTrip, createUser, expectNoSidewaysScroll, expectTabsFit, logIn, openTab, test } from "../helpers.ts";

test.use({ locale: "en-GB" });

const main = (page: Page) => page.getByRole("main");
const map = (page: Page) => main(page).getByRole("region", { name: en.map.label });
const tab = (page: Page, name: string) => main(page).getByRole("tab", { name, exact: true });
const tabs = [en.timeline.title, en.route.title, en.stays.title, en.pois.title, en.sharing.title];

/** Logs in a user of the test's own and makes a trip with home, a stay and a POI. Answers the trip's address. */
async function trip(page: Page, request: Parameters<typeof createUser>[0], testInfo: Parameters<typeof createUser>[1]) {
  const user = await createUser(request, testInfo, "tabs");
  await logIn(page, user.username, user.password);
  await expect(page).toHaveURL("/");
  const tripUrl = await createTrip(page, "Zomer");
  expect((await page.request.put(`/api${tripUrl}/home`, { data: { name: "Thuis", lat: 52.08, lon: 4.3 } })).status()).toBe(200);
  const stay = { type: "camping", place: { name: "Camping De Berk", lat: 52.36, lon: 4.8852 }, arrivalDate: "2026-07-05", departureDate: "2026-07-08" };
  expect((await page.request.post(`/api${tripUrl}/stays`, { data: stay })).status()).toBe(201);
  const poi = { place: { name: "Rijksmuseum", lat: 52.36, lon: 4.88 }, category: "museum", source: "search", stayId: null };
  expect((await page.request.post(`/api${tripUrl}/pois`, { data: poi })).status()).toBe(201);
  return tripUrl;
}

test("the trip's page has the map and tabs for the timeline, the route, the stays, the POIs and sharing, moved between with the keyboard, kept in the address", async ({ page, request }, testInfo) => {
  const tripUrl = await trip(page, request, testInfo);
  await page.goto(tripUrl);
  await expect(main(page).getByRole("tablist", { name: en.trips.tabs }).getByRole("tab")).toHaveText(tabs);
  // The trip's own address opens the timeline (FR-80).
  await expect(tab(page, en.timeline.title)).toHaveAttribute("aria-selected", "true");
  await expect(main(page).getByRole("tabpanel")).toHaveCount(1);
  await expect(main(page).getByRole("tabpanel").getByRole("list", { name: en.timeline.label })).toBeVisible();

  // On a phone the map is on top of the tabs; on a wide screen it is on their left, and the page itself does not scroll.
  const shown = (await map(page).boundingBox())!;
  const list = (await main(page).getByRole("tablist").boundingBox())!;
  const { scrollHeight, clientHeight } = await page.evaluate(() => ({ scrollHeight: document.documentElement.scrollHeight, clientHeight: document.documentElement.clientHeight }));
  if (testInfo.project.name === "phone") {
    expect(shown.y + shown.height).toBeLessThanOrEqual(list.y);
  } else {
    expect(shown.x + shown.width).toBeLessThanOrEqual(list.x);
    expect(shown.y + shown.height).toBeLessThanOrEqual(clientHeight);
    expect(scrollHeight).toBeLessThanOrEqual(clientHeight);
  }
  await expectNoSidewaysScroll(page);

  // The arrow keys move from tab to tab, with a visible focus, and the tab under the focus is shown.
  // Not before the page is ready (#40): until then the tabs are disabled, so neither the keyboard nor
  // focus() reaches them, and everything above also holds for the server's HTML alone.
  await expect(tab(page, en.timeline.title)).toBeEnabled();
  await tab(page, en.timeline.title).focus();
  await page.keyboard.press("ArrowRight");
  await expect(tab(page, en.route.title)).toBeFocused();
  await expect(tab(page, en.route.title)).toHaveAttribute("aria-selected", "true");
  await expect(main(page).getByRole("list", { name: en.legs.title })).toBeVisible();
  await expect(main(page).getByRole("list", { name: en.timeline.label })).toBeHidden();
  await expect(page).toHaveURL(`${tripUrl}?tab=route`);
  await page.keyboard.press("ArrowRight");
  await expect(tab(page, en.stays.title)).toBeFocused();
  // The focus ring: a solid line inside the tab, where the tab list's own scrolling cannot cut it off, in
  // the colour of the palette's focus ring (whose contrast themes.test.ts checks), not the tab's own fill.
  const ring = await tab(page, en.stays.title).evaluate((element) => {
    const style = getComputedStyle(element);
    const probe = element.appendChild(document.createElement("span"));
    probe.style.color = "var(--chakra-colors-color-palette-focus-ring)";
    const focusRing = getComputedStyle(probe).color;
    probe.remove();
    return { style: style.outlineStyle, width: style.outlineWidth, offset: style.outlineOffset, color: style.outlineColor, focusRing, fill: style.backgroundColor };
  });
  expect(ring).toMatchObject({ style: "solid", width: "2px", offset: "-2px", color: ring.focusRing });
  expect(ring.color).not.toBe(ring.fill);
  await expect(tab(page, en.stays.title)).toHaveAttribute("aria-selected", "true");
  await expect(main(page).getByRole("list", { name: en.stays.title })).toContainText("Camping De Berk");
  await expect(main(page).getByRole("list", { name: en.legs.title })).toBeHidden();
  await expect(page).toHaveURL(`${tripUrl}?tab=stays`);
  await page.keyboard.press("ArrowRight");
  await expect(tab(page, en.pois.title)).toHaveAttribute("aria-selected", "true");
  await expect(main(page).getByRole("list", { name: en.pois.unassigned })).toContainText("Rijksmuseum");
  await expect(page).toHaveURL(`${tripUrl}?tab=pois`);
  await expectNoSidewaysScroll(page);
  await page.keyboard.press("ArrowLeft");
  await expect(tab(page, en.stays.title)).toHaveAttribute("aria-selected", "true");

  // A reload keeps the tab; the map is still there beside it.
  await page.reload();
  await expect(tab(page, en.stays.title)).toHaveAttribute("aria-selected", "true");
  await expect(main(page).getByRole("list", { name: en.stays.title })).toContainText("Camping De Berk");
  await expect(map(page)).toBeVisible();
  await expect(page).toHaveURL(`${tripUrl}?tab=stays`);

  // The first tab is the trip's own address again; the route has its own.
  await openTab(page, en.timeline.title);
  await expect(page).toHaveURL(tripUrl);
  await expect(main(page).getByRole("list", { name: en.timeline.label })).toBeVisible();
  await openTab(page, en.route.title);
  await expect(page).toHaveURL(`${tripUrl}?tab=route`);
  await expect(main(page).getByRole("list", { name: en.legs.title })).toBeVisible();

  // An address that names no tab this page has opens the first.
  await page.goto(`${tripUrl}?tab=photos`);
  await expect(tab(page, en.timeline.title)).toHaveAttribute("aria-selected", "true");
});

test("a link to a tab opens it from the server's own page, and what was chosen in a tab is kept when another is opened", async ({ page, request, browser }, testInfo) => {
  const tripUrl = await trip(page, request, testInfo);

  // Without scripts the page is the server's alone: it already shows the linked tab, so no other flashes first.
  const serverOnly = await browser.newContext({ javaScriptEnabled: false, storageState: await page.context().storageState() });
  try {
    const plain = await serverOnly.newPage();
    await plain.goto(`${tripUrl}?tab=sharing`);
    await expect(tab(plain, en.sharing.title)).toHaveAttribute("aria-selected", "true");
    await expect(main(plain).getByRole("list", { name: en.sharing.members })).toBeVisible();
    await expect(main(plain).getByRole("list", { name: en.legs.title })).toBeHidden();
  } finally {
    await serverOnly.close();
  }

  await page.goto(`${tripUrl}?tab=sharing`);
  await expect(tab(page, en.sharing.title)).toHaveAttribute("aria-selected", "true");
  await openTab(page, en.route.title);
  const from = main(page).getByLabel(en.route.from, { exact: true });
  await from.selectOption({ label: "Rijksmuseum" });
  await openTab(page, en.stays.title);
  await openTab(page, en.route.title);
  await expect(from.locator("option:checked")).toHaveText("Rijksmuseum");
  await expectNoSidewaysScroll(page);
});

test("after the browser's Back and Forward the tab of the address is shown", async ({ page, request }, testInfo) => {
  const tripUrl = await trip(page, request, testInfo);
  await page.goto(tripUrl);

  // From the Stays tab to a stay, and back.
  await openTab(page, en.stays.title);
  await main(page).getByRole("list", { name: en.stays.title }).getByRole("link", { name: "Camping De Berk", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Camping De Berk");
  await page.goBack();
  await expect(page).toHaveURL(`${tripUrl}?tab=stays`);
  await expect(tab(page, en.stays.title)).toHaveAttribute("aria-selected", "true");
  await expect(main(page).getByRole("list", { name: en.stays.title })).toContainText("Camping De Berk");
  // Forward to the stay, and back once more.
  await page.goForward();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Camping De Berk");
  await page.goBack();
  await expect(tab(page, en.stays.title)).toHaveAttribute("aria-selected", "true");

  // The reverse: from the POIs tab to a POI, back to the POIs, then the Route tab, a link to the POIs tab, and back to the Route.
  await openTab(page, en.pois.title);
  await main(page).getByRole("list", { name: en.pois.unassigned }).getByRole("link", { name: "Rijksmuseum", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Rijksmuseum");
  await page.goBack();
  await expect(page).toHaveURL(`${tripUrl}?tab=pois`);
  await expect(tab(page, en.pois.title)).toHaveAttribute("aria-selected", "true");
  await openTab(page, en.route.title);
  await expect(page).toHaveURL(`${tripUrl}?tab=route`);
  await page.goto(`${tripUrl}?tab=pois`);
  await expect(tab(page, en.pois.title)).toHaveAttribute("aria-selected", "true");
  await page.goBack();
  await expect(page).toHaveURL(`${tripUrl}?tab=route`);
  await expect(tab(page, en.route.title)).toHaveAttribute("aria-selected", "true");
  await expect(main(page).getByRole("list", { name: en.legs.title })).toBeVisible();

  // The same from the first tab, the trip's bare address: back to it shows the first tab.
  await openTab(page, en.timeline.title);
  await expect(page).toHaveURL(tripUrl);
  await page.goto(`${tripUrl}?tab=pois`);
  await expect(tab(page, en.pois.title)).toHaveAttribute("aria-selected", "true");
  await page.goBack();
  await expect(page).toHaveURL(tripUrl);
  await expect(tab(page, en.timeline.title)).toHaveAttribute("aria-selected", "true");
  await expect(main(page).getByRole("list", { name: en.timeline.label })).toBeVisible();
});

// 1024 px is no phone, but there the tabs have only two fifths of the page. From 514 px (a list of 482 px, just over the
// 30rem of trip-workspace.tsx) and at 1280 px the icons are in front of the names.
for (const [language, messages] of Object.entries({ nl, en })) {
  test(`in ${language} no tab scrolls the page sideways and the tabs show their icons and names apart, from a narrow phone to a laptop`, async ({ page, request }, testInfo) => {
    const tripUrl = await trip(page, request, testInfo);
    expect((await page.request.put("/api/auth/me", { data: { language } })).status()).toBe(200);
    await page.goto(tripUrl);
    // The nights without a stay, with both buttons to fill them.
    await expect(main(page).getByRole("link", { name: messages.timeline.addCrossingHere }).first()).toBeVisible();
    for (const name of [messages.timeline.title, messages.route.title, messages.stays.title, messages.pois.title, messages.sharing.title]) {
      await openTab(page, name);
      for (const width of [320, 360, 390, 514, 1024, 1280]) {
        await page.setViewportSize({ width, height: 844 });
        await expect(tab(page, name)).toHaveCSS("flex-direction", width === 514 || width === 1280 ? "row" : "column");
        await expectNoSidewaysScroll(page);
        await expectTabsFit(page);
      }
    }
  });
}
