import { expect, type Page } from "@playwright/test";
import en from "../../locales/en.json" with { type: "json" };
import nl from "../../locales/nl.json" with { type: "json" };
import { createTrip, createUser, expectNoSidewaysScroll, logIn, openTab, test } from "../helpers.ts";

test.use({ locale: "en-GB" });

const main = (page: Page) => page.getByRole("main");
const map = (page: Page) => main(page).getByRole("region", { name: en.map.label });
const popup = (page: Page) => map(page).locator(".leaflet-popup");
/** The button of this stay or POI in the list of the open tab. */
const show = (page: Page, name: string) => main(page).getByRole("button", { name: `${en.timeline.showOnMap}: ${name}`, exact: true });
/** The zoom level of the tiles the map shows now. */
const shownZoom = (page: Page) =>
  map(page)
    .locator(".leaflet-tile-container:not([style*='opacity: 0']) img.leaflet-tile-loaded")
    .evaluateAll((images) => [...new Set(images.map((image) => new URL((image as HTMLImageElement).src).pathname.split("/")[2]))].join());

const long = "Een heel lange naam van een plek aan het water met-een-woord-dat-nergens-afgebroken-kan-worden";
const berk = "Camping De Berk";

/** A trip of a new user logged in on `page`, with two stays, a POI at the first and ten without a stay. Answers its address. */
async function tripWithPlaces(page: Page, request: Parameters<typeof createUser>[0], testInfo: Parameters<typeof createUser>[1]) {
  const user = await createUser(request, testInfo, "show");
  await logIn(page, user.username, user.password);
  await expect(page).toHaveURL("/");
  const tripUrl = await createTrip(page, "Zomer");
  const add = async (kind: "stays" | "pois", data: object) => {
    const added = await page.request.post(`/api${tripUrl}/${kind}`, { data });
    expect(added.status()).toBe(201);
    return (await added.json()).id as string;
  };
  const stayId = await add("stays", { type: "camping", place: { name: berk, lat: 52.36, lon: 4.8852 }, arrivalDate: "2026-07-05", departureDate: "2026-07-08" });
  await add("stays", { type: "hotel", place: { name: long, lat: 50.8514, lon: 5.691 }, arrivalDate: "2026-07-08", departureDate: "2026-07-12" });
  const poi = (name: string, lat: number, at: string | null) => add("pois", { category: "museum", url: null, notes: null, source: "coordinates", place: { name, lat, lon: 5.2 }, stayId: at });
  await poi("Museum Zuid", 51.36, stayId);
  for (let index = 1; index <= 9; index++) await poi(`Plek ${index}`, 51.5 + index / 20, null);
  await poi("Brug", 52.2, null);
  return { tripUrl, stayId };
}

/** The map is in view, zoomed in this far, with only the popup of the place with this name and its marker in the middle: lower only as far as the popup needs to fit. */
async function expectShown(page: Page, name: string, zoom = "13") {
  await expect(popup(page)).toHaveCount(1);
  await expect(popup(page).getByRole("link", { name, exact: true })).toBeVisible();
  await expect.poll(() => shownZoom(page)).toBe(zoom);
  await expect(async () => {
    const [box, marker, details] = await Promise.all(
      [map(page).locator(".leaflet-container"), map(page).locator(`.leaflet-marker-icon[title="${name}"]`), popup(page)].map(async (part) => (await part.boundingBox())!),
    );
    expect(Math.abs(marker!.x + marker!.width / 2 - (box!.x + box!.width / 2))).toBeLessThanOrEqual(2);
    // The foot of the marker is at its place.
    const below = marker!.y + marker!.height - (box!.y + box!.height / 2);
    expect(below).toBeGreaterThanOrEqual(-2);
    if (below > 2) expect(details!.y - box!.y).toBeLessThanOrEqual(6);
    expect(details!.y).toBeGreaterThanOrEqual(box!.y);
  }).toPass();
  await expect(map(page)).toBeInViewport({ ratio: 0.9 });
}

