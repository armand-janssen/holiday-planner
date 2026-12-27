import { expect, type Page } from "@playwright/test";
import en from "../../locales/en.json" with { type: "json" };
import nl from "../../locales/nl.json" with { type: "json" };
import { createTrip, createUser, expectNoSidewaysScroll, logIn, openTab, poiCategories, test } from "../helpers.ts";

test.use({ locale: "en-GB" });

const t = en.travelTimes;

// Every test has a user of its own.
let user: Awaited<ReturnType<typeof createUser>>;
test.beforeEach(async ({ request }, testInfo) => {
  user = await createUser(request, testInfo, "times");
});

const main = (page: Page) => page.getByRole("main");
const maps = (page: Page) => main(page).getByRole("region", { name: en.map.label });
/** The marker of the place with this name. Leaflet makes a marker a button that is named by its title. */
const marker = (page: Page, name: string) => maps(page).getByRole("button", { name, exact: true });
const popup = (page: Page) => maps(page).locator(".leaflet-popup");
/** The POIs in the stay's list. */
const listed = (page: Page) => main(page).getByRole("list", { name: en.pois.title, exact: true }).locator("> li");
/** The names of the listed POIs, in the order of the list. */
const names = (page: Page) => listed(page).getByRole("link", { name: /^(?!Open in Google Maps)/ });
/** The three lines of travel times of the listed POI with this name. */
const lines = (page: Page, name: string) => listed(page).filter({ has: page.getByRole("link", { name, exact: true }) }).getByRole("listitem");
const line = (mode: keyof typeof t.modes, km: string, time: string) => `${t.modes[mode]}${km} km${time}`;

// The fake OpenRouteService of the test stack: 100 km for every degree, at 90 km/h by car, 18 km/h
// by bike and 4.5 km/h on foot, and twice as long to a place south of the stay.
const berk = { type: "camping", place: { name: "Camping De Berk", lat: 52.36, lon: 4.8852 }, arrivalDate: "2026-07-05", departureDate: "2026-07-08" };
const poi = (name: string, lat: number, stayId: string | null) => ({ place: { name, lat, lon: 4.8852 }, category: "museum", url: null, notes: null, source: "coordinates", stayId });
// 1 km north, 1.5 km south and 2 km north of the stay: the abbey is nearer than the baker, but takes longer.
const molen = [line("driving-car", "1.0", "1 min"), line("cycling-regular", "1.0", "3 min"), line("foot-walking", "1.0", "13 min")];
const abdij = [line("driving-car", "1.5", "2 min"), line("cycling-regular", "1.5", "10 min"), line("foot-walking", "1.5", "40 min")];
const bakker = [line("driving-car", "2.0", "1 min"), line("cycling-regular", "2.0", "7 min"), line("foot-walking", "2.0", "27 min")];

type Added = { id: string };
/** Logs in and makes a trip with the stay De Berk and its three POIs, added in an order that is no order. Answers the addresses and the POIs. */
async function stayWithPois(page: Page) {
  await logIn(page, user.username, user.password);
  await expect(page).toHaveURL("/");
  const tripUrl = await createTrip(page, "Zomer");
  const add = async (kind: "stays" | "pois", body: object) => {
    const added = await page.request.post(`/api${tripUrl}/${kind}`, { data: body });
    expect(added.status()).toBe(201);
    return (await added.json()) as Added;
  };
  const stayId = (await add("stays", berk)).id;
  const ids = {
    bakker: (await add("pois", poi("Bakker", 52.38, stayId))).id,
    molen: (await add("pois", poi("Molen", 52.37, stayId))).id,
    abdij: (await add("pois", poi("Abdij", 52.345, stayId))).id,
  };
  return { tripUrl, stayUrl: `${tripUrl}/stays/${stayId}`, stayId, ids, add };
}

