import { expect, type Locator, type Page } from "@playwright/test";
import en from "../../locales/en.json" with { type: "json" };
import { createTrip, createUser, expectNoSidewaysScroll, logIn as logInAs, openEditMode, openTab, test } from "../helpers.ts";

test.use({ locale: "en-GB" });

// Where docker-compose.test.yml tells the web app to get its map tiles: the fake service.
const fakeTiles = `http://localhost:${process.env.TEST_FAKE_PORT ?? 3722}/tiles/`;

// Every test has a user of its own.
let user: Awaited<ReturnType<typeof createUser>>;
test.beforeEach(async ({ request }, testInfo) => {
  user = await createUser(request, testInfo, "home");
});

const main = (page: Page) => page.getByRole("main");
/** The card of home and the map. In edit mode the trip's form is on the page too, with a Name, a Save and a Cancel of its own. */
const card = (page: Page) => main(page).getByRole("region", { name: en.home.title, exact: true });
const map = (page: Page) => main(page).getByRole("region", { name: en.map.label });
/** The marker of the place with this name. Leaflet makes a marker a button that is named by its title. */
const marker = (page: Page, name: string) => map(page).getByRole("button", { name, exact: true });
/** The marker of the place with this name is in sight on the map. */
async function expectMarker(page: Page, name: string) {
  await map(page).scrollIntoViewIfNeeded();
  await expect(marker(page, name)).toBeInViewport();
}
/** The trip's page as it is after a save: the picker gone, with home as given. */
async function expectHome(page: Page, name: string) {
  await expect(coordinates(page)).toHaveCount(0);
  await expect(card(page).getByText(name, { exact: true })).toBeVisible();
  await expectMarker(page, name);
}
const button = (page: Page, name: string) => card(page).getByRole("button", { name, exact: true });
const coordinates = (page: Page) => card(page).getByLabel(en.places.coordinates, { exact: true });
const placeName = (page: Page) => card(page).getByLabel(en.places.name, { exact: true });

/** Logs in and opens a new trip. Answers once the map shows tiles, which is when it takes clicks. */
async function openTrip(page: Page, home?: { name: string; lat: number; lon: number }) {
  await logInAs(page, user.username, user.password);
  await expect(page).toHaveURL("/");
  const tripUrl = await createTrip(page, "Zomer");
  if (home) expect((await page.request.put(`/api${tripUrl}/home`, { data: home })).status()).toBe(200);
  await page.goto(tripUrl);
  await expectMapReady(page);
}

/** The map shows tiles, and they come from the fake service. */
async function expectMapReady(page: Page) {
  const tile = map(page).locator("img.leaflet-tile-loaded").first();
  await expect(tile).toBeVisible();
  expect(await tile.getAttribute("src")).toContain(fakeTiles);
}

async function expectAttribution(page: Page) {
  const attribution = map(page).locator(".leaflet-control-attribution");
  // In sight whenever the map is: the map is first scrolled into the window.
  await map(page).scrollIntoViewIfNeeded();
  await expect(attribution).toBeInViewport();
  await expect(attribution).toContainText(`© OpenStreetMap ${en.map.contributors}`);
  await expect(attribution.getByRole("link", { name: "OpenStreetMap" })).toHaveAttribute(
    "href",
    "https://www.openstreetmap.org/copyright",
  );
}

test("a trip starts without home; a click on the map sets it, named by its coordinates", async ({ page }) => {
  await openTrip(page);
  await expect(main(page).getByText(en.home.none, { exact: true })).toBeVisible();
  await expectAttribution(page);
  // Nothing to zoom to yet, and no marker.
  await expect(button(page, en.map.wholeTrip)).toHaveCount(0);
  await expect(map(page).locator(".leaflet-marker-icon")).toHaveCount(0);
  await expectNoSidewaysScroll(page);

  await button(page, en.home.set).click();
  await expectMapReady(page);
  await expectAttribution(page);
  await expect(coordinates(page)).toHaveValue("");
  await map(page).locator(".leaflet-container").click({ position: { x: 120, y: 160 } });
  // The click became coordinates, and the place is named by them until a name is typed.
  await expect(coordinates(page)).toHaveValue(/^-?\d+\.\d{5}, -?\d+\.\d{5}$/);
  const name = await coordinates(page).inputValue();
  await expect(placeName(page)).toHaveValue(name);
  await expectMarker(page, name);
  // The user clicked where they were looking: the map stays as it was, with the marker's tip on the clicked spot.
  const shown = (await map(page).locator(".leaflet-container").boundingBox())!;
  const pin = (await marker(page, name).boundingBox())!;
  expect(Math.abs(pin.x + pin.width / 2 - (shown.x + 120))).toBeLessThan(2);
  expect(Math.abs(pin.y + pin.height - (shown.y + 160))).toBeLessThan(2);
  // The place being picked is not the trip: nothing offers to zoom to "the whole trip" here.
  await expect(button(page, en.map.wholeTrip)).toHaveCount(0);
  await expectNoSidewaysScroll(page);
  await button(page, en.places.save).click();

  // Home is on the trip's page: its name, and its marker on the map.
  await expectHome(page, name);
  await expect(main(page).getByText(en.home.none)).toHaveCount(0);
  await expectAttribution(page);
  await expectNoSidewaysScroll(page);
  // It was saved, not only shown.
  await page.reload();
  await expectHome(page, name);
  await openEditMode(page);
  await button(page, en.home.change).click();
  await expect(coordinates(page)).toHaveValue(name);
  await expect(placeName(page)).toHaveValue(name);
});

