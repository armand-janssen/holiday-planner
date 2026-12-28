import { expect, type Page } from "@playwright/test";
import en from "../../locales/en.json" with { type: "json" };
import nl from "../../locales/nl.json" with { type: "json" };
import { createTrip, createUser, expectNoSidewaysScroll, logIn, openTab, poiCategories, test } from "../helpers.ts";

test.use({ locale: "en-GB" });

const main = (page: Page) => page.getByRole("main");
const matching = (messages: { matching: string }, count: number, total: number) => messages.matching.replace("{count}", String(count)).replace("{total}", String(total));
/** The names of the stays or POIs that the open tab lists. */
const listed = (page: Page) => main(page).getByRole("link", { name: new RegExp(`^(${en.map.openInGoogleMaps}|${nl.map.openInGoogleMaps}): `) });
const search = (page: Page, messages = en) => ({
  pois: main(page).getByRole("textbox", { name: messages.pois.search, exact: true }),
  stays: main(page).getByRole("textbox", { name: messages.stays.search, exact: true }),
});
/** The button of the menu with this name, also with the number that is chosen. */
const menu = (page: Page, name: string) => main(page).getByRole("button", { name: new RegExp(`^${name}( \\(\\d+\\))?$`) });
const option = (page: Page, name: string) => page.getByRole("menuitemcheckbox", { name, exact: true });
const clear = (page: Page) => main(page).getByRole("button", { name: en.pois.clearFilters, exact: true });

const stayNames = ["Göteborg Camping", "Hotel Maas", "Tromsø Hotel", "Bij Anna", "Camping met een heel lange naam aan het water met-een-woord-dat-nergens-afgebroken-kan-worden", "Fjord"];
const types = ["camping", "hotel", "hotel", "bnb", "camping", "camping"];
const codes = ["museum", "beach", "cafe"] as const;

/** A trip of a new user logged in on `page`, with six stays and twelve POIs: Plek 1 to 12, four at each of the first two stays and four without one. */
async function longTrip(page: Page, request: Parameters<typeof createUser>[0], testInfo: Parameters<typeof createUser>[1]) {
  const user = await createUser(request, testInfo, "filter");
  await logIn(page, user.username, user.password);
  await expect(page).toHaveURL("/");
  const tripUrl = await createTrip(page, "Zomer");
  const add = async (kind: "stays" | "pois", data: object) => {
    const added = await page.request.post(`/api${tripUrl}/${kind}`, { data });
    expect(added.status()).toBe(201);
    return (await added.json()).id as string;
  };
  const day = (number: number) => `2026-07-${String(number).padStart(2, "0")}`;
  const stayIds: string[] = [];
  for (const [index, name] of stayNames.entries())
    stayIds.push(await add("stays", { type: types[index], place: { name, lat: 52 + index / 5, lon: 5 }, arrivalDate: day(4 + index * 2), departureDate: day(6 + index * 2) }));
  for (let index = 0; index < 12; index++)
    await add("pois", {
      category: codes[index % 3],
      url: null,
      notes: index === 7 ? "Crème brûlée" : null,
      source: "coordinates",
      place: { name: `Plek ${index + 1}`, lat: 52 + index / 50, lon: 5.2 },
      stayId: [stayIds[0], stayIds[1], null][Math.floor(index / 4)],
    });
  return { tripUrl, stayIds };
}

