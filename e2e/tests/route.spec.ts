import { expect, type Page } from "@playwright/test";
import en from "../../locales/en.json" with { type: "json" };
import nl from "../../locales/nl.json" with { type: "json" };
import { createTrip, createUser, expectFormRow, expectNoSidewaysScroll, logIn, test } from "../helpers.ts";

test.use({ locale: "en-GB" });

const t = en.route;

// Every test has a user of its own.
let user: Awaited<ReturnType<typeof createUser>>;
test.beforeEach(async ({ request }, testInfo) => {
  user = await createUser(request, testInfo, "route");
});

const main = (page: Page) => page.getByRole("main");
const maps = (page: Page, messages = en) => main(page).getByRole("region", { name: messages.map.label });
/** The route calculated on request on the map: the one dotted line. */
const routeLine = (page: Page, messages = en) => maps(page, messages).locator("path[stroke-dasharray]");
/** The lines of the legs on the map. */
const legLines = (page: Page, messages = en) => maps(page, messages).locator("path.leaflet-interactive");
const from = (page: Page) => main(page).getByLabel(t.from, { exact: true });
const to = (page: Page) => main(page).getByLabel(t.to, { exact: true });
const mode = (page: Page) => main(page).getByLabel(t.mode, { exact: true });
const calculate = (page: Page, messages = en) => main(page).getByRole("button", { name: messages.route.calculate, exact: true });
/** The distance and travel time of the calculated route. */
const result = (page: Page) => main(page).getByRole("status");
const none = (page: Page) => main(page).getByText(t.none, { exact: true });
/** Where everything under the route tool in its tab is, from the top of the page: the legs' section, its heading, list, legs and total. */
const below = (page: Page) =>
  page.evaluate(() => {
    const tool = document.querySelector('main [role="tabpanel"]:not([hidden]) form')!.closest("section")!;
    const after: Element[] = [];
    for (let next = tool.nextElementSibling; next; next = next.nextElementSibling) after.push(next, ...next.querySelectorAll(":scope > *, li"));
    return after.map((element) => {
      const box = element.getBoundingClientRect();
      return { top: Math.round(box.top + window.scrollY), height: Math.round(box.height) };
    });
  });

// The fake OpenRouteService of the test stack: a straight line, 100 km for every degree, at 90 km/h for every profile.
const home = { name: "Thuis", lat: 52.08, lon: 4.3 };
const berk = { type: "camping", place: { name: "Camping De Berk", lat: 52.36, lon: 4.8852 }, arrivalDate: "2026-07-05", departureDate: "2026-07-08" };
const poi = (name: string, category: string, lat: number) => ({ place: { name, lat, lon: 4.9 }, category, url: null, notes: null, source: "coordinates", stayId: null });
const parking = poi("Parking Museumplein", "parking", 52.33);
const museum = poi("Rijksmuseum", "museum", 52.36);

/** Logs in and makes a trip with a home, the stay De Berk, a parking and a museum 3 km north of it. Answers the trip's address. */
async function tripWithPlaces(page: Page, messages = en) {
  await logIn(page, user.username, user.password, messages);
  await expect(page).toHaveURL("/");
  const tripUrl = await createTrip(page, "Zomer");
  expect((await page.request.put(`/api${tripUrl}/home`, { data: home })).status()).toBe(200);
  expect((await page.request.post(`/api${tripUrl}/stays`, { data: berk })).status()).toBe(201);
  for (const each of [parking, museum]) expect((await page.request.post(`/api${tripUrl}/pois`, { data: each })).status()).toBe(201);
  return tripUrl;
}

test("a walking route from a parking to a museum shows its distance, its travel time and its line on the map; a second route replaces it, and a reload forgets it", async ({ page }) => {
  const tripUrl = await tripWithPlaces(page);
  // The legs and the route tool are on the Route tab (FR-80).
  await page.goto(`${tripUrl}?tab=route`);

  await expect(main(page).getByRole("tabpanel", { name: t.title, exact: true })).toBeVisible();
  // Home, the stays and the POIs of the trip can be chosen, and the three modes.
  const places = ["Thuis", "Camping De Berk", "Parking Museumplein", "Rijksmuseum"];
  await expect(from(page).locator("option")).toHaveText(places);
  await expect(to(page).locator("option")).toHaveText(places);
  await expect(mode(page).locator("option")).toHaveText(Object.values(en.travelTimes.modes));
  await expect(none(page)).toBeVisible();
  await expect(legLines(page)).toHaveCount(2);
  await expect(routeLine(page)).toHaveCount(0);
  const before = await below(page);
  // The legs' section, its heading, sentence about the times, list and total, and the two legs.
  expect(before).toHaveLength(7);
  expect(before.every(({ height }) => height > 0)).toBe(true);

  await from(page).selectOption({ label: "Parking Museumplein" });
  await to(page).selectOption({ label: "Rijksmuseum" });
  await mode(page).selectOption({ label: en.travelTimes.modes["foot-walking"] });
  await calculate(page).click();
  await expect(result(page)).toHaveText("3.0 km2 min");
  await expect(none(page)).toHaveCount(0);
  await expect(main(page).getByRole("alert")).toHaveCount(0);
  // The route is one line on the map, on top of the legs and unlike them: dotted, in a colour of the theme that is not theirs.
  await expect(routeLine(page)).toHaveCount(1);
  await expect(legLines(page)).toHaveCount(2);
  const stroke = (line: ReturnType<typeof routeLine>) => line.evaluate((path) => getComputedStyle(path).stroke);
  expect(await stroke(routeLine(page))).toMatch(/^(rgb|color|oklch|lab)/);
  expect(await stroke(routeLine(page))).not.toBe(await stroke(legLines(page).first()));
  const walked = await routeLine(page).getAttribute("d");
  expect(walked).toMatch(/^M.+L/);
  // Nothing below the tool moved when the route arrived.
  expect(await below(page)).toEqual(before);
  await expectNoSidewaysScroll(page);

  // A second route, from the same parking to the stay: the first line is gone, the new one is there.
  await to(page).selectOption({ label: "Camping De Berk" });
  await expect(routeLine(page)).toHaveCount(0);
  await expect(none(page)).toBeVisible();
  await calculate(page).click();
  await expect(result(page)).toHaveText("3.3 km2 min");
  await expect(routeLine(page)).toHaveCount(1);
  expect(await routeLine(page).getAttribute("d")).not.toBe(walked);
  expect(await below(page)).toEqual(before);

  // The route lives in the page only: after a reload it is gone.
  await page.reload();
  await expect(legLines(page)).toHaveCount(2);
  await expect(none(page)).toBeVisible();
  await expect(result(page)).toHaveCount(0);
  await expect(routeLine(page)).toHaveCount(0);
});

