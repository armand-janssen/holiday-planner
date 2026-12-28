import { expect, type Locator, type Page } from "@playwright/test";
import en from "../../locales/en.json" with { type: "json" };
import { createTrip, createUser, expectNoSidewaysScroll, logIn, openTab, test } from "../helpers.ts";

test.use({ locale: "en-GB" });

const t = en.legs;

// Every test has a user of its own.
let user: Awaited<ReturnType<typeof createUser>>;
test.beforeEach(async ({ request }, testInfo) => {
  user = await createUser(request, testInfo, "legs");
});

const main = (page: Page) => page.getByRole("main");
const maps = (page: Page) => main(page).getByRole("region", { name: en.map.label });
/** The legs in the overview, each as one line of text. */
const listed = (page: Page) => main(page).getByRole("list", { name: t.title }).getByRole("listitem");
/** The button that selects a leg in the overview: the first leg is 0. */
const legButton = (page: Page, index: number) => listed(page).nth(index).getByRole("button");
/** The lines of the legs on the map. Leaflet draws the selected one last. */
const lines = (page: Page) => maps(page).locator("path.leaflet-interactive");
const total = (km: string) => t.total.replace("{distance}", `${km} km`);
const leg = (from: string, to: string, km: string, time: string) => `${from} → ${to}${km} km${time}`;

// The fake OpenRouteService of the test stack: a straight line, 100 km for every degree, at 90 km/h.
const home = { name: "Thuis", lat: 52.08, lon: 4.3 };
const berk = { name: "Camping De Berk", lat: 52.36, lon: 4.8852 };
const maas = { name: "Hotel Maas", lat: 50.8514, lon: 5.691 };

/** Logs in and makes a trip by car from 4 to 18 July with these stays, in this order, through the API. Answers the trip's address. */
async function tripWith(page: Page, ...places: (typeof berk)[]) {
  await logIn(page, user.username, user.password);
  await expect(page).toHaveURL("/");
  const tripUrl = await createTrip(page, "Zomer");
  for (const [index, place] of places.entries()) {
    // Each stay two nights, the next one a day later.
    const day = (date: number) => `2026-07-${String(date).padStart(2, "0")}`;
    const stay = { type: "camping", place, arrivalDate: day(5 + 3 * index), departureDate: day(7 + 3 * index) };
    expect((await page.request.post(`/api${tripUrl}/stays`, { data: stay })).status()).toBe(201);
  }
  return tripUrl;
}

test("a trip with a home and two stays shows its legs with distance and travel time, the total, and a line for each on the map", async ({ page }) => {
  const tripUrl = await tripWith(page, berk, maas);
  expect((await page.request.put(`/api${tripUrl}/home`, { data: home })).status()).toBe(200);
  // The legs and the route tool are on the Route tab (FR-80).
  await page.goto(`${tripUrl}?tab=route`);

  await expect(main(page).getByRole("heading", { name: t.title })).toBeVisible();
  await expect(listed(page)).toHaveText([
    leg("Thuis", "Camping De Berk", "64.9", "43 min"),
    leg("Camping De Berk", "Hotel Maas", "171.0", "1 hr 54 min"),
    leg("Hotel Maas", "Thuis", "185.6", "2 hr 4 min"),
  ]);
  await expect(main(page).getByText(total("421.5"), { exact: true })).toBeVisible();
  await expect(main(page).getByRole("alert")).toHaveCount(0);
  await expect(lines(page)).toHaveCount(3);
  await expectNoSidewaysScroll(page);

  // Moving home gives new legs from and to it; the leg between the stays is as it was.
  expect((await page.request.put(`/api${tripUrl}/home`, { data: { ...home, lon: 4.8852 } })).status()).toBe(200);
  await page.reload();
  await expect(listed(page)).toHaveText([
    leg("Thuis", "Camping De Berk", "28.0", "19 min"),
    leg("Camping De Berk", "Hotel Maas", "171.0", "1 hr 54 min"),
    leg("Hotel Maas", "Thuis", "146.9", "1 hr 38 min"),
  ]);
  await expect(main(page).getByText(total("346.0"), { exact: true })).toBeVisible();
});

