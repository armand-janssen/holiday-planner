import { expect, type Locator, type Page } from "@playwright/test";
import en from "../../locales/en.json" with { type: "json" };
import { createTrip, createUser, logIn, test } from "../helpers.ts";

test.use({ locale: "en-GB" });

const main = (page: Page) => page.getByRole("main");
const map = (page: Page) => main(page).getByRole("region", { name: en.map.label });
const canvas = (page: Page) => map(page).locator(".leaflet-container");
const popup = (page: Page) => map(page).locator(".leaflet-popup");
const marker = (page: Page, name: string) => map(page).locator(`.leaflet-marker-icon[title="${name}"]`);
const close = (page: Page) => popup(page).getByRole("button", { name: "Close popup" });
const wholeTrip = (page: Page) => map(page).getByRole("button", { name: en.map.wholeTrip });
const zoomIn = (page: Page) => map(page).getByRole("button", { name: en.map.zoomIn });

const stay = "Campingplatzamwasserfallmiteinemsehrlangennamenohneleerzeichen";
const poi = "Museum Zuid";

/** The page of a new user's trip with a stay with a very long name, a POI with long notes and a crossing. */
async function openTrip(page: Page, request: Parameters<typeof createUser>[0], testInfo: Parameters<typeof createUser>[1], theme = "default") {
  const user = await createUser(request, testInfo, `popups${testInfo.repeatEachIndex}`);
  await logIn(page, user.username, user.password);
  await expect(page).toHaveURL("/");
  expect((await page.request.put("/api/auth/me", { data: { theme } })).status()).toBe(200);
  const tripUrl = await createTrip(page, "Zomer");
  const add = async (kind: string, data: object) => expect((await page.request.post(`/api${tripUrl}/${kind}`, { data })).status()).toBe(201);
  await add("stays", { type: "camping", place: { name: stay, lat: 52.36, lon: 4.8852 }, arrivalDate: "2026-07-07", departureDate: "2026-07-10" });
  await add("pois", { category: "museum", url: null, notes: "Lang verhaal over het museum. ".repeat(60), source: "coordinates", place: { name: poi, lat: 50.85, lon: 5.69 }, stayId: null });
  await add("crossings", { from: { name: "Kiel", lat: 54.3233, lon: 10.1394 }, to: { name: "Oslo", lat: 59.91, lon: 10.75 }, departureDate: "2026-07-05", arrivalDate: "2026-07-06" });
  await page.goto(tripUrl);
  await expect(map(page).locator("img.leaflet-tile-loaded").first()).toBeVisible();
}

const box = async (part: Locator) => (await part.boundingBox())!;

/** Where `part` is once the map no longer moves: an opened popup makes it slide to fit. */
async function settled(part: Locator) {
  let now = await box(part);
  await expect(async () => {
    const last = now;
    now = await box(part);
    expect(now).toEqual(last);
  }).toPass({ intervals: [200], timeout: 5000 });
  return now;
}

/** The middle of where `part` of the popup and `control` lie on each other. */
async function overlap(part: Locator, control: Locator) {
  const [one, other] = [await box(part), await box(control)];
  const left = Math.max(one.x, other.x), right = Math.min(one.x + one.width, other.x + other.width);
  const top = Math.max(one.y, other.y), bottom = Math.min(one.y + one.height, other.y + other.height);
  expect(right - left).toBeGreaterThan(4);
  expect(bottom - top).toBeGreaterThan(4);
  return [(left + right) / 2, (top + bottom) / 2] as const;
}

/** A control that `part` of the popup covers is on top once the keyboard has reached it. */
async function expectSeenByKeyboard(page: Page, part: Locator, control: Locator) {
  await control.focus();
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("Tab");
  await expect(control).toBeFocused();
  const at = await overlap(part, control);
  expect(await control.evaluate((element, [x, y]) => element.contains(document.elementFromPoint(x, y)), at)).toBe(true);
}

/** Drags the map until `part` of the popup lies on `control`: what is seen and clicked there is the popup. */
async function expectAbove(page: Page, part: Locator, control: Locator) {
  await map(page).scrollIntoViewIfNeeded();
  const [from, to, area] = [await settled(part), await box(control), await box(canvas(page))];
  const [dx, dy] = [to.x + to.width / 2 - from.x - from.width / 2, to.y + to.height / 2 - from.y - from.height / 2];
  const start = { x: area.x + (dx > 0 ? 12 : area.width - 12), y: area.y + area.height - 40 };
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(start.x + dx, start.y + dy, { steps: 6 });
  // Leaflet waits a few pixels before it drags, so what lies there now is measured.
  await expect(async () => {
    const at = await overlap(part, control);
    const onPopup = await page.evaluate(([x, y]) => !!document.elementFromPoint(x, y)?.closest(".leaflet-popup"), at);
    expect(onPopup).toBe(true);
  }).toPass({ timeout: 5000 });
  // Held still first: let go in the middle of a move, the map slides on (Leaflet's inertia looks at the last 50 ms).
  await page.waitForTimeout(100);
  await page.mouse.up();
}