test("a stay lists its POIs with distance and travel time by car, by bike and on foot, sorted by distance or travel time for the mode chosen", async ({ page }) => {
  const { tripUrl, stayUrl, stayId, ids } = await stayWithPois(page);
  await page.goto(stayUrl);

  // By car and by distance at first: nearest first.
  await expect(lines(page, "Molen")).toHaveText(molen);
  await expect(lines(page, "Abdij")).toHaveText(abdij);
  await expect(lines(page, "Bakker")).toHaveText(bakker);
  await expect(names(page)).toHaveText(["Molen", "Abdij", "Bakker"]);
  await expect(main(page).getByRole("alert")).toHaveCount(0);
  const mode = page.getByLabel(t.mode, { exact: true });
  const sortBy = page.getByLabel(t.sortBy, { exact: true });
  await expect(mode.locator("option:checked")).toHaveText(t.modes["driving-car"]);
  await expect(sortBy.locator("option:checked")).toHaveText(t.sorts.distance);
  await expect(mode.locator("option")).toHaveText(Object.values(t.modes));
  // The line of the mode chosen stands out by more than its place.
  await expect(lines(page, "Molen").nth(0)).toHaveAttribute("aria-current", "true");
  await expect(lines(page, "Molen").nth(0)).toHaveCSS("font-weight", "700");
  await expect(lines(page, "Molen").nth(1)).toHaveCSS("font-weight", "400");
  // These travel times are numbers only: no line on the map.
  await expect(maps(page).locator("path.leaflet-interactive")).toHaveCount(0);
  await expectNoSidewaysScroll(page);

  // By travel time the baker comes before the abbey. Both controls take the keyboard.
  await sortBy.focus();
  await expect(sortBy).toBeFocused();
  await sortBy.selectOption({ label: t.sorts.duration });
  await expect(names(page)).toHaveText(["Molen", "Bakker", "Abdij"]);
  await mode.focus();
  await expect(mode).toBeFocused();
  await mode.selectOption({ label: t.modes["foot-walking"] });
  await expect(names(page)).toHaveText(["Molen", "Bakker", "Abdij"]);
  await expect(lines(page, "Molen").nth(2)).toHaveAttribute("aria-current", "true");
  await expect(lines(page, "Molen").nth(0)).not.toHaveAttribute("aria-current", "true");
  await sortBy.selectOption({ label: t.sorts.distance });
  await expect(names(page)).toHaveText(["Molen", "Abdij", "Bakker"]);
  // Every POI still has its three lines.
  await expect(lines(page, "Abdij")).toHaveText(abdij);
  await expectNoSidewaysScroll(page);

  // A POI that is moved has newly calculated travel times: the mill is now 3 km north, the farthest.
  expect((await page.request.put(`/api${tripUrl}/pois/${ids.molen}`, { data: poi("Molen", 52.39, stayId) })).status()).toBe(200);
  await page.reload();
  await expect(lines(page, "Molen")).toHaveText([line("driving-car", "3.0", "2 min"), line("cycling-regular", "3.0", "10 min"), line("foot-walking", "3.0", "40 min")]);
  await expect(names(page)).toHaveText(["Abdij", "Bakker", "Molen"]);
  // And so has every POI of a stay that is moved: 1 km to the south, the abbey is 0.5 km away.
  expect((await page.request.put(`/api${stayUrl}`, { data: { ...berk, place: { ...berk.place, lat: 52.35 } } })).status()).toBe(200);
  await page.reload();
  await expect(lines(page, "Abdij")).toHaveText([line("driving-car", "0.5", "1 min"), line("cycling-regular", "0.5", "3 min"), line("foot-walking", "0.5", "13 min")]);
  await expect(lines(page, "Bakker")).toHaveText([line("driving-car", "3.0", "2 min"), line("cycling-regular", "3.0", "10 min"), line("foot-walking", "3.0", "40 min")]);
  await expect(names(page)).toHaveText(["Abdij", "Bakker", "Molen"]);

  // Over 10 km by car a POI is too far to walk, over 40 km too far to cycle: 25 and 50 km north.
  expect((await page.request.post(`/api${tripUrl}/pois`, { data: poi("Meer", 52.6, stayId) })).status()).toBe(201);
  expect((await page.request.post(`/api${tripUrl}/pois`, { data: poi("Kasteel", 52.85, stayId) })).status()).toBe(201);
  await page.reload();
  await expect(lines(page, "Meer").nth(0)).toHaveText(new RegExp(`^${t.modes["driving-car"]}25.0 km`));
  await expect(lines(page, "Meer").nth(1)).toHaveText(new RegExp(`^${t.modes["cycling-regular"]}25.0 km`));
  await expect(lines(page, "Meer").nth(2)).toHaveText(`${t.modes["foot-walking"]}${t.tooFarToWalk}`);
  await expect(lines(page, "Kasteel").nth(0)).toHaveText(new RegExp(`^${t.modes["driving-car"]}50.0 km`));
  await expect(lines(page, "Kasteel").nth(1)).toHaveText(`${t.modes["cycling-regular"]}${t.tooFarToCycle}`);
  await expect(lines(page, "Kasteel").nth(2)).toHaveText(`${t.modes["foot-walking"]}${t.tooFarToWalk}`);
  await expect(main(page).getByRole("alert")).toHaveCount(0);
  // On foot both come last, by name, after the POIs that have a result.
  await mode.selectOption({ label: t.modes["foot-walking"] });
  await expect(names(page)).toHaveText(["Abdij", "Bakker", "Molen", "Kasteel", "Meer"]);
  await expectNoSidewaysScroll(page);
});

