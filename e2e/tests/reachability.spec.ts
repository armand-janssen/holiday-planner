import { expect, type Page } from "@playwright/test";
import en from "../../locales/en.json" with { type: "json" };
import { createTrip, createUser, expectNoSidewaysScroll, logIn, test } from "../helpers.ts";

test.use({ locale: "en-GB" });

const t = en.reachability;

// Every test has a user of its own.
let user: Awaited<ReturnType<typeof createUser>>;
test.beforeEach(async ({ request }, testInfo) => {
  user = await createUser(request, testInfo, "reach");
});

const main = (page: Page) => page.getByRole("main");
const maps = (page: Page) => main(page).getByRole("region", { name: en.map.label });
/** The reachability area on the map: its shape in the area's own layer. */
const areaShape = (page: Page) => maps(page).locator(".leaflet-area-pane path");
const tool = (page: Page) => main(page).locator("section").filter({ has: page.getByRole("heading", { name: t.title, exact: true }) });
const mode = (page: Page) => tool(page).getByLabel(t.mode, { exact: true });
const minutes = (page: Page) => tool(page).getByLabel(t.minutes, { exact: true });
const button = (page: Page, name: string) => tool(page).getByRole("button", { name, exact: true });
const none = (page: Page) => tool(page).getByText(t.none, { exact: true });
/** Where the sections of the page are, from its top. */
const headings = (page: Page) =>
  page.evaluate(() => [...document.querySelectorAll("main h2")].map((heading) => Math.round(heading.getBoundingClientRect().top + window.scrollY)));

// Always the same place, so after the first run its areas come from the cache: the test stack's budget of calls is shared.
const berk = { type: "camping", place: { name: "Camping De Berk", lat: 52.36, lon: 4.8852 }, arrivalDate: "2026-07-05", departureDate: "2026-07-08" };

/** Logs in and makes a trip with the stay De Berk. Answers the stay's address. */
async function stay(page: Page) {
  await logIn(page, user.username, user.password);
  await expect(page).toHaveURL("/");
  const tripUrl = await createTrip(page, "Zomer");
  const added = await page.request.post(`/api${tripUrl}/stays`, { data: berk });
  expect(added.status()).toBe(201);
  return `${tripUrl}/stays/${((await added.json()) as { id: string }).id}`;
}

test("the area reachable by bike within 20 minutes is drawn on the stay's map and can be hidden again; the choices are what the settings allow", async ({ page }) => {
  await page.goto(await stay(page));
  await expect(mode(page).locator("option")).toHaveText(Object.values(en.travelTimes.modes));
  // The test stack allows 60 minutes by car and by bike, 30 on foot.
  await expect(minutes(page).locator("option")).toHaveText(Array.from({ length: 12 }, (_, index) => `${(index + 1) * 5} min`));
  await mode(page).selectOption({ label: en.travelTimes.modes["foot-walking"] });
  await expect(minutes(page).locator("option")).toHaveText(["5 min", "10 min", "15 min", "20 min", "25 min", "30 min"]);
  await expect(none(page)).toBeVisible();
  await expect(button(page, t.hide)).toBeDisabled();
  await expect(areaShape(page)).toHaveCount(0);
  const before = await headings(page);

  await mode(page).selectOption({ label: en.travelTimes.modes["cycling-regular"] });
  await minutes(page).selectOption({ label: "20 min" });
  await button(page, t.show).click();
  await expect(tool(page).getByRole("status")).toHaveText(`Reachable area: ${en.travelTimes.modes["cycling-regular"]}, within 20 min`);
  await expect(areaShape(page)).toHaveCount(1);
  // A filled shape in a colour of the theme, visible on the light tiles.
  const fill = await areaShape(page).evaluate((path) => getComputedStyle(path).fill);
  expect(fill).toMatch(/^(rgb|color|oklch|lab)/);
  // Black is what a token that does not resolve falls back to.
  expect(fill).not.toBe("rgb(0, 0, 0)");
  expect(await areaShape(page).getAttribute("d")).toMatch(/^M.+L.+z$/i);
  // Nothing below the tool moved when the area arrived.
  expect(await headings(page)).toEqual(before);
  await expectNoSidewaysScroll(page);

  await button(page, t.hide).click();
  await expect(areaShape(page)).toHaveCount(0);
  await expect(none(page)).toBeVisible();
  expect(await headings(page)).toEqual(before);

  // Shown again, then another choice takes it away: what is shown is always the area of what is chosen.
  await button(page, t.show).click();
  await expect(areaShape(page)).toHaveCount(1);
  await minutes(page).selectOption({ label: "10 min" });
  await expect(areaShape(page)).toHaveCount(0);
  await expect(none(page)).toBeVisible();
});

for (const [status, code, text] of [[503, "routing_unavailable", en.errors.routing_unavailable], [422, "no_route", t.noRoute]] as const) {
  test(`when the API answers ${code}, the tool says so in words, no area is drawn and nothing below it moves`, async ({ page }) => {
    const stayUrl = await stay(page);
    // For this page alone: the fake OpenRouteService is shared with the specs that run next to this one.
    await page.route("**/api/routes/isochrone", (route) => route.fulfill({ status, json: { code } }));
    await page.goto(stayUrl);
    await expect(none(page)).toBeVisible();
    const before = await headings(page);
    await button(page, t.show).click();
    await expect(tool(page).getByRole("alert")).toHaveText(text);
    await expect(areaShape(page)).toHaveCount(0);
    await expect(button(page, t.hide)).toBeDisabled();
    expect(await headings(page)).toEqual(before);
    await expectNoSidewaysScroll(page);
  });
}

test("on a wide screen the stay's map is low enough for the reachability tool to start on the first screen (#137)", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === "phone", "on a phone the map keeps its height and the tool is under it");
  await page.goto(await stay(page));
  await expect(maps(page)).toBeVisible();
  const heading = tool(page).getByRole("heading", { name: t.title, exact: true });
  await expect
    .poll(async () => {
      const box = (await heading.boundingBox())!;
      return box.y + box.height;
    })
    .toBeLessThanOrEqual(page.viewportSize()!.height);
});
