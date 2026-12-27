import { expect, type Locator, type Page } from "@playwright/test";
import en from "../../locales/en.json" with { type: "json" };
import { createTrip, createUser, logIn, openTab, test } from "../helpers.ts";

test.use({ locale: "en-GB" });

const t = en.timeline;
const main = (page: Page) => page.getByRole("main");
const maps = (page: Page) => main(page).getByRole("region", { name: en.map.label });
const stay = (type: string, name: string, arrivalDate: string, departureDate: string) => ({ type, place: { name, lat: 52.3, lon: 4.9 }, arrivalDate, departureDate });
// In a trip from 4 to 18 July (14 nights): a night before the first stay, two between them, four after the last.
const duinen = stay("camping", "Camping De Duinen", "2026-07-05", "2026-07-08");
const veer = stay("hotel", "Hotel Het Veer", "2026-07-10", "2026-07-14");
const duinenName = "Camping De Duinen, Jul 5, 2026 – Jul 8, 2026";
const veerName = "Hotel Het Veer, Jul 10, 2026 – Jul 14, 2026";
// Today, by the browser's clock: the 11th, seven nights into the trip, half way.
const today = new Date("2026-07-11T10:00:00");

/** A user of the test's own, logged in on `page`. */
async function user(page: Page, request: Parameters<typeof createUser>[0], testInfo: Parameters<typeof createUser>[1]) {
  const made = await createUser(request, testInfo, "strip");
  await logIn(page, made.username, made.password);
  await expect(page).toHaveURL("/");
}

async function addStays(page: Page, tripUrl: string, stays: ReturnType<typeof stay>[]) {
  for (const each of stays) expect((await page.request.post(`/api${tripUrl}/stays`, { data: each })).status()).toBe(201);
}

/** React's report of a page whose HTML from the server differs from what the browser makes of it (#418 in a production build). */
function hydrationErrors(page: Page) {
  const errors: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error" && /418|hydrat/i.test(message.text())) errors.push(message.text());
  });
  page.on("pageerror", (error) => {
    if (/418|hydrat/i.test(error.message)) errors.push(error.message);
  });
  return errors;
}

/** Where `part` lies across `strip`, as parts of its width from 0 to 1, rounded to two decimals. */
async function across(strip: Locator, part: Locator) {
  const [whole, box] = [(await strip.boundingBox())!, (await part.boundingBox())!];
  const round = (value: number) => Math.round(value * 100) / 100;
  return { start: round((box.x - whole.x) / whole.width), end: round((box.x + box.width - whole.x) / whole.width) };
}