test("pasted coordinates set home; coordinates that cannot be read are refused, naming the expected format", async ({ page }) => {
  const name = `<b>Thuis & "zo"</b> 🏠`;
  await openTrip(page);
  await button(page, en.home.set).click();
  await expectMapReady(page);

  // Decimal commas are not accepted.
  await coordinates(page).fill("52,3600 4,8852");
  await button(page, en.places.save).click();
  const refusal = main(page).getByText(en.errors.invalid_coordinates, { exact: true });
  await expect(refusal).toBeVisible();
  await expect(refusal).toContainText("52.3600, 4.8852");
  await expect(coordinates(page)).toHaveAttribute("aria-invalid", "true");
  await expect(map(page).locator(".leaflet-marker-icon")).toHaveCount(0);
  await expectNoSidewaysScroll(page);
  // Nothing was saved.
  await page.reload();
  await expect(main(page).getByText(en.home.none, { exact: true })).toBeVisible();

  await button(page, en.home.set).click();
  await expectMapReady(page);
  // The start view: Europe, where Amsterdam already is.
  await expect.poll(() => shownZoom(shownTiles(page))).toBe("4");
  await coordinates(page).fill("52.3600, 4.8852");
  await expect(refusal).toHaveCount(0);
  // The map zooms in on the place, and names it by its coordinates until a name is typed.
  await expectMarker(page, "52.36000, 4.88520");
  await expect.poll(() => shownZoom(shownTiles(page))).toBe("13");
  await expect(placeName(page)).toHaveValue("52.36000, 4.88520");
  await placeName(page).fill(name);
  await expectMarker(page, name);
  await button(page, en.places.save).click();

  await expectHome(page, name);
  // The marker tells which place it is.
  await marker(page, name).click();
  await expect(map(page).locator(".leaflet-popup")).toHaveText(new RegExp(`^${escaped(name)}`));
  await expectNoSidewaysScroll(page);
  await page.reload();
  await expectHome(page, name);
  // The stored place, read back through the picker: the coordinates that were pasted.
  await openEditMode(page);
  await button(page, en.home.change).click();
  await expect(coordinates(page)).toHaveValue("52.36000, 4.88520");
  await expect(placeName(page)).toHaveValue(name);
});

const search = (page: Page) => page.getByLabel(en.places.search, { exact: true });
const results = (page: Page) => main(page).getByRole("list", { name: en.places.results }).getByRole("button");
const searchStatus = (page: Page) => main(page).getByRole("status");