test("the POIs of a stay are listed by name at once, and nothing moves when the travel times arrive or the order changes", async ({ page }) => {
  const { stayUrl } = await stayWithPois(page);
  // The answer with the travel times is held back until the page has been measured without it.
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route("**/api/trips/*/stays/*/travel-times", async (route) => {
    await held;
    await route.continue();
  });
  await page.goto(stayUrl);
  await expect(names(page)).toHaveText(["Abdij", "Bakker", "Molen"]);
  await expect(lines(page, "Abdij")).toHaveText(Object.values(t.modes).map((mode) => `${mode}……`));
  // Where the POIs and what comes after the list are, from the top of the page.
  const places = () =>
    page.evaluate((listName) => {
      const top = (element: Element) => Math.round(element.getBoundingClientRect().top + window.scrollY);
      const list = document.querySelector(`main ul[aria-label="${listName}"]`)!;
      return { items: [...list.children].map(top), after: [...list.parentElement!.children].slice([...list.parentElement!.children].indexOf(list) + 1).map(top), bottom: document.documentElement.scrollHeight };
    }, en.pois.title);
  const before = await places();
  expect(before.items).toHaveLength(3);
  // The link that adds a POI comes after the list.
  expect(before.after.length).toBeGreaterThan(0);
  release();
  await expect(lines(page, "Abdij")).toHaveText(abdij);
  await expect(names(page)).toHaveText(["Molen", "Abdij", "Bakker"]);
  expect(await places()).toEqual(before);
  await page.getByLabel(t.sortBy, { exact: true }).selectOption({ label: t.sorts.duration });
  await expect(names(page)).toHaveText(["Molen", "Bakker", "Abdij"]);
  await page.getByLabel(t.mode, { exact: true }).selectOption({ label: t.modes["cycling-regular"] });
  await expect(lines(page, "Abdij").nth(1)).toHaveAttribute("aria-current", "true");
  expect(await places()).toEqual(before);
  await expectNoSidewaysScroll(page);
});

test("in Dutch, whose texts are the longest, a reason in the place of the numbers does not make a POI higher, just under and at the width where the three are side by side", async ({ page }, testInfo) => {
  // A phone has them under each other at any width.
  test.skip(testInfo.project.name === "phone");
  const { stayUrl } = await stayWithPois(page);
  expect((await page.request.put("/api/auth/me", { data: { language: "nl" } })).status()).toBe(200);
  const modes = Object.values(nl.travelTimes.modes);
  const poiList = main(page).getByRole("list", { name: nl.pois.title, exact: true }).locator("> li");
  const heights = () => poiList.evaluateAll((items) => items.map((item) => Math.round(item.getBoundingClientRect().height)));
  // A tablet upright (under each other), and the narrowest screen with the three side by side (lg).
  for (const [width, sideBySide] of [
    [768, false],
    [1024, true],
  ] as const) {
    await page.setViewportSize({ width, height: 900 });
    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    // Unreachable: every travel time is unavailable, the longest reason.
    await page.unroute("**/api/trips/*/stays/*/travel-times");
    await page.route("**/api/trips/*/stays/*/travel-times", async (route) => {
      await held;
      await route.fulfill({ status: 500, contentType: "text/plain", body: "Internal Server Error" });
    });
    await page.goto(stayUrl);
    const lines = poiList.first().getByRole("listitem");
    await expect(lines).toHaveText(modes.map((mode) => `${mode}……`));
    const tops = await lines.evaluateAll((items) => items.map((item) => Math.round(item.getBoundingClientRect().top)));
    expect(new Set(tops).size, `${width} px`).toBe(sideBySide ? 1 : 3);
    const before = await heights();
    release();
    await expect(lines).toHaveText(modes.map((mode) => `${mode}${nl.travelTimes.unavailable}`));
    expect(await heights(), `${width} px`).toEqual(before);
    await expectNoSidewaysScroll(page);
  }
});