test("with a caravan the legs take longer than by car at 90 km/h, over the same distance, and the list and the timeline say the times are a caravan's", async ({ page }) => {
  const tripUrl = await tripWith(page, berk, maas);
  expect((await page.request.put(`/api${tripUrl}/home`, { data: home })).status()).toBe(200);
  // The legs and the route tool are on the Route tab (FR-80).
  await page.goto(`${tripUrl}?tab=route`);
  await expect(listed(page)).toHaveText([
    leg("Thuis", "Camping De Berk", "64.9", "43 min"),
    leg("Camping De Berk", "Hotel Maas", "171.0", "1 hr 54 min"),
    leg("Hotel Maas", "Thuis", "185.6", "2 hr 4 min"),
  ]);

  await expect(main(page).getByText(t.times.car, { exact: true }).filter({ visible: true })).toHaveCount(1);

  await main(page).getByRole("button", { name: en.trips.edit, exact: true }).click();
  await page.getByLabel(en.trips.travelMode).selectOption({ label: en.trips.travelModes.caravan });
  await main(page).getByRole("button", { name: en.trips.save, exact: true }).click();
  await expect(main(page)).toContainText(`${en.trips.travelMode}: ${en.trips.travelModes.caravan}`);
  await expect(listed(page)).toHaveText([
    leg("Thuis", "Camping De Berk", "64.9", "49 min"),
    leg("Camping De Berk", "Hotel Maas", "171.0", "2 hr 8 min"),
    leg("Hotel Maas", "Thuis", "185.6", "2 hr 19 min"),
  ]);
  await expect(main(page).getByText(total("421.5"), { exact: true })).toBeVisible();
  const words = main(page).getByText(t.times.caravan, { exact: true }).filter({ visible: true });
  await expect(words).toHaveCount(1);
  await expectNoSidewaysScroll(page);
  // The timeline has the same times and the same words.
  await openTab(page, en.timeline.title);
  await expect(words).toHaveCount(1);
  for (const time of ["49 min", "2 hr 8 min", "2 hr 19 min"]) {
    await expect(main(page).getByRole("list", { name: en.timeline.label }).getByText(time, { exact: true })).toBeVisible();
  }
  await expectNoSidewaysScroll(page);
});

test("a leg selected in the list or on the map is highlighted in both, by more than its colour", async ({ page }) => {
  const tripUrl = await tripWith(page, berk, maas);
  expect((await page.request.put(`/api${tripUrl}/home`, { data: home })).status()).toBe(200);
  // The legs and the route tool are on the Route tab (FR-80).
  await page.goto(`${tripUrl}?tab=route`);
  await expect(lines(page)).toHaveCount(3);
  const heavy = maps(page).locator('path.leaflet-interactive[stroke-width="8"]');
  const pressed = () => main(page).getByRole("list", { name: t.title }).getByRole("button", { pressed: true });
  await expect(heavy).toHaveCount(0);
  await expect(pressed()).toHaveCount(0);
  // The lines have a colour of the theme: the browser knows it as a colour.
  const stroke = (line: ReturnType<typeof lines>) => line.evaluate((path) => getComputedStyle(path).stroke);
  const plain = await stroke(lines(page).first());
  expect(plain).toMatch(/^(rgb|color|oklch|lab)/);

  // With the keyboard, in the list.
  const second = legButton(page, 1);
  await expect(second).toHaveText(leg("Camping De Berk", "Hotel Maas", "171.0", "1 hr 54 min"));
  await second.focus();
  await page.keyboard.press("Enter");
  await expect(second).toHaveAttribute("aria-pressed", "true");
  await expect(pressed()).toHaveCount(1);
  await expect(second).toHaveCSS("font-weight", "700");
  await expect(heavy).toHaveCount(1);
  await expect(lines(page)).toHaveCount(3);
  expect(await stroke(heavy)).not.toBe(plain);

  // On the map: the first of the lines that are not highlighted is the leg from home.
  await maps(page).scrollIntoViewIfNeeded();
  await lines(page).first().click();
  await expect(legButton(page, 0)).toHaveAttribute("aria-pressed", "true");
  await expect(second).toHaveAttribute("aria-pressed", "false");
  await expect(pressed()).toHaveCount(1);
  await expect(heavy).toHaveCount(1);

  // Selected again, the highlight goes.
  await heavy.click();
  await expect(pressed()).toHaveCount(0);
  await expect(heavy).toHaveCount(0);
  await expectNoSidewaysScroll(page);
});

/** An element's background colour once its transitions have ended. */
const settledFill = (element: Locator) =>
  element.evaluate(async (node) => {
    await Promise.all(node.getAnimations().map((animation) => animation.finished));
    return getComputedStyle(node).backgroundColor;
  });

test("a selected leg keeps its fill under the pointer, whose contrast themes.test.ts measures, not a ghost button's hover fill", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === "phone", "a phone has no pointer that hovers");
  const tripUrl = await tripWith(page, berk, maas);
  expect((await page.request.put(`/api${tripUrl}/home`, { data: home })).status()).toBe(200);
  await page.goto(`${tripUrl}?tab=route`);
  const second = legButton(page, 1);
  await expect(second).toBeEnabled();
  await second.click();
  await expect(second).toHaveAttribute("aria-pressed", "true");
  await page.mouse.move(0, 0);
  const fill = await settledFill(second);
  expect(fill).not.toBe("rgba(0, 0, 0, 0)");
  await second.hover();
  expect(await settledFill(second)).toBe(fill);
});