test("a stay on the Stays tab and a POI on the POIs tab are shown on the map from their row: zoomed in, in the middle, with one popup; again after the map was moved, and without leaving the tab or the list", async ({ page, request }, testInfo) => {
  const phone = testInfo.project.name === "phone";
  const { tripUrl, stayId } = await tripWithPlaces(page, request, testInfo);
  await page.goto(`${tripUrl}?tab=stays`);
  await expect(map(page).locator("img.leaflet-tile-loaded").first()).toBeVisible();
  // The legs are the page's own request: after them nothing is asked but what a button asks.
  await page.waitForLoadState("networkidle");
  const asked: string[] = [];
  page.on("request", (request) => new URL(request.url()).pathname.startsWith("/api/") && asked.push(new URL(request.url()).pathname));

  await show(page, berk).click();
  await expectShown(page, berk);
  await expect(main(page).getByRole("tab", { name: en.stays.title, exact: true })).toHaveAttribute("aria-selected", "true");
  await expect(page).toHaveURL(`${tripUrl}?tab=stays`);

  await openTab(page, en.pois.title);
  /** At the top of what scrolls: on a phone the map above the list is out of sight then. */
  const press = async (name: string) => {
    await show(page, name).evaluate((element) => element.scrollIntoView({ block: "start" }));
    if (phone) await expect(map(page)).not.toBeInViewport();
    const before = (await show(page, name).boundingBox())!;
    await show(page, name).click();
    // Beside the map the list stays where it is.
    if (!phone) expect(await show(page, name).boundingBox()).toEqual(before);
  };
  await press("Plek 5");
  await expectShown(page, "Plek 5");
  await press("Plek 4");
  await expectShown(page, "Plek 4");

  // Closer, and moved away: the same POI once more, as close as the map was.
  await map(page).getByRole("button", { name: en.map.zoomIn }).click();
  await expect.poll(() => shownZoom(page)).toBe("14");
  const box = (await map(page).locator(".leaflet-container").boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height - 60);
  await page.mouse.down();
  await page.mouse.move(box.x + 20, box.y + box.height - 60, { steps: 5 });
  await page.mouse.up();
  const marker = map(page).locator('.leaflet-marker-icon[title="Plek 4"]');
  await expect.poll(async () => (await marker.boundingBox())!.x).toBeLessThan(box.x + box.width / 2 - 60);
  await press("Plek 4");
  await expectShown(page, "Plek 4", "14");
  await expect(main(page).getByRole("tab", { name: en.pois.title, exact: true })).toHaveAttribute("aria-selected", "true");
  await expect(page).toHaveURL(`${tripUrl}?tab=pois`);
  await expectNoSidewaysScroll(page);
  expect(asked).toEqual([]);

  // The popup of a POI with a stay has its travel times, as after a click on its marker.
  await show(page, "Museum Zuid").click();
  await expectShown(page, "Museum Zuid", "14");
  await expect.poll(() => asked).toEqual([`/api${tripUrl}/stays/${stayId}/travel-times`]);
  // Once they are there the popup is still whole within the map.
  await expect(popup(page).getByRole("listitem").first()).toContainText("km");
  await expectShown(page, "Museum Zuid", "14");

  // By keyboard too.
  if (!phone) {
    await show(page, "Brug").focus();
    await page.keyboard.press("Enter");
    await expectShown(page, "Brug", "14");
  }
});

test("while selecting POIs the button shows the POI and leaves the selection as it is", async ({ page, request }, testInfo) => {
  const { tripUrl } = await tripWithPlaces(page, request, testInfo);
  await page.goto(`${tripUrl}?tab=pois`);
  await main(page).getByRole("button", { name: en.pois.select, exact: true }).click();
  const bar = main(page).locator("[data-assign-bar]");
  await expect(bar).toContainText(en.pois.selected.replace("{count}", "0"));
  if (testInfo.project.name === "phone") await show(page, "Brug").tap();
  else await show(page, "Brug").click();
  await expectShown(page, "Brug");
  await expect(main(page).getByRole("checkbox", { name: "Brug", exact: true })).not.toBeChecked();
  await expect(bar).toContainText(en.pois.selected.replace("{count}", "0"));
  await expectNoSidewaysScroll(page);
});

test("a reader has the button in every row of both lists, in Dutch in a Dutch browser; the POIs on a stay's page have none", async ({ page, request, browser }, testInfo) => {
  const { tripUrl, stayId } = await tripWithPlaces(page, request, testInfo);
  const invite = await page.request.post(`/api${tripUrl}/invites`, { data: { permission: "reader" } });
  expect(invite.status()).toBe(201);
  const reader = await createUser(request, testInfo, "show-reader");
  const context = await browser.newContext({ ...testInfo.project.use, locale: "nl-NL" });
  const theirs = await context.newPage();
  await logIn(theirs, reader.username, reader.password, nl);
  await expect(theirs).toHaveURL("/");
  expect((await theirs.request.post(`/api/invites/${(await invite.json()).token}/accept`, { data: {} })).status()).toBe(200);
  const buttons = main(theirs).getByRole("button", { name: new RegExp(`^${nl.timeline.showOnMap}: `) });
  await theirs.goto(`${tripUrl}?tab=stays`);
  await expect(buttons).toHaveCount(2);
  await theirs.goto(`${tripUrl}?tab=pois`);
  await expect(buttons).toHaveCount(11);
  await main(theirs).getByRole("button", { name: `${nl.timeline.showOnMap}: Brug`, exact: true }).click();
  await expect(main(theirs).locator(".leaflet-popup").getByRole("link", { name: "Brug", exact: true })).toBeVisible();
  await theirs.goto(`${tripUrl}/stays/${stayId}`);
  await expect(main(theirs).getByRole("link", { name: "Museum Zuid", exact: true })).toBeVisible();
  await expect(buttons).toHaveCount(0);
  await context.close();
});