test("searching by name finds places; choosing one sets home with its name and location", async ({ page }) => {
  const searches: string[] = [];
  page.on("request", (asked) => {
    if (asked.url().includes("/api/geocode/search")) searches.push(new URL(asked.url()).search);
  });
  await openTrip(page);
  await button(page, en.home.set).click();
  await expectMapReady(page);
  await expect.poll(() => shownZoom(shownTiles(page))).toBe("4");

  // A search without matches says so.
  await search(page).fill("zzzz");
  await expect(searchStatus(page)).toHaveText(en.places.noResults);
  await expect(results(page)).toHaveCount(0);

  // Typed key by key, the term is searched for once: after the typing stopped.
  searches.length = 0;
  await search(page).fill("");
  await search(page).pressSequentially("museum", { delay: 40 });
  await expect(results(page)).toHaveText([/^Museumstraat.*Amsterdam/, /^Museumsinsel.*Berlin/]);
  expect(searches).toEqual(["?q=museum&lang=en"]);
  await expect(searchStatus(page)).toHaveText("");
  await expectNoSidewaysScroll(page);

  // With the keyboard: the result is a button like any other.
  await results(page).nth(1).focus();
  await page.keyboard.press("Enter");
  await expect(placeName(page)).toHaveValue("Museumsinsel");
  await expect(coordinates(page)).toHaveValue("52.51690, 13.40190");
  await expect(results(page)).toHaveCount(0);
  await expect(search(page)).toHaveValue("");
  // Berlin was in view on the start view of Europe: the map zooms in on it all the same.
  await expectMarker(page, "Museumsinsel");
  await expect.poll(() => shownZoom(shownTiles(page))).toBe("13");
  await expectNoSidewaysScroll(page);
  await button(page, en.places.save).click();

  await expectHome(page, "Museumsinsel");
  await page.reload();
  await expectHome(page, "Museumsinsel");
  await openEditMode(page);
  await button(page, en.home.change).click();
  await expect(coordinates(page)).toHaveValue("52.51690, 13.40190");
  await expect(placeName(page)).toHaveValue("Museumsinsel");
});

/**
 * Starts changing a home in Amsterdam, where the picker's map then is, and clicks a little beside
 * the middle of the map, where the marker of home is.
 */
async function clickInAmsterdam(page: Page) {
  await openEditMode(page);
  await button(page, en.home.change).click();
  await expectMapReady(page);
  await expect(placeName(page)).toHaveValue("Oud adres");
  await expect.poll(() => shownZoom(shownTiles(page))).toBe("13");
  await clickBesideTheMiddle(page, 60);
  await expect(coordinates(page)).not.toHaveValue("52.36000, 4.88520");
}

/** Clicks the map `right` pixels to the right of its middle, and as many below it. */
async function clickBesideTheMiddle(page: Page, right: number) {
  const container = map(page).locator(".leaflet-container");
  const { width, height } = (await container.boundingBox())!;
  await container.click({ position: { x: width / 2 + right, y: height / 2 + Math.abs(right) } });
}

test("after a click on the map the name is the address suggested for that spot, unless a name was typed", async ({ page }) => {
  // A home with a saved name. That name belongs to the saved spot: it does not move along.
  await openTrip(page, { name: "Oud adres", lat: 52.36, lon: 4.8852 });
  await clickInAmsterdam(page);
  await expect(placeName(page)).toHaveValue("Museumstraat, Amsterdam");
  const clicked = await coordinates(page).inputValue();
  await expectMarker(page, "Museumstraat, Amsterdam");
  await expectNoSidewaysScroll(page);

  // A name the user typed stays when another spot is clicked.
  await placeName(page).fill("Thuis");
  await clickBesideTheMiddle(page, -60);
  await expect(coordinates(page)).not.toHaveValue(clicked);
  await expectMarker(page, "Thuis");
  await expect(placeName(page)).toHaveValue("Thuis");

  // Nothing was saved. Without a typed name the click names the place again, and that is what is saved.
  await page.reload();
  await clickInAmsterdam(page);
  await expect(placeName(page)).toHaveValue("Museumstraat, Amsterdam");
  await button(page, en.places.save).click();
  await expectHome(page, "Museumstraat, Amsterdam");
  await page.reload();
  await expectHome(page, "Museumstraat, Amsterdam");
});

test("when search is unavailable the picker says so, and a click on the map still sets home", async ({ page }) => {
  // Only this browser's search fails: the fake Photon stays as it is for the tests that run next to this one.
  await page.route("**/api/geocode/search?*", (route) =>
    route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ code: "geocoding_unavailable" }) }),
  );
  await openTrip(page);
  await button(page, en.home.set).click();
  await expectMapReady(page);
  await search(page).fill("museum");
  await expect(searchStatus(page)).toHaveText(en.errors.geocoding_unavailable);
  await expect(results(page)).toHaveCount(0);
  await expectNoSidewaysScroll(page);

  await map(page).locator(".leaflet-container").click({ position: { x: 120, y: 160 } });
  await expect(coordinates(page)).toHaveValue(/^-?\d+\.\d{5}, -?\d+\.\d{5}$/);
  const name = await coordinates(page).inputValue();
  await button(page, en.places.save).click();
  await expectHome(page, name);
});

const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