/** The popup and its marker are whole within the map, the marker above the attribution. */
async function expectWhole(page: Page, name: string) {
  await expect(async () => {
    const [area, details, at, attribution] = [await box(canvas(page)), await box(popup(page)), await box(marker(page, name)), await box(map(page).locator(".leaflet-control-attribution"))];
    expect(details.x).toBeGreaterThanOrEqual(area.x);
    expect(details.x + details.width).toBeLessThanOrEqual(area.x + area.width);
    expect(details.y).toBeGreaterThanOrEqual(area.y);
    expect(at.y).toBeGreaterThan(details.y + details.height - 20);
    expect(at.y + at.height).toBeLessThanOrEqual(attribution.y);
    // Nothing is cut off sideways inside it either.
    expect(await popup(page).locator(".leaflet-popup-content").evaluate((content) => content.scrollWidth - content.clientWidth)).toBeLessThanOrEqual(0);
  }).toPass({ timeout: 5000 });
}

const show = async (page: Page, name: string) => {
  await main(page).getByRole("button", { name: `${en.timeline.showOnMap}: ${name}`, exact: true }).click();
  await expect(popup(page)).toHaveCount(1);
};

test("the popup of a stay, a harbour and a POI lies above the map's buttons; the buttons work beside it and after it", async ({ page, request }, testInfo) => {
  await openTrip(page, request, testInfo);
  // Not on the phone: in WebKit, as in Safari, Tab passes over buttons and links by default.
  const byKeyboard = testInfo.project.name !== "phone";
  for (const [button, name] of [[stay, stay], ["Kiel → Oslo", "Kiel"]] as const) {
    await show(page, button);
    await expectAbove(page, close(page), wholeTrip(page));
    if (byKeyboard) {
      await expectSeenByKeyboard(page, close(page), wholeTrip(page));
      // The keyboard moves on, and the popup is on top again.
      await close(page).focus();
    }
    await close(page).click();
    await expect(popup(page)).toHaveCount(0);
    await show(page, button);
    const link = popup(page).getByRole("link", { name, exact: true });
    await expectAbove(page, link, zoomIn(page));
    if (byKeyboard) await expectSeenByKeyboard(page, link, zoomIn(page));
  }
  await page.reload();
  await expect(map(page).locator("img.leaflet-tile-loaded").first()).toBeVisible();
  await marker(page, poi).click();
  await expect(popup(page)).toHaveCount(1);
  await expectAbove(page, close(page), wholeTrip(page));
  await close(page).click();
  await wholeTrip(page).click();
  await expect(marker(page, "Oslo")).toBeInViewport();
  // The popup is on its marker again after the map zoomed. How it moves there (the transition in place-map.tsx) is not tested.
  await marker(page, poi).click();
  await expect(popup(page)).toHaveCount(1);
  const before = await settled(marker(page, poi));
  await zoomIn(page).press("Enter");
  await expect(async () => {
    // Both at one moment: while the map still moves, one after the other would differ.
    const [tip, at] = await map(page).evaluate(
      (element, name) => [".leaflet-popup-tip-container", `.leaflet-marker-icon[title="${name}"]`].map((part) => element.querySelector(part)!.getBoundingClientRect().toJSON() as DOMRect),
      poi,
    ) as [DOMRect, DOMRect];
    expect(Math.hypot(at.x - before.x, at.y - before.y)).toBeGreaterThan(5);
    expect(Math.abs(tip.x + tip.width / 2 - at.x - at.width / 2)).toBeLessThanOrEqual(2);
    expect(Math.abs(tip.y + tip.height - at.y)).toBeLessThanOrEqual(9);
  }).toPass({ timeout: 5000 });
});

for (const theme of ["default", "beach"]) {
  test(`a very long name and long notes stay in a popup within the map, with its marker, in the ${theme} theme`, async ({ page, request }, testInfo) => {
    await page.setViewportSize(testInfo.project.name === "phone" ? { width: 360, height: 740 } : { width: 1280, height: 720 });
    await openTrip(page, request, testInfo, theme);
    await show(page, stay);
    await expectWhole(page, stay);
    await wholeTrip(page).press("Enter");
    await close(page).press("Enter");
    await expect(popup(page)).toHaveCount(0);
    await marker(page, poi).click();
    await expect(popup(page)).toContainText("Lang verhaal");
    await expectWhole(page, poi);
  });
}