test("a trip with fewer than two points to connect has no legs yet and a total of 0; a second stay gives the first leg", async ({ page }) => {
  const long = { ...maas, name: `Hotel-${"Maas".repeat(20)}` };
  const tripUrl = await tripWith(page, berk);
  // The legs and the route tool are on the Route tab (FR-80).
  await page.goto(`${tripUrl}?tab=route`);
  await expect(main(page).getByText(t.empty, { exact: true })).toBeVisible();
  await expect(main(page).getByText(total("0.0"), { exact: true })).toBeVisible();
  await expect(listed(page)).toHaveCount(0);
  await expect(lines(page)).toHaveCount(0);

  const added = await page.request.post(`/api${tripUrl}/stays`, {
    data: { type: "hotel", place: long, arrivalDate: "2026-07-10", departureDate: "2026-07-14" },
  });
  expect(added.status()).toBe(201);
  await page.reload();
  await expect(listed(page)).toHaveText([leg("Camping De Berk", long.name, "171.0", "1 hr 54 min")]);
  await expect(main(page).getByText(total("171.0"), { exact: true })).toBeVisible();
  await expect(lines(page)).toHaveCount(1);
  // A name without a space to break at does not widen the page.
  await expectNoSidewaysScroll(page);
});

test("legs without a result say why, one notice says routes are unavailable, and the total is \"at least\" what is known", async ({ page }) => {
  const tripUrl = await tripWith(page, berk, maas);
  expect((await page.request.put(`/api${tripUrl}/home`, { data: home })).status()).toBe(200);
  // The API's own answer, with the second leg made unavailable and the third without a route, for
  // this page alone: the fake OpenRouteService is shared with the specs that run next to this one.
  await page.route("**/api/trips/*/legs", async (route) => {
    const response = await route.fetch();
    const { legs } = (await response.json()) as { legs: { from: object; to: object; distanceMeters: number }[] };
    const without = (leg: (typeof legs)[number], status: string) => ({ from: leg.from, to: leg.to, status });
    await route.fulfill({
      response,
      json: {
        legs: [legs[0], without(legs[1]!, "unavailable"), without(legs[2]!, "no_route")],
        totalDistanceMeters: legs[0]!.distanceMeters,
        totalIncomplete: true,
      },
    });
  });
  // The legs and the route tool are on the Route tab (FR-80).
  await page.goto(`${tripUrl}?tab=route`);

  await expect(listed(page)).toHaveText([
    leg("Thuis", "Camping De Berk", "64.9", "43 min"),
    `Camping De Berk → Hotel Maas${t.unavailable}`,
    `Hotel Maas → Thuis${t.noRoute}`,
  ]);
  const notice = main(page).getByRole("alert");
  await expect(notice).toHaveText([t.someUnavailable]);
  const atLeast = main(page).getByText(t.totalAtLeast.replace("{distance}", "64.9 km"), { exact: true });
  await expect(atLeast).toBeVisible();
  await expect(main(page).getByText(total("64.9"), { exact: true })).toHaveCount(0);
  // The leg that has its route still has its line; the others have none.
  await expect(lines(page)).toHaveCount(1);
  // The notice comes after the total: the legs and the total are where they always are.
  expect((await notice.boundingBox())!.y).toBeGreaterThan((await atLeast.boundingBox())!.y);
  await expectNoSidewaysScroll(page);
  // The rest of the page works as before.
  await openTab(page, en.stays.title);
  await expect(main(page).getByRole("list", { name: en.stays.title }).getByRole("listitem")).toHaveCount(2);
});

for (const [what, withLegs] of [["no legs", false], ["three legs", true]] as const) {
  test(`nothing below the legs moves when the routes arrive, for a trip with ${what}`, async ({ page }) => {
    const tripUrl = withLegs ? await tripWith(page, berk, maas) : await tripWith(page);
    if (withLegs) expect((await page.request.put(`/api${tripUrl}/home`, { data: home })).status()).toBe(200);
    // The answer with the legs is held back until the page has been measured without it.
    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    await page.route("**/api/trips/*/legs", async (route) => {
      await held;
      await route.continue();
    });
    // The legs and the route tool are on the Route tab (FR-80).
    await page.goto(`${tripUrl}?tab=route`);
    await expect(main(page).getByRole("status")).toHaveText(t.loading);
    // Where everything under the legs list (or its empty text) is, in the tab that shows it, from the top of the page.
    const below = () =>
      page.evaluate((legs) => {
        const panel = document.querySelector('main [role="tabpanel"]:not([hidden])')!;
        const section = [...panel.querySelectorAll("section")].find((each) => each.querySelector("h2")?.textContent === legs)!;
        const changing = section.querySelector("ol") ?? section.querySelector("h2")!.nextElementSibling!;
        const after: Element[] = [];
        for (let next = changing.nextElementSibling; next; next = next.nextElementSibling) after.push(next);
        for (let next = section.nextElementSibling; next; next = next.nextElementSibling) after.push(next);
        return after.map((element) => {
          const box = element.getBoundingClientRect();
          return { top: Math.round(box.top + window.scrollY), height: Math.round(box.height) };
        });
      }, t.title);
    const before = await below();
    // The line under the list, first that the routes are on their way, then the total; nothing after it in the tab.
    expect(before).toHaveLength(1);
    expect(before[0]!.height).toBeGreaterThan(0);
    release();
    await expect(main(page).getByText(total(withLegs ? "421.5" : "0.0"), { exact: true })).toBeVisible();
    await expect(listed(page)).toHaveCount(withLegs ? 3 : 0);
    expect(await below()).toEqual(before);
  });
}