for (const [status, code] of [[503, "routing_unavailable"], [422, "no_route"]] as const) {
  test(`when the API answers ${code}, the tool says so in words, no line is drawn and nothing below it moves`, async ({ page }) => {
    await errorLeavesTheRestInPlace(page, status, code, en);
  });
}

// In Dutch too: its texts are longer. 1355 px is the narrowest width where the Dutch answer is beside the button:
// its box is at its least width there, 12rem, and the error takes three lines (#137).
test.describe("with a Dutch browser", () => {
  test.use({ locale: "nl-NL" });
  test("when the API answers routing_unavailable, the tool says so in Dutch and nothing below it moves", async ({ page }, testInfo) => {
    if (testInfo.project.name === "desktop") await page.setViewportSize({ width: 1355, height: 900 });
    await errorLeavesTheRestInPlace(page, 503, "routing_unavailable", nl);
  });
});

/** The route tool shows the API's refusal in words, draws no line, and nothing below it moves. */
async function errorLeavesTheRestInPlace(page: Page, status: number, code: "routing_unavailable" | "no_route", messages: typeof en) {
  const tripUrl = await tripWithPlaces(page, messages);
  // For this page alone: the fake OpenRouteService is shared with the specs that run next to this one.
  await page.route("**/api/routes/directions", (route) => route.fulfill({ status, json: { code } }));
  // The legs and the route tool are on the Route tab (FR-80).
  await page.goto(`${tripUrl}?tab=route`);
  await expect(legLines(page, messages)).toHaveCount(2);
  const before = await below(page);
  expect(before).toHaveLength(7);
  await expect(calculate(page, messages)).toBeEnabled();
  await calculate(page, messages).click();
  await expect(main(page).getByRole("alert")).toHaveText([messages.errors[code]]);
  await expect(result(page)).toHaveCount(0);
  await expect(routeLine(page, messages)).toHaveCount(0);
  expect(await below(page)).toEqual(before);
  await expectNoSidewaysScroll(page);
  // The rest of the page works as before.
  await expect(legLines(page, messages)).toHaveCount(2);
}

test("the route tool has from and to on one line and the mode, the button and the answer on the next on a wide screen, under each other on a phone (#137)", async ({ page }) => {
  const tripUrl = await tripWithPlaces(page);
  await page.goto(`${tripUrl}?tab=route`);
  await expect(calculate(page)).toBeEnabled();
  await expectFormRow(page, [from(page), to(page)]);
  const [toBox, select, button, answer] = await Promise.all([to(page), mode(page), calculate(page), none(page)].map(async (each) => (await each.boundingBox())!));
  expect(select.y).toBeGreaterThanOrEqual(toBox.y + toBox.height);
  // The button is next to the mode on every screen; the answer only where there is room for it.
  expect(button.x).toBeGreaterThanOrEqual(select.x + select.width);
  expect(button.y).toBeLessThan(select.y + select.height);
  if (page.viewportSize()!.width < 768) expect(answer.y).toBeGreaterThanOrEqual(button.y + button.height);
  else {
    expect(answer.x).toBeGreaterThanOrEqual(button.x + button.width);
    expect(answer.y).toBeLessThan(button.y + button.height);
    // At 1024 px the tab column is too narrow for the answer beside the button: it goes under it.
    await page.setViewportSize({ width: 1024, height: 768 });
    // How far the answer's top is under the button's bottom.
    await expect
      .poll(async () => {
        const [lower, above] = [(await none(page).boundingBox())!, (await calculate(page).boundingBox())!];
        return lower.y - (above.y + above.height);
      })
      .toBeGreaterThanOrEqual(0);
  }
  await expectNoSidewaysScroll(page);
});