test("home is changed to another place, and removed again", async ({ page }) => {
  await openTrip(page, { name: "Thuis", lat: 52.36, lon: 4.8852 });
  await expectHome(page, "Thuis");

  // Changing starts from the home there is; cancelling leaves it.
  await openEditMode(page);
  await button(page, en.home.change).click();
  await expect(coordinates(page)).toHaveValue("52.36000, 4.88520");
  await expect(placeName(page)).toHaveValue("Thuis");
  await button(page, en.places.cancel).click();
  await expectHome(page, "Thuis");

  // The other side of the world, without a comma. The saved name belongs to the old spot: the
  // moved place is named by its coordinates until a name is typed, and that name stays.
  await button(page, en.home.change).click();
  await coordinates(page).fill("-33.8568 151.2153");
  await expect(placeName(page)).toHaveValue("-33.85680, 151.21530");
  await expectMarker(page, "-33.85680, 151.21530");
  await placeName(page).fill("Sydney");
  await coordinates(page).fill("-33.8568 151.2154");
  await expect(placeName(page)).toHaveValue("Sydney");
  await expectMarker(page, "Sydney");
  await button(page, en.places.save).click();
  await expectHome(page, "Sydney");
  await page.reload();
  await openEditMode(page);
  await button(page, en.home.change).click();
  await expect(coordinates(page)).toHaveValue("-33.85680, 151.21540");
  await expect(placeName(page)).toHaveValue("Sydney");
  await button(page, en.places.cancel).click();

  await button(page, en.home.remove).click();
  await expect(main(page).getByText(en.home.none, { exact: true })).toBeVisible();
  await expect(map(page).locator(".leaflet-marker-icon")).toHaveCount(0);
  await expect(button(page, en.home.remove)).toHaveCount(0);
  await expect(button(page, en.home.set)).toBeVisible();
  await expectNoSidewaysScroll(page);
  // A trip without home is a trip like any other, also after a reload.
  await page.reload();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Zomer");
  await expect(main(page).getByText(en.home.none, { exact: true })).toBeVisible();
  await expectMapReady(page);
  await expect(map(page).locator(".leaflet-marker-icon")).toHaveCount(0);
});

test("home is changed and removed in edit mode only, without losing what is typed in the trip's form, and the other way round", async ({ page }) => {
  await openTrip(page, { name: "Thuis", lat: 52.36, lon: 4.8852 });
  const stay = { type: "camping", place: { name: "De Berk", lat: 52.08, lon: 4.3 }, arrivalDate: "2026-07-05", departureDate: "2026-07-08" };
  expect((await page.request.post(`/api${new URL(page.url()).pathname}/stays`, { data: stay })).status()).toBe(201);
  await page.reload();
  await openTab(page, en.route.title);
  const legs = main(page).getByRole("list", { name: en.legs.title }).getByRole("listitem");
  await expect(legs.first()).toContainText("Thuis → De Berk");
  const tripName = main(page).getByRole("textbox", { name: en.trips.name, exact: true }).first();
  const heading = page.getByRole("heading", { level: 1 });

  // Outside edit mode home is only shown, with its link to Google Maps.
  await expect(card(page).getByRole("link", { name: `${en.map.openInGoogleMaps}: Thuis` })).toBeVisible();
  for (const name of [en.home.change, en.home.remove, en.home.set]) await expect(button(page, name)).toHaveCount(0);

  // Enter in the picker saves home and not the trip: the name typed in the trip's form is still there.
  await openEditMode(page);
  await tripName.fill("Herfst");
  await button(page, en.home.change).click();
  await placeName(page).fill("Nieuw thuis");
  await expectNoSidewaysScroll(page);
  await placeName(page).press("Enter");
  await expectHome(page, "Nieuw thuis");
  await expect(tripName).toHaveValue("Herfst");
  await expect(heading).toHaveText("Zomer");
  // The rest of the page has the new home, and the focus is at home's line.
  await expect(legs.first()).toContainText("Nieuw thuis → De Berk");
  await expect(card(page).locator(":focus")).toContainText("Nieuw thuis");
  await expectNoSidewaysScroll(page);

  // Enter in the trip's form saves the trip and not home: the place being picked is still there.
  await button(page, en.home.change).click();
  await placeName(page).fill("Nog niet bewaard");
  await tripName.press("Enter");
  await expect(heading).toHaveText("Herfst");
  await expect(main(page).getByRole("button", { name: en.trips.edit, exact: true })).toBeVisible();
  await expect(placeName(page)).toHaveValue("Nog niet bewaard");
  await button(page, en.places.cancel).click();
  await expectHome(page, "Nieuw thuis");
  await expect(button(page, en.home.change)).toHaveCount(0);

  // Removed in edit mode: the page follows, and the form keeps its text again.
  await openEditMode(page);
  await tripName.fill("Winter");
  await button(page, en.home.remove).click();
  await expect(button(page, en.home.set)).toBeVisible();
  await expect(tripName).toHaveValue("Winter");
  await expect(main(page).getByText("Nieuw thuis")).toHaveCount(0);
  await expect(map(page).locator(".leaflet-marker-icon")).toHaveCount(1);

  // The tab stayed open, and all of it was saved, except what was only typed.
  await page.reload();
  await expect(page).toHaveURL(/\?tab=route$/);
  await expect(heading).toHaveText("Herfst");
  await expect(card(page).getByText(en.home.none, { exact: true })).toBeVisible();
});