test("the popup of a POI that is assigned to a stay shows its three travel times, fetched when it opens; an unassigned POI has none", async ({ page }) => {
  const { tripUrl, add } = await stayWithPois(page);
  await add("pois", { ...poi("Los", 52.36, null), place: { name: "Los", lat: 52.36, lon: 4.92 } });
  const asked: string[] = [];
  page.on("request", (request) => {
    if (request.url().endsWith("/travel-times")) asked.push(new URL(request.url()).pathname);
  });
  await page.goto(tripUrl);
  // The legs' total is on the Route tab (FR-80).
  await openTab(page, en.route.title);
  await expect(maps(page).locator("img.leaflet-tile-loaded").first()).toBeVisible();
  await maps(page).scrollIntoViewIfNeeded();
  await expect(marker(page, "Abdij")).toBeInViewport();
  // The trip's page asks for no travel times by itself.
  await expect(main(page).getByText(en.legs.total.replace("{distance}", "0.0 km"), { exact: true })).toBeVisible();
  expect(asked).toEqual([]);

  await marker(page, "Abdij").click();
  await expect(popup(page).getByRole("listitem")).toHaveText(abdij);
  await expect(popup(page)).toContainText(poiCategories.museum.en);
  expect(asked).toHaveLength(1);
  // Numbers only: the map has no line for them.
  await expect(maps(page).locator("path.leaflet-interactive")).toHaveCount(0);
  await expectNoSidewaysScroll(page);

  // The popup is in the way of the other markers: a click on the map beside it closes it.
  const container = maps(page).locator(".leaflet-container");
  await container.click({ position: { x: 30, y: (await container.boundingBox())!.height - 30 } });
  await expect(popup(page)).toHaveCount(0);
  await marker(page, "Los").click();
  await expect(popup(page)).toContainText("Los");
  await expect(popup(page).getByRole("listitem")).toHaveCount(0);
  expect(asked).toHaveLength(1);
});

test("travel times without a result say why, such POIs come last, and one notice says some are unavailable", async ({ page }) => {
  const { stayUrl, ids } = await stayWithPois(page);
  // The API's own answer, with the mill made unavailable by car and the baker without a route, for
  // this page alone: the fake OpenRouteService is shared with the specs that run next to this one.
  await page.route("**/api/trips/*/stays/*/travel-times", async (route) => {
    const response = await route.fetch();
    const answer = (await response.json()) as { poiId: string; times: Record<string, object> }[];
    const noRoute = { status: "no_route" };
    await route.fulfill({
      response,
      json: answer.map((each) =>
        each.poiId === ids.molen
          ? { ...each, times: { ...each.times, "driving-car": { status: "unavailable" } } }
          : each.poiId === ids.bakker
            ? { ...each, times: { "driving-car": noRoute, "cycling-regular": noRoute, "foot-walking": noRoute } }
            : each,
      ),
    });
  });
  await page.goto(stayUrl);
  await expect(lines(page, "Molen")).toHaveText([`${t.modes["driving-car"]}${t.unavailable}`, molen[1]!, molen[2]!]);
  await expect(lines(page, "Bakker")).toHaveText(Object.values(t.modes).map((mode) => `${mode}${t.noRoute}`));
  await expect(lines(page, "Abdij")).toHaveText(abdij);
  // By car only the abbey has a result; the other two follow by name.
  await expect(names(page)).toHaveText(["Abdij", "Bakker", "Molen"]);
  const notice = main(page).getByRole("alert");
  await expect(notice).toHaveText([t.someUnavailable]);
  // By bike the mill has its result again, and is the nearest.
  await page.getByLabel(t.mode, { exact: true }).selectOption({ label: t.modes["cycling-regular"] });
  await expect(names(page)).toHaveText(["Molen", "Abdij", "Bakker"]);
  // The notice comes after the list, and the rest of the page works as before.
  expect((await notice.boundingBox())!.y).toBeGreaterThan((await listed(page).last().boundingBox())!.y);
  await expect(main(page).getByRole("link", { name: en.pois.add, exact: true })).toBeVisible();
  await expectNoSidewaysScroll(page);
});

test("when the travel times cannot be fetched at all every one is unavailable, and the POIs stay listed", async ({ page }) => {
  const { stayUrl } = await stayWithPois(page);
  // What Next answers when it cannot reach the API.
  await page.route("**/api/trips/*/stays/*/travel-times", (route) => route.fulfill({ status: 500, contentType: "text/plain", body: "Internal Server Error" }));
  await page.goto(stayUrl);
  await expect(main(page).getByRole("alert")).toHaveText([t.someUnavailable]);
  await expect(names(page)).toHaveText(["Abdij", "Bakker", "Molen"]);
  await expect(lines(page, "Molen")).toHaveText(Object.values(t.modes).map((mode) => `${mode}${t.unavailable}`));
  await expectNoSidewaysScroll(page);
});