test("the POIs are searched and filtered by category and stay together; the filters stay when another tab is opened, one button clears them, and nothing is asked for", async ({ page, request }, testInfo) => {
  const phone = testInfo.project.name === "phone";
  const { tripUrl, stayIds } = await longTrip(page, request, testInfo);
  // The driving times are all the page asks for by itself, once it runs.
  const legs = page.waitForResponse((response) => response.url().endsWith("/legs"));
  await page.goto(`${tripUrl}?tab=pois`);
  await expect(listed(page)).toHaveCount(12);
  await expect(clear(page)).toHaveCount(0);
  await legs;
  const asked: string[] = [];
  page.on("request", (request) => new URL(request.url()).pathname.startsWith("/api/") && asked.push(request.url()));

  // On a phone the filters are at most two lines, a third one with the count comes when they are used, and each is a target for a thumb.
  const height = async () => (await main(page).locator("[data-list-filter]:visible").boundingBox())!.height;
  expect(await height()).toBeLessThanOrEqual(100);
  const stay = main(page).getByLabel(en.pois.stay, { exact: true });
  for (const control of [search(page).pois, menu(page, en.pois.category), stay]) expect((await control.boundingBox())!.height).toBeGreaterThanOrEqual(36);

  await search(page).pois.fill("creme BRULEE");
  await expect(listed(page)).toHaveCount(1);
  await expect(main(page).getByRole("link", { name: "Plek 8", exact: true })).toBeVisible();
  await expect(clear(page)).toBeVisible();
  expect(await height()).toBeLessThanOrEqual(150);
  // Read out too, once the typing stops.
  await expect(main(page).getByRole("status").filter({ hasText: matching(en.pois, 1, 12) })).toHaveCount(1);
  await expectNoSidewaysScroll(page);

  await search(page).pois.fill("plek");
  const button = menu(page, en.pois.category);
  if (phone) {
    await button.tap();
    for (const code of ["museum", "beach"] as const) await option(page, poiCategories[code].en).tap();
    expect((await option(page, poiCategories.beach.en).boundingBox())!.height).toBeGreaterThanOrEqual(36);
    await expectNoSidewaysScroll(page);
    await button.tap();
  } else {
    // By keyboard, from the search field: the menu opens on its first category.
    await page.keyboard.press("Tab");
    await expect(button).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(option(page, poiCategories.museum.en)).toHaveAttribute("data-highlighted", "");
    await page.keyboard.press("Enter");
    await expect(option(page, poiCategories.museum.en)).toBeChecked();
    await page.keyboard.press("ArrowDown");
    await expect(option(page, poiCategories.beach.en)).toHaveAttribute("data-highlighted", "");
    await page.keyboard.press("Enter");
    await expect(option(page, poiCategories.beach.en)).toBeChecked();
    await page.keyboard.press("Escape");
    await expect(button).toBeFocused();
  }
  await expect(page.getByRole("menu")).toHaveCount(0);
  await expect(button).toHaveText(`${en.pois.category} (2)`);
  await expect(listed(page)).toHaveCount(8);
  await stay.selectOption(stayIds[1]!);
  // Of Plek 5 to 8 the second and the fifth of three categories.
  await expect(listed(page)).toHaveCount(3);
  await expect(main(page).getByRole("heading", { level: 2, name: "Hotel Maas" })).toBeVisible();
  await expect(main(page).getByRole("tabpanel").getByRole("heading", { level: 2 })).toHaveCount(1);

  await openTab(page, en.stays.title);
  await expect(listed(page)).toHaveCount(6);
  await openTab(page, en.pois.title);
  await expect(search(page).pois).toHaveValue("plek");
  await expect(listed(page)).toHaveCount(3);

  await search(page).pois.fill("nowhere");
  await expect(main(page).getByText(en.pois.noMatch, { exact: true })).toBeVisible();
  await expect(main(page).getByText(en.pois.empty, { exact: true })).toHaveCount(0);
  await expectNoSidewaysScroll(page);
  await clear(page).click();
  await expect(listed(page)).toHaveCount(12);
  await expect(clear(page)).toHaveCount(0);
  await expect(button).toBeFocused();
  await expect(search(page).pois).toHaveValue("");
  await expect(stay).toHaveValue("");
  expect(asked).toEqual([]);

  // Opening the trip again starts without them.
  await search(page).pois.fill("plek 1");
  await expect(listed(page)).toHaveCount(4);
  await page.reload();
  await expect(listed(page)).toHaveCount(12);
  await expect(search(page).pois).toHaveValue("");
});