const shownTiles = (page: Page) =>
  map(page).locator(".leaflet-tile-container:not([style*='opacity: 0']) img.leaflet-tile-loaded");
/** The zoom level of the tiles the map shows now. */
const shownZoom = (tiles: Locator) =>
  tiles.evaluateAll((images) => [...new Set(images.map((image) => new URL((image as HTMLImageElement).src).pathname.split("/")[2]))].join());

test("the whole-trip control brings the trip back into view after the map was moved and zoomed", async ({ page }) => {
  await openTrip(page, { name: "Thuis", lat: 52.36, lon: 4.8852 });
  const tiles = shownTiles(page);
  await expectMarker(page, "Thuis");
  const zoomOfTheTrip = await shownZoom(tiles);

  // Zoom out twice and move the map until home is out of sight.
  for (let step = 0; step < 2; step++) {
    const before = await shownZoom(tiles);
    await map(page).getByRole("button", { name: en.map.zoomOut }).click();
    await expect.poll(() => shownZoom(tiles)).not.toBe(before);
  }
  await map(page).scrollIntoViewIfNeeded();
  await expect(async () => {
    await map(page).locator(".leaflet-container").press("ArrowRight");
    await expect(marker(page, "Thuis")).not.toBeInViewport({ timeout: 500 });
  }).toPass();
  await expect.poll(() => shownZoom(tiles)).not.toBe(zoomOfTheTrip);

  await button(page, en.map.wholeTrip).click();
  await expectMarker(page, "Thuis");
  await expect.poll(() => shownZoom(tiles)).toBe(zoomOfTheTrip);
  await expectAttribution(page);
  await expectNoSidewaysScroll(page);
});

const backgroundOf = (locator: Locator) => locator.evaluate((element) => getComputedStyle(element).backgroundColor);
const white = "rgb(255, 255, 255)";

for (const colorScheme of ["light", "dark"] as const) {
  test.describe(`on a device in ${colorScheme} mode`, () => {
    test.use({ colorScheme });

    test("the map's tiles stay as they are, and its controls and popups follow the mode", async ({ page }) => {
      await openTrip(page, { name: "Thuis", lat: 52.36, lon: 4.8852 });
      const page_ = await backgroundOf(page.locator("html"));
      // The page itself is in the mode asked for: in light mode the default theme's softly tinted
      // page (#97), in dark mode a dark one.
      if (colorScheme === "light") expect(page_).toBe("rgb(244, 244, 245)");
      else expect(page_).not.toBe(white);
      // The map's controls have the bg colour of the mode: white, or Chakra's black (#09090b).
      const controls = colorScheme === "light" ? white : "rgb(9, 9, 11)";

      await marker(page, "Thuis").click();
      await expect(map(page).locator(".leaflet-popup")).toBeVisible();
      for (const part of [
        map(page).getByRole("button", { name: en.map.zoomIn }),
        map(page).getByRole("button", { name: en.map.zoomOut }),
        map(page).locator(".leaflet-popup-content-wrapper"),
        map(page).locator(".leaflet-control-attribution"),
        button(page, en.map.wholeTrip),
      ]) {
        expect(await backgroundOf(part)).toBe(controls);
      }
      // Nothing recolours the tiles: no filter on them or on anything around them.
      const filters = await map(page)
        .locator("img.leaflet-tile-loaded")
        .first()
        .evaluate((tile) => {
          const found: string[] = [];
          for (let element: Element | null = tile; element; element = element.parentElement) {
            found.push(getComputedStyle(element).filter);
          }
          return [...new Set(found)];
        });
      expect(filters).toEqual(["none"]);
      await expectAttribution(page);
    });
  });
}