test("on a wide screen the trip page has the strip under the trip's name: a segment per stay, the gaps empty, today's marker; a phone has none", async ({ page, request }, testInfo) => {
  const errors = hydrationErrors(page);
  await user(page, request, testInfo);
  const tripUrl = await createTrip(page, "Zomer");
  await addStays(page, tripUrl, [veer, duinen]);
  await page.clock.setFixedTime(today);
  await page.goto(tripUrl);
  const strip = main(page).getByRole("group", { name: "2 stays, 7 of 14 nights planned" });
  const segments = strip.getByRole("button");

  if (testInfo.project.name === "phone") {
    // Not there for anyone: not shown, and not in what a screen reader is given.
    await expect(main(page).getByRole("heading", { level: 1 })).toHaveText("Zomer");
    await expect(strip).toHaveCount(0);
    await expect(main(page).getByRole("button", { name: duinenName })).toHaveCount(0);
    expect(errors).toEqual([]);
    return;
  }

  await expect(strip).toBeVisible();
  // Under the trip's name, in the header's card.
  const name = main(page).getByRole("heading", { level: 1 });
  expect((await strip.boundingBox())!.y).toBeGreaterThan((await name.boundingBox())!.y + (await name.boundingBox())!.height);
  await expect(segments).toHaveCount(2);
  await expect(segments.nth(0)).toHaveAccessibleName(duinenName);
  await expect(segments.nth(1)).toHaveAccessibleName(veerName);
  // As long as its nights, in date order; the night before, the two between and the four after are empty.
  expect(await across(strip, segments.nth(0))).toEqual({ start: 0.07, end: 0.29 });
  expect(await across(strip, segments.nth(1))).toEqual({ start: 0.43, end: 0.71 });
  const marker = strip.locator("[data-today]");
  await expect(marker).toBeVisible();
  const at = await across(strip, marker);
  expect((at.start + at.end) / 2).toBeCloseTo(0.5, 1);

  // The page still does not scroll on a wide screen (#68).
  const { scrollHeight, clientHeight } = await page.evaluate(() => ({ scrollHeight: document.documentElement.scrollHeight, clientHeight: document.documentElement.clientHeight }));
  expect(scrollHeight).toBeLessThanOrEqual(clientHeight);

  // A trip without stays: the empty line, nothing to choose on it.
  await page.goto(await createTrip(page, "Leeg"));
  const empty = main(page).getByRole("group", { name: "0 stays, 0 of 14 nights planned" });
  await expect(empty).toBeVisible();
  await expect(empty.getByRole("button")).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("a segment opens the Timeline tab at its stay and selects the stay on the map; the keyboard's focus on it is visible", async ({ page, request }, testInfo) => {
  test.skip(testInfo.project.name === "phone", "a phone has no strip: the test above checks that");
  await user(page, request, testInfo);
  const tripUrl = await createTrip(page, "Zomer");
  // Enough stays that the last one is out of sight in the Timeline tab.
  const more = ["2026-07-14", "2026-07-15", "2026-07-16", "2026-07-17"].map((day, index) => stay("bnb", `B&B ${index + 1}`, day, `2026-07-${Number(day.slice(8)) + 1}`));
  await addStays(page, tripUrl, [duinen, veer, ...more]);
  await page.goto(`${tripUrl}?tab=route`);
  await expect(maps(page).locator("img.leaflet-tile-loaded").first()).toBeVisible();
  const lastName = "B&B 4, Jul 17, 2026 – Jul 18, 2026";
  const segment = main(page).getByRole("button", { name: lastName });
  await expect(segment).toBeEnabled();
  await segment.click();

  await expect(main(page).getByRole("tab", { name: t.title, exact: true })).toHaveAttribute("aria-selected", "true");
  await expect(page).toHaveURL(tripUrl);
  const panel = main(page).getByRole("tabpanel", { name: t.title });
  await expect(panel.getByRole("heading", { name: "B&B 4" })).toBeInViewport();
  // Scrolled to it: the last stay is not on the timeline's first screen.
  expect(await panel.evaluate((element) => element.scrollTop)).toBeGreaterThan(0);
  await expect(maps(page).locator(".leaflet-popup").getByRole("link", { name: "B&B 4", exact: true })).toBeVisible();

  // From another tab, again: the timeline opens at that stay once more.
  await openTab(page, en.route.title);
  const other = main(page).getByRole("button", { name: veerName });
  await other.click();
  await expect(main(page).getByRole("tab", { name: t.title, exact: true })).toHaveAttribute("aria-selected", "true");
  await expect(panel.getByRole("heading", { name: "Hotel Het Veer" })).toBeInViewport();
  await expect(maps(page).locator(".leaflet-popup").getByRole("link", { name: "Hotel Het Veer", exact: true })).toBeVisible();

  // From one segment to the next with the keyboard: a ring shows where the focus is.
  await other.focus();
  await page.keyboard.press("Tab");
  const focused = main(page).getByRole("button", { name: "B&B 1, Jul 14, 2026 – Jul 15, 2026" });
  await expect(focused).toBeFocused();
  const outline = await focused.evaluate((element) => ({ style: getComputedStyle(element).outlineStyle, width: parseFloat(getComputedStyle(element).outlineWidth) }));
  expect(outline.style).not.toBe("none");
  expect(outline.width).toBeGreaterThan(0);
});

test("the trip list shows a small strip per trip on a wide screen, with its text and not focusable, and the browser asks nothing per trip; a phone has none", async ({ page, request }, testInfo) => {
  const errors = hydrationErrors(page);
  await user(page, request, testInfo);
  // One with gaps, one fully planned, one without stays.
  await addStays(page, await createTrip(page, "Zomer"), [duinen, veer]);
  const full = await page.request.post("/api/trips", { data: { name: "Herfst", startDate: "2026-10-17", endDate: "2026-10-24", travelMode: "car" } });
  expect(full.status()).toBe(201);
  await addStays(page, `/trips/${(await full.json()).id}`, [stay("camping", "La Douane", "2026-10-17", "2026-10-21"), stay("bnb", "Les Forges", "2026-10-21", "2026-10-24")]);
  expect((await page.request.post("/api/trips", { data: { name: "Kerst", startDate: "2026-12-24", endDate: "2026-12-27", travelMode: "car" } })).status()).toBe(201);
  await page.clock.setFixedTime(today);
  const asked: string[] = [];
  page.on("request", (request) => {
    if (/\/api\/trips\//.test(request.url())) asked.push(request.url());
  });
  await page.goto("/");
  await expect(main(page).getByRole("link", { name: "Kerst" })).toBeVisible();
  const texts = ["2 stays, 7 of 14 nights planned", "2 stays, 7 of 7 nights planned", "0 stays, 0 of 3 nights planned"];
  const strips = texts.map((text) => main(page).getByRole("img", { name: text }));

  if (testInfo.project.name === "phone") {
    for (const strip of strips) await expect(strip).toHaveCount(0);
  } else {
    for (const [index, strip] of strips.entries()) {
      await expect(strip).toBeVisible();
      await expect(strip.locator("[data-segment]")).toHaveCount([2, 2, 0][index]!);
      // Not something to choose: nothing in it takes the focus.
      expect(await strip.evaluate((element) => element.matches("[tabindex]") || element.querySelector("a, button, [tabindex]") !== null)).toBe(false);
    }
    // Today only on the trip that runs.
    await expect(strips[0]!.locator("[data-today]")).toBeVisible();
    await expect(main(page).locator("[data-today]")).toHaveCount(1);
  }
  expect(asked).toEqual([]);
  expect(errors).toEqual([]);
});

test("a night boat is a striped segment on the trip page, which opens the timeline at it and shows it on the map, and in the trip list; a ferry within one day has none", async ({ page, request }, testInfo) => {
  await user(page, request, testInfo);
  const tripUrl = await createTrip(page, "Zomer");
  await addStays(page, tripUrl, [duinen, veer]);
  const harbour = (name: string, lat: number) => ({ name, lat, lon: 11 });
  // The ferry in the gap between the stays, the boat at the end, so its card is not on the timeline's first screen.
  for (const [from, to, departureDate, arrivalDate] of [["Puttgarden", "Rødby", "2026-07-09", "2026-07-09"], ["Göteborg", "Kiel", "2026-07-17", "2026-07-18"]] as const)
    expect((await page.request.post(`/api${tripUrl}/crossings`, { data: { from: harbour(from, 57), to: harbour(to, 54), departureDate, arrivalDate } })).status()).toBe(201);
  const text = "2 stays, 2 crossings, 8 of 14 nights planned";
  // A pattern, not only another colour.
  const patterns = (strip: Locator) => strip.locator("[data-segment]").evaluateAll((segments) => segments.map((segment) => [...segment.querySelectorAll("*")].some((part) => getComputedStyle(part).backgroundImage.includes("repeating-linear-gradient"))));

  await page.goto("/");
  await expect(main(page).getByRole("link", { name: "Zomer" })).toBeVisible();
  const small = main(page).getByRole("img", { name: text });
  if (testInfo.project.name === "phone") {
    await expect(small).toHaveCount(0);
    await page.goto(tripUrl);
    await expect(main(page).getByRole("heading", { level: 1 })).toHaveText("Zomer");
    await expect(main(page).getByRole("group", { name: text })).toHaveCount(0);
    return;
  }
  await expect(small).toBeVisible();
  expect(await patterns(small)).toEqual([false, false, true]);

  await page.goto(`${tripUrl}?tab=route`);
  await expect(maps(page).locator("img.leaflet-tile-loaded").first()).toBeVisible();
  const strip = main(page).getByRole("group", { name: text });
  await expect(strip.getByRole("button")).toHaveCount(3);
  expect(await patterns(strip)).toEqual([false, false, true]);
  const boat = strip.getByRole("button", { name: "Göteborg → Kiel, Jul 17, 2026 – Jul 18, 2026", exact: true });
  expect(await across(strip, boat)).toEqual({ start: 0.93, end: 1 });
  // With the keyboard.
  await boat.focus();
  await page.keyboard.press("Enter");
  await expect(main(page).getByRole("tab", { name: t.title, exact: true })).toHaveAttribute("aria-selected", "true");
  await expect(page).toHaveURL(tripUrl);
  await expect(main(page).getByRole("tabpanel", { name: t.title }).getByRole("heading", { name: "Göteborg → Kiel" })).toBeInViewport();
  await expect(maps(page).locator(".leaflet-popup").getByRole("link", { name: "Göteborg", exact: true })).toBeVisible();
});

test.describe("before the page's scripts have taken over, without the tests' cover", () => {
  test.use({ hydrationCover: false });

  test("today's marker comes once the page is ready, over the line: nothing on the page moves", async ({ page, request }, testInfo) => {
    test.skip(testInfo.project.name === "phone", "a phone has no strip");
    await user(page, request, testInfo);
    const tripUrl = await createTrip(page, "Zomer");
    await addStays(page, tripUrl, [duinen, veer]);
    await page.clock.setFixedTime(today);
    // The legs are held back too: their arrival must not be what moves.
    await page.route("**/api/trips/*/legs", () => {});
    let release = () => {};
    const released = new Promise<void>((resolve) => (release = resolve));
    await page.route("**/_next/static/**/*.js", async (route) => {
      await released;
      await route.continue();
    });
    await page.goto(tripUrl, { waitUntil: "commit" });
    const strip = main(page).getByRole("group", { name: "2 stays, 7 of 14 nights planned" });
    await expect(strip).toBeVisible();
    await expect(strip.locator("[data-today]")).toHaveCount(0);
    // Not ready yet: a segment cannot be chosen (#40).
    await expect(strip.getByRole("button", { name: duinenName })).toBeDisabled();
    // The header's card, its name and strip with the segments, and the tabs under it.
    const boxes = () =>
      Promise.all(
        [main(page).locator("[data-block=section-card]").first(), main(page).locator("h1"), strip, ...[0, 1].map((index) => strip.locator("[data-segment]").nth(index)), main(page).getByRole("tablist")].map(
          async (part) => JSON.stringify(await part.boundingBox()),
        ),
      );
    const before = await boxes();

    release();
    await expect(strip.locator("[data-today]")).toBeVisible();
    await expect(strip.getByRole("button", { name: duinenName })).toBeEnabled();
    expect(await boxes()).toEqual(before);
  });
});