test("while selecting, a group's checkbox takes only the rows that show, and what a filter hides stays selected and is assigned too", async ({ page, request }, testInfo) => {
  const { tripUrl, stayIds } = await longTrip(page, request, testInfo);
  await page.goto(`${tripUrl}?tab=pois`);
  const tick = (name: string) => main(page).getByRole("checkbox", { name, exact: true }).locator("..").click();
  const bar = main(page).locator("[data-assign-bar]");
  await main(page).getByRole("button", { name: en.pois.select, exact: true }).click();
  await tick("Plek 5");
  await main(page).getByLabel(en.pois.stay, { exact: true }).selectOption({ label: en.pois.unassigned });
  await expect(listed(page)).toHaveCount(4);
  await search(page).pois.fill("plek 1");
  await expect(listed(page)).toHaveCount(3);
  await tick(en.pois.selectGroup.replace("{group}", en.pois.unassigned));
  await expect(bar).toContainText(en.pois.selectedHidden.replace("{count}", "4").replace("{hidden}", "1"));
  await expectNoSidewaysScroll(page);
  await main(page).getByLabel(en.pois.assignTo).selectOption(stayIds[2]!);
  await main(page).getByRole("button", { name: en.pois.assign, exact: true }).click();
  // Of the POIs without a stay none is left that matches; the message is there all the same.
  await expect(main(page).getByText(en.pois.noMatch, { exact: true })).toBeVisible();
  await expect(main(page).getByRole("status").filter({ hasText: en.pois.assignedPois.replace("{count}", "4").split("{stay}")[0]! })).toBeInViewport();
  const pois = (await (await page.request.get(`/api${tripUrl}/pois`)).json()) as { place: { name: string }; stayId: string | null }[];
  expect(pois.filter(({ stayId }) => stayId === stayIds[2]).map(({ place }) => place.name).sort()).toEqual(["Plek 10", "Plek 11", "Plek 12", "Plek 5"]);
});

test("a reader searches the stays and filters them by type, in Dutch in a Dutch browser; the filters stay when another tab is opened", async ({ page, request, browser }, testInfo) => {
  const { tripUrl } = await longTrip(page, request, testInfo);
  const invite = await page.request.post(`/api${tripUrl}/invites`, { data: { permission: "reader" } });
  expect(invite.status()).toBe(201);
  const reader = await createUser(request, testInfo, "filter-reader");
  const context = await browser.newContext({ ...testInfo.project.use, locale: "nl-NL" });
  const theirs = await context.newPage();
  await logIn(theirs, reader.username, reader.password, nl);
  await expect(theirs).toHaveURL("/");
  expect((await theirs.request.post(`/api/invites/${(await invite.json()).token}/accept`, { data: {} })).status()).toBe(200);
  await theirs.goto(`${tripUrl}?tab=stays`);
  await search(theirs, nl).stays.fill("tromso");
  await expect(listed(theirs)).toHaveCount(1);
  await expect(main(theirs).getByRole("link", { name: "Tromsø Hotel", exact: true })).toBeVisible();
  await search(theirs, nl).stays.fill("");
  await menu(theirs, nl.stays.type).click();
  // Only the types the trip's stays have.
  await expect(theirs.getByRole("menuitemcheckbox")).toHaveText([nl.stays.types.camping, nl.stays.types.hotel, nl.stays.types.bnb]);
  await option(theirs, nl.stays.types.camping).click();
  await expect(listed(theirs)).toHaveCount(3);
  await expect(main(theirs).getByText(matching(nl.stays, 3, 6), { exact: true }).first()).toBeVisible();
  await expectNoSidewaysScroll(theirs);
  // Closing, the menu gives the focus back to its button: only then is there typing in the search field.
  await theirs.keyboard.press("Escape");
  await expect(menu(theirs, nl.stays.type)).toBeFocused();
  // Both filters are still there after a look at another tab.
  await search(theirs, nl).stays.fill("camping");
  await expect(listed(theirs)).toHaveCount(2);
  await openTab(theirs, nl.pois.title);
  await expect(listed(theirs)).toHaveCount(12);
  await openTab(theirs, nl.stays.title);
  await expect(search(theirs, nl).stays).toHaveValue("camping");
  await expect(menu(theirs, nl.stays.type)).toHaveText(`${nl.stays.type} (1)`);
  await expect(listed(theirs)).toHaveCount(2);
  await context.close();
});
