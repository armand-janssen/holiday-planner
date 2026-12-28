import { expect, type Locator, type Page } from "@playwright/test";
import en from "../../locales/en.json" with { type: "json" };
import nl from "../../locales/nl.json" with { type: "json" };
import { categoryOptions, createTrip, createUser, expectFormRow, expectNoSidewaysScroll, logIn as logInAs, openTab, poiCategories, test, expectGoogleMapsLinkInEachRow } from "../helpers.ts";

test.use({ locale: "en-GB" });

const t = en.pois;

// Every test has a user of its own.
let user: Awaited<ReturnType<typeof createUser>>;
test.beforeEach(async ({ request }, testInfo) => {
  user = await createUser(request, testInfo, "pois");
});

const main = (page: Page) => page.getByRole("main");
const heading = (page: Page) => page.getByRole("heading", { level: 1 });
const maps = (page: Page) => main(page).getByRole("region", { name: en.map.label });
/** The marker of the place with this name. Leaflet makes a marker a button that is named by its title. */
const marker = (page: Page, name: string) => maps(page).getByRole("button", { name, exact: true });
const popup = (page: Page) => maps(page).locator(".leaflet-popup");
const button = (page: Page, name: string) => main(page).getByRole("button", { name, exact: true });
const field = (page: Page, label: string) => page.getByLabel(label, { exact: true });
/** The POIs in the list with this name, each as one line of text. */
const listed = (page: Page, list: string) => main(page).getByRole("list", { name: list, exact: true }).locator("> li");
const unassigned = (page: Page) => listed(page, t.unassigned);
/** The POIs in the group of a stay on the POIs tab: its list is named by the stay's name and dates. */
const berkDates = "Jul 5, 2026 – Jul 8, 2026";
const maasDates = "Jul 10, 2026 – Jul 14, 2026";
const atBerk = (page: Page) => listed(page, `${berk.place.name} (${berkDates})`);
const atMaas = (page: Page) => listed(page, `${maas.place.name} (${maasDates})`);
/**
 * What a POI in a stay's list shows after its name, category and link to Google Maps: its distance
 * and travel times from the stay by car, by bike and on foot (tests/travel-times.spec.ts).
 */
const { modes, tooFarToCycle, tooFarToWalk } = en.travelTimes;
const times = (km: string, car: string, bike: string, foot: string) =>
  `${modes["driving-car"]}${km} km${car}${modes["cycling-regular"]}${km} km${bike}${modes["foot-walking"]}${km} km${foot}`;
// The fake OpenRouteService's travel times from De Berk to a place one degree south of it: 100 km
// by car, which is too far to cycle and to walk.
const toMuseum = `${modes["driving-car"]}100.0 km2 hr 13 min${modes["cycling-regular"]}${tooFarToCycle}${modes["foot-walking"]}${tooFarToWalk}`;
const save = (page: Page) => button(page, en.places.save).click();

/** The one map on the page shows tiles, which is when it takes clicks. */
async function expectMapReady(page: Page) {
  await expect(maps(page)).toHaveCount(1);
  await expect(maps(page).locator("img.leaflet-tile-loaded").first()).toBeVisible();
}
/** The marker of the place with this name is in sight on the map. */
async function expectMarker(page: Page, name: string) {
  await maps(page).scrollIntoViewIfNeeded();
  await expect(marker(page, name)).toBeInViewport();
}

type Poi = { id: string; place: { name: string; lat: number; lon: number }; category: string; url: string | null; notes: string | null; source: string; stayId: string | null };
const berk = { type: "camping", place: { name: "Camping De Berk", lat: 52.36, lon: 4.8852 }, arrivalDate: "2026-07-05", departureDate: "2026-07-08" };
const maas = { type: "hotel", place: { name: "Hotel Maas", lat: 50.8514, lon: 5.691 }, arrivalDate: "2026-07-10", departureDate: "2026-07-14" };
// One degree south of De Berk: 111.2 km in a straight line.
const museum = { place: { name: "Museum Zuid", lat: 51.36, lon: 4.8852 }, category: "museum", url: "https://example.com/museum?a=1&b=2", notes: "Eerste regel.\nTweede regel.", source: "search", stayId: null as string | null };

/** Logs in and makes a trip from 4 to 18 July. Answers the trip's address. */
async function newTrip(page: Page) {
  await logInAs(page, user.username, user.password);
  await expect(page).toHaveURL("/");
  return createTrip(page, "Zomer");
}
/** Adds to the trip through the API. Answers what was made. */
async function add<Body extends object>(page: Page, tripUrl: string, kind: "stays" | "pois", body: Body) {
  const added = await page.request.post(`/api${tripUrl}/${kind}`, { data: body });
  expect(added.status()).toBe(201);
  return (await added.json()) as Body & { id: string };
}
const pois = async (page: Page, tripUrl: string) => (await (await page.request.get(`/api${tripUrl}/pois`)).json()) as Poi[];

test("a trip starts without POIs; POIs are added by searching, by a click on the map and by coordinates", async ({ page }) => {
  const tripUrl = await newTrip(page);
  await page.goto(tripUrl);
  await openTab(page, t.title);

  // The empty state: one line, and the action to add the first POI.
  await expect(main(page).getByText(t.empty, { exact: true })).toBeVisible();
  await expectNoSidewaysScroll(page);
  await main(page).getByRole("link", { name: t.addFirst }).click();
  await expect(page).toHaveURL(`${tripUrl}/pois/new`);
  await expect(heading(page)).toHaveText(t.newPoi);
  await expectMapReady(page);
  await expect(categoryOptions(field(page, t.category))).toHaveText(Object.values(poiCategories).map(({ en }) => en));
  await expectFormRow(page, [field(page, t.category), field(page, t.stay)]);
  await expectNoSidewaysScroll(page);

  // By searching, with everything a POI can have.
  await field(page, en.places.search).fill("museum");
  await main(page).getByRole("list", { name: en.places.results }).getByRole("button").first().click();
  await expect(field(page, en.places.name)).toHaveValue("Museumstraat");
  await field(page, t.category).selectOption({ label: poiCategories.restaurant.en });
  await field(page, t.url).fill("https://example.com/eten");
  await field(page, t.notes).fill("Reserveren.\nDinsdag dicht.");
  await save(page);
  await expect(page).toHaveURL(`${tripUrl}?tab=pois`);
  await expect(unassigned(page)).toHaveText([`Museumstraat${poiCategories.restaurant.en}`]);
  await expectGoogleMapsLinkInEachRow(unassigned(page));
  await expect(main(page).getByText(t.empty)).toHaveCount(0);

  // By a click on the map.
  await main(page).getByRole("link", { name: t.add, exact: true }).click();
  // Not the trip's own map, which is still there until the form is.
  await expect(heading(page)).toHaveText(t.newPoi);
  await expectMapReady(page);
  await maps(page).locator(".leaflet-container").click({ position: { x: 120, y: 160 } });
  await expect(field(page, en.places.coordinates)).toHaveValue(/^-?\d+\.\d{5}, -?\d+\.\d{5}$/);
  const clicked = await field(page, en.places.coordinates).inputValue();
  await field(page, en.places.name).fill(`<b>Uitzicht & "zo"</b> 🏔`);
  await field(page, t.category).selectOption({ label: poiCategories.viewpoint.en });
  await save(page);
  await expect(page).toHaveURL(`${tripUrl}?tab=pois`);

  // By coordinates: without a name of its own the POI is named by them.
  await main(page).getByRole("link", { name: t.add, exact: true }).click();
  // Not the trip's own map, which is still there until the form is.
  await expect(heading(page)).toHaveText(t.newPoi);
  await expectMapReady(page);
  await field(page, en.places.coordinates).fill("51.9225, 4.47917");
  await expectMarker(page, "51.92250, 4.47917");
  await expectNoSidewaysScroll(page);
  await save(page);
  await expect(page).toHaveURL(`${tripUrl}?tab=pois`);

  // In the order they were added, each with its name exactly as entered and its translated category.
  await expect(unassigned(page)).toHaveText([
    `Museumstraat${poiCategories.restaurant.en}`,
    `<b>Uitzicht & "zo"</b> 🏔${poiCategories.viewpoint.en}`,
    `51.92250, 4.47917${poiCategories.museum.en}`,
  ]);
  await expectGoogleMapsLinkInEachRow(unassigned(page));
  await expectMapReady(page);
  for (const name of ["Museumstraat", `<b>Uitzicht & "zo"</b> 🏔`, "51.92250, 4.47917"]) await expectMarker(page, name);
  await expectNoSidewaysScroll(page);
  // Saved, each with how its location was chosen.
  const [lat, lon] = clicked.split(", ").map(Number);
  expect(await pois(page, tripUrl)).toMatchObject([
    { place: { name: "Museumstraat" }, category: "restaurant", url: "https://example.com/eten", notes: "Reserveren.\nDinsdag dicht.", source: "search", stayId: null },
    { place: { name: `<b>Uitzicht & "zo"</b> 🏔`, lat, lon }, category: "viewpoint", url: null, notes: null, source: "map-click" },
    { place: { name: "51.92250, 4.47917", lat: 51.9225, lon: 4.47917 }, category: "museum", source: "coordinates" },
  ]);
});

test("unassigned POIs show their straight-line distance to every stay; a POI is assigned to a stay, edited and deleted on its own page", async ({ page }) => {
  const tripUrl = await newTrip(page);
  const berkId = (await add(page, tripUrl, "stays", berk)).id;
  await add(page, tripUrl, "stays", maas);
  await add(page, tripUrl, "pois", museum);
  await page.goto(tripUrl);
  await openTab(page, t.title);

  // The distance to each stay, in the order of the stays, in km with one decimal.
  await expect(unassigned(page)).toHaveCount(1);
  await expect(unassigned(page).getByRole("listitem")).toHaveText([`${berk.place.name}: 111.2 km`, new RegExp(`^${maas.place.name}: \\d{2}\\.\\d km$`)]);
  await expectNoSidewaysScroll(page);

  // Its own page: name, category, no stay, notes as text, and the url as a link that opens in a new tab.
  await unassigned(page).getByRole("link", { name: museum.place.name, exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`${tripUrl}/pois/\\d+$`));
  const poiUrl = page.url();
  await expect(heading(page)).toHaveText(museum.place.name);
  await expect(main(page).getByText(poiCategories.museum.en, { exact: true })).toBeVisible();
  await expect(main(page).getByText(t.unassigned, { exact: true })).toBeVisible();
  await expect(main(page).getByText("Eerste regel.")).toContainText("Tweede regel.");
  const link = main(page).getByRole("link", { name: museum.url });
  await expect(link).toHaveAttribute("href", museum.url);
  await expect(link).toHaveAttribute("target", "_blank");
  await expect(link).toHaveAttribute("rel", "noopener noreferrer");
  await expectMapReady(page);
  await expectMarker(page, museum.place.name);
  await expectNoSidewaysScroll(page);

  // Edit: the form holds the POI as it is, with the picker's map as the only map.
  await button(page, t.edit).click();
  await expectMapReady(page);
  await expect(field(page, en.places.name)).toHaveValue(museum.place.name);
  await expect(field(page, en.places.coordinates)).toHaveValue("51.36000, 4.88520");
  await expect(field(page, t.category)).toHaveValue("museum");
  await expect(field(page, t.stay)).toHaveValue("");
  await expect(field(page, t.url)).toHaveValue(museum.url);
  await expect(field(page, t.notes)).toHaveValue(museum.notes);
  await expectNoSidewaysScroll(page);

  // A url that is not an absolute http or https address is refused at its field, and nothing is lost.
  await field(page, t.url).fill("javascript:alert(1)");
  await field(page, en.places.name).fill("Museum Nieuw");
  await save(page);
  await expect(field(page, t.url)).toHaveAccessibleDescription(new RegExp(t.invalid.url.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&")));
  await expect(field(page, en.places.name)).toHaveValue("Museum Nieuw");
  await expectNoSidewaysScroll(page);
  expect((await pois(page, tripUrl))[0]).toMatchObject(museum);

  // Assigned to a stay, with another category and url.
  await field(page, t.url).fill("https://example.com/nieuw");
  await field(page, t.category).selectOption({ label: poiCategories.shop.en });
  await field(page, t.stay).selectOption({ label: `${berk.place.name} (Jul 5, 2026 – Jul 8, 2026)` });
  await save(page);
  await expect(heading(page)).toHaveText("Museum Nieuw");
  await expect(page).toHaveURL(poiUrl);
  await expect(main(page).getByText(poiCategories.shop.en, { exact: true })).toBeVisible();
  await expect(main(page).getByRole("link", { name: "https://example.com/nieuw" })).toBeVisible();
  // The location was left alone, so how it was chosen is still the same.
  expect((await pois(page, tripUrl))[0]).toMatchObject({ place: { name: "Museum Nieuw", lat: 51.36, lon: 4.8852 }, category: "shop", stayId: berkId, source: "search" });

  // The stay's page lists it; on the trip's page it is in the stay's group, no longer in the last one.
  await main(page).getByRole("link", { name: berk.place.name, exact: true }).click();
  await expect(page).toHaveURL(`${tripUrl}/stays/${berkId}`);
  await expect(listed(page, t.title)).toHaveText([`Museum Nieuw${poiCategories.shop.en}${toMuseum}`]);
  await expectGoogleMapsLinkInEachRow(listed(page, t.title));
  await expectMapReady(page);
  await expectMarker(page, "Museum Nieuw");
  await expectMarker(page, berk.place.name);
  await expectNoSidewaysScroll(page);
  await page.goto(tripUrl);
  await openTab(page, t.title);
  await expect(atBerk(page)).toHaveText([`Museum Nieuw${poiCategories.shop.en}`]);
  await expect(unassigned(page)).toHaveCount(0);
  // Still on the trip's map.
  await expectMapReady(page);
  await expectMarker(page, "Museum Nieuw");

  // Unassigned again: back in the last group.
  await page.goto(poiUrl);
  await button(page, t.edit).click();
  await field(page, t.stay).selectOption({ label: t.unassigned });
  await save(page);
  await expect(main(page).getByText(t.unassigned, { exact: true })).toBeVisible();
  await page.goto(tripUrl);
  await openTab(page, t.title);
  await expect(unassigned(page)).toHaveCount(1);

  // Delete: asks first, naming the POI.
  await page.goto(poiUrl);
  const question = main(page).getByText(t.deleteConfirm.replace("{name}", () => "Museum Nieuw"), { exact: true });
  await button(page, t.delete).click();
  await expect(question).toBeVisible();
  await expectNoSidewaysScroll(page);
  await button(page, t.cancel).click();
  await expect(question).toHaveCount(0);
  await button(page, t.delete).click();
  await button(page, t.deleteConfirmed).click();
  await expect(page).toHaveURL(`${tripUrl}?tab=pois`);
  await expect(main(page).getByText(t.empty, { exact: true })).toBeVisible();
  await expect(main(page).getByRole("link", { name: t.addFirst })).toBeVisible();
  expect(await pois(page, tripUrl)).toEqual([]);
  await page.goto(poiUrl);
  await expect(main(page).getByRole("alert")).toHaveText(en.errors.not_found);
});

test("a stay without POIs says so and offers to add the first; a POI added from there is assigned to that stay", async ({ page }) => {
  const tripUrl = await newTrip(page);
  const berkId = (await add(page, tripUrl, "stays", berk)).id;
  await page.goto(`${tripUrl}/stays/${berkId}`);
  await expect(main(page).getByText(t.emptyAtStay, { exact: true })).toBeVisible();
  await main(page).getByRole("link", { name: t.addFirst }).click();
  await expect(page).toHaveURL(`${tripUrl}/pois/new?stay=${berkId}`);
  await expectMapReady(page);
  await expect(field(page, t.stay)).toHaveValue(berkId);
  await field(page, en.places.coordinates).fill("52.37, 4.89");
  await field(page, en.places.name).fill("Bakker");
  await field(page, t.category).selectOption({ label: poiCategories.shop.en });
  await save(page);
  await expect(page).toHaveURL(`${tripUrl}/stays/${berkId}`);
  await expect(listed(page, t.title)).toHaveText([`Bakker${poiCategories.shop.en}${times("1.1", "1 min", "4 min", "15 min")}`]);
  await expectGoogleMapsLinkInEachRow(listed(page, t.title));
  await expect(main(page).getByText(t.emptyAtStay)).toHaveCount(0);
  await expect(main(page).getByRole("link", { name: t.add, exact: true })).toBeVisible();
  await expectNoSidewaysScroll(page);
});

test.describe("in Dutch", () => {
  test.use({ locale: "nl-NL" });

  test("a POI gets one of the new categories and then another; its name and icon are everywhere the category shows", async ({ page }) => {
    await logInAs(page, user.username, user.password, nl);
    await expect(page).toHaveURL("/");
    const tripUrl = await createTrip(page, "Zomer");
    const { id: berkId } = await add(page, tripUrl, "stays", berk);
    const category = () => field(page, nl.pois.category);
    // The list's icons are Lucide's: each says in its class which one it is.
    const icon = (row: Locator, name: string) => row.locator(`svg.lucide-${name}`);

    await page.goto(`${tripUrl}/pois/new?stay=${berkId}`);
    await expect(categoryOptions(category())).toHaveText(Object.values(poiCategories).map(({ nl }) => nl));
    await expect(category()).toHaveValue("museum");
    await field(page, nl.places.coordinates).fill("52.35, 4.9");
    await field(page, nl.places.name).fill("Druivenhof");
    await category().selectOption({ label: "Wijnhuis" });
    await expectNoSidewaysScroll(page);
    await button(page, nl.places.save).click();

    // The stay's page: the list with the travel times, the day planning and the marker.
    await expect(page).toHaveURL(`${tripUrl}/stays/${berkId}`);
    const row = listed(page, nl.pois.title);
    await expect(row).toContainText("Wijnhuis");
    await expect(icon(row, "wine")).toBeVisible();
    await expect(icon(listed(page, nl.days.withoutDay), "wine")).toBeVisible();

    // The POI's own page, where it gets another one.
    await row.getByRole("link", { name: "Druivenhof", exact: true }).click();
    await expect(heading(page)).toHaveText("Druivenhof");
    await expect(main(page).getByText("Wijnhuis", { exact: true })).toBeVisible();
    await button(page, nl.pois.edit).click();
    await expect(category()).toHaveValue("winery");
    await category().selectOption({ label: "Activiteit" });
    await button(page, nl.places.save).click();
    await expect(main(page).getByText("Activiteit", { exact: true })).toBeVisible();

    // The trip's page: the timeline, the POIs tab and the popup on the map.
    await page.goto(tripUrl);
    await expect(icon(main(page).getByRole("listitem").filter({ has: page.getByRole("link", { name: "Druivenhof", exact: true }) }).last(), "ferris-wheel")).toBeVisible();
    await openTab(page, nl.pois.title);
    const inTab = main(page).getByRole("tabpanel").getByRole("list").first().locator("> li");
    await expect(inTab).toContainText("Activiteit");
    await expect(icon(inTab, "ferris-wheel")).toBeVisible();
    const onMap = main(page).getByRole("region", { name: nl.map.label });
    await onMap.scrollIntoViewIfNeeded();
    await onMap.getByRole("button", { name: "Druivenhof", exact: true }).click();
    await expect(onMap.locator(".leaflet-popup")).toContainText("Activiteit");
    await expectNoSidewaysScroll(page);
  });
});

test("every POI category has its own marker; clicking a marker shows name, category, notes and url, all as text", async ({ page }) => {
  const tripUrl = await newTrip(page);
  await add(page, tripUrl, "stays", { ...berk, type: "other" });
  const name = `<img src=x onerror="document.title='hacked'"> & Museum`;
  const notes = `<script>document.title='hacked'</script>\nTweede regel.`;
  const categories = Object.keys(poiCategories);
  for (const [index, category] of categories.entries()) {
    await add(page, tripUrl, "pois", { ...museum, place: { name: category === "museum" ? name : `POI ${category}`, lat: 52.3 + index * 0.05, lon: 4.8 + (index % 4) * 0.1 }, category, notes: category === "museum" ? notes : null });
  }
  await page.goto(tripUrl);
  await expectMapReady(page);
  const title = await page.title();

  // The categories and the stay of type "other": no two share an icon. A POI's marker refers to the icon the map has drawn once.
  const names = [berk.place.name, name, ...categories.slice(1).map((category) => `POI ${category}`)];
  for (const each of names) await expectMarker(page, each);
  const icons = await Promise.all(
    names.map((each) =>
      marker(page, each).evaluate((element) => {
        const sign = element.querySelector("use")?.getAttribute("href");
        return sign ? document.querySelector(sign)!.innerHTML : element.querySelector("path")!.getAttribute("d");
      }),
    ),
  );
  expect(new Set(icons).size).toBe(15);
  // And the browser paints it: a sign it cannot find has no size.
  for (const category of categories.slice(1)) {
    const { width, height } = await marker(page, `POI ${category}`).evaluate((element) => element.querySelector("use")!.getBoundingClientRect());
    expect(Math.min(width, height), category).toBeGreaterThan(5);
  }

  await marker(page, name).click();
  await expect(popup(page)).toContainText(name);
  await expect(popup(page)).toContainText(poiCategories.museum.en);
  await expect(popup(page)).toContainText("<script>document.title='hacked'</script>");
  await expect(popup(page)).toContainText("Tweede regel.");
  await expect(popup(page).locator("img, script")).toHaveCount(0);
  const link = popup(page).getByRole("link", { name: museum.url });
  await expect(link).toHaveAttribute("href", museum.url);
  await expect(link).toHaveAttribute("target", "_blank");
  await expect(link).toHaveAttribute("rel", "noopener noreferrer");
  expect(await page.title()).toBe(title);
  await expectNoSidewaysScroll(page);

  // The name leads to the POI's page, where the same holds.
  await popup(page).getByRole("link", { name, exact: true }).click();
  await expect(heading(page)).toHaveText(name);
  await expect(main(page)).toContainText("<script>document.title='hacked'</script>");
  await expect(main(page).locator("img[src='x'], main script")).toHaveCount(0);
  expect(await page.title()).toBe(title);
  await expectNoSidewaysScroll(page);
});

/** Drags the marker with this name over the map, the way a mouse does it. */
async function drag(page: Page, name: string, right: number, down: number) {
  await expectMarker(page, name);
  const box = (await marker(page, name).boundingBox())!;
  const from = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + right, from.y + down, { steps: 8 });
  await page.mouse.up();
}

test("dragging a POI marker saves its new coordinates; home and stays cannot be dragged; a move that fails puts the marker back", async ({ page }) => {
  const tripUrl = await newTrip(page);
  await add(page, tripUrl, "stays", berk);
  expect((await page.request.put(`/api${tripUrl}/home`, { data: { name: "Thuis", lat: 52.0907, lon: 5.1214 } })).status()).toBe(200);
  const poi = await add(page, tripUrl, "pois", { ...museum, source: "coordinates" });
  await page.goto(tripUrl);
  await openTab(page, t.title);
  await expectMapReady(page);
  await expect(unassigned(page).getByRole("listitem")).toHaveText([`${berk.place.name}: 111.2 km`]);

  // Only the POI can be dragged.
  await expectMarker(page, museum.place.name);
  await expect(marker(page, museum.place.name)).toHaveClass(/leaflet-marker-draggable/);
  await expect(marker(page, berk.place.name)).not.toHaveClass(/leaflet-marker-draggable/);
  await expect(marker(page, "Thuis")).not.toHaveClass(/leaflet-marker-draggable/);

  // To the right and up: further east and north, so closer to the stay. Everything else stays as it was.
  await drag(page, museum.place.name, 30, -40);
  await expect.poll(async () => (await pois(page, tripUrl))[0].source).toBe("map-click");
  const [moved] = await pois(page, tripUrl);
  expect(moved.place.lon).toBeGreaterThan(museum.place.lon);
  expect(moved.place.lat).toBeGreaterThan(museum.place.lat);
  expect(moved).toMatchObject({ id: poi.id, place: { name: museum.place.name }, category: "museum", url: museum.url, notes: museum.notes, stayId: null });
  // The list follows without a reload: the distance is no longer the one of before.
  await expect(unassigned(page).getByRole("listitem")).not.toHaveText([`${berk.place.name}: 111.2 km`]);
  await expect(unassigned(page).getByRole("listitem")).toHaveText([new RegExp(`^${berk.place.name}: \\d+\\.\\d km$`)]);
  await expect(main(page).getByRole("alert")).toHaveCount(0);
  await expectNoSidewaysScroll(page);
  // And after one: the marker is where it was dropped.
  await page.reload();
  await expectMapReady(page);
  await expectMarker(page, museum.place.name);
  const dropped = (await marker(page, museum.place.name).boundingBox())!;

  // A move that cannot be saved: the marker goes back and a message says so.
  await page.route("**/api/trips/*/pois/*", (route) =>
    route.request().method() === "PUT" ? route.fulfill({ status: 500, json: { code: "internal_error" } }) : route.continue(),
  );
  await drag(page, museum.place.name, -50, 30);
  await expect(main(page).getByRole("alert")).toHaveText(`${t.moveFailed} ${en.errors.unknown}`);
  await expect.poll(async () => (await marker(page, museum.place.name).boundingBox())!.x).toBeCloseTo(dropped.x, 0);
  expect((await marker(page, museum.place.name).boundingBox())!.y).toBeCloseTo(dropped.y, 0);
  expect((await pois(page, tripUrl))[0]).toEqual(moved);
  await expectNoSidewaysScroll(page);
});

const shownTiles = (page: Page) =>
  maps(page).locator(".leaflet-tile-container:not([style*='opacity: 0']) img.leaflet-tile-loaded");
/** The zoom level of the tiles the map shows now. */
const shownZoom = (page: Page) =>
  shownTiles(page).evaluateAll((images) => [...new Set(images.map((image) => new URL((image as HTMLImageElement).src).pathname.split("/")[2]))].join());

test("a POI that is dragged while the map is zoomed in on it stays in view: the map does not jump back to the whole trip", async ({ page }) => {
  const tripUrl = await newTrip(page);
  await add(page, tripUrl, "stays", berk);
  await add(page, tripUrl, "pois", museum);
  await page.goto(tripUrl);
  await openTab(page, t.title);
  await expectMapReady(page);
  await expectMarker(page, museum.place.name);
  await marker(page, museum.place.name).click();
  await popup(page).getByRole("button", { name: en.map.zoomToPlace }).click();
  await expect.poll(() => shownZoom(page)).toBe("13");
  await expect(marker(page, berk.place.name)).not.toBeInViewport();
  // The popup is in the way of the marker: a click on the map beside it closes it.
  const container = maps(page).locator(".leaflet-container");
  await container.click({ position: { x: 30, y: (await container.boundingBox())!.height - 30 } });
  await expect(popup(page)).toHaveCount(0);

  await drag(page, museum.place.name, 40, 40);
  await expect.poll(async () => (await pois(page, tripUrl))[0].place.lat).toBeLessThan(museum.place.lat);
  // The list has the new distance, so the page has its new data; the map is where it was.
  await expect(unassigned(page).getByRole("listitem")).not.toHaveText([`${berk.place.name}: 111.2 km`]);
  await expect(marker(page, museum.place.name)).toBeInViewport();
  await expect(marker(page, berk.place.name)).not.toBeInViewport();
  expect(await shownZoom(page)).toBe("13");
});

test("the POIs tab lists every POI: per stay in date order, by day and in the day's order, then those without a stay", async ({ page }) => {
  const tripUrl = await newTrip(page);
  const long = "Een heel lange naam van een plek aan het water met-een-woord-dat-nergens-afgebroken-kan-worden";
  // The later stay first: the groups are in date order all the same.
  const maasId = (await add(page, tripUrl, "stays", maas)).id;
  const berkId = (await add(page, tripUrl, "stays", berk)).id;
  await add(page, tripUrl, "stays", { ...berk, place: { ...berk.place, name: "Leeg verblijf" }, arrivalDate: "2026-07-14", departureDate: "2026-07-16" });
  const longStay = "Camping met een heel lange naam aan het water met-een-woord-dat-nergens-afgebroken-kan-worden";
  const longStayId = (await add(page, tripUrl, "stays", { ...berk, place: { ...berk.place, name: longStay }, arrivalDate: "2026-07-16", departureDate: "2026-07-18" })).id;
  const poi = (name: string, stayId: string | null) => add(page, tripUrl, "pois", { ...museum, place: { ...museum.place, name }, stayId });
  await poi("Los", null);
  await poi("Brug", maasId);
  await poi("Molen", longStayId);
  await poi("Zonder dag", berkId);
  const onDay = async (name: string, day: string) => {
    const { id } = await poi(name, berkId);
    expect((await page.request.put(`/api${tripUrl}/pois/${id}/day`, { data: { day } })).status()).toBe(200);
    return id;
  };
  const second = await onDay("Tweede", "2026-07-06");
  const first = await onDay(long, "2026-07-06");
  await onDay("Dag eerder", "2026-07-05");
  expect((await page.request.put(`/api${tripUrl}/stays/${berkId}/days/2026-07-06`, { data: { poiIds: [first, second] } })).status()).toBe(200);
  await page.goto(tripUrl);
  await expectMapReady(page);
  // Opening the tab asks the app for no travel times or other data.
  const asked: string[] = [];
  page.on("request", (request) => new URL(request.url()).pathname.startsWith("/api/") && asked.push(request.url()));
  await openTab(page, t.title);

  const panel = main(page).getByRole("tabpanel", { name: t.title, exact: true });
  await expect(panel.getByRole("heading", { level: 2 })).toHaveText([berk.place.name, maas.place.name, longStay, t.unassigned]);
  await expect(panel.getByText(berkDates, { exact: true })).toBeVisible();
  await expect(panel.getByText(maasDates, { exact: true })).toBeVisible();
  const category = poiCategories.museum.en;
  await expect(atBerk(page)).toHaveText([`Dag eerder${category}Jul 5, 2026`, `${long}${category}Jul 6, 2026`, `Tweede${category}Jul 6, 2026`, `Zonder dag${category}`]);
  await expectGoogleMapsLinkInEachRow(atBerk(page));
  await expect(atMaas(page)).toHaveText([`Brug${category}`]);
  await expect(listed(page, `${longStay} (Jul 16, 2026 – Jul 18, 2026)`)).toHaveText([`Molen${category}`]);
  // Only a POI without a stay shows how far it is from each stay, one without POIs included.
  await expect(unassigned(page)).toHaveCount(1);
  await expect(unassigned(page).getByRole("listitem")).toHaveCount(4);
  await expectNoSidewaysScroll(page);
  expect(asked).toEqual([]);

  // The heading of a group leads to its stay.
  await panel.getByRole("heading", { name: maas.place.name }).getByRole("link").click();
  await expect(page).toHaveURL(`${tripUrl}/stays/${maasId}`);
});

test("several POIs are selected in a long list and assigned to a stay in one go; the bar stays in view and the list then shows them in their new group", async ({ page }, testInfo) => {
  test.setTimeout(60_000);
  const tripUrl = await newTrip(page);
  const berkId = (await add(page, tripUrl, "stays", berk)).id;
  const maasId = (await add(page, tripUrl, "stays", maas)).id;
  // De Berk has the first one, planned on a day, and Hotel Maas one; 40 have no stay.
  const long = "Een heel lange naam van een plek aan het water met-een-woord-dat-nergens-afgebroken-kan-worden";
  const names = Array.from({ length: 40 }, (_, index) => (index === 0 ? long : `Plek ${index + 1}`));
  const poi = (name: string, stayId: string | null) => add(page, tripUrl, "pois", { ...museum, place: { ...museum.place, name }, stayId });
  const strand = await poi("Strand", berkId);
  expect((await page.request.put(`/api${tripUrl}/pois/${strand.id}/day`, { data: { day: "2026-07-06" } })).status()).toBe(200);
  await poi("Brug", maasId);
  for (const name of names) await poi(name, null);
  await page.goto(`${tripUrl}?tab=pois`);

  const checkbox = (name: string) => main(page).getByRole("checkbox", { name, exact: true });
  const groupOf = (name: string) => checkbox(t.selectGroup.replace("{group}", name));
  const bar = main(page).locator("[data-assign-bar]");
  const assign = button(page, t.assign);
  await button(page, t.select).click();
  await expect(groupOf(`${berk.place.name} (${berkDates})`)).toBeFocused();
  await expect(assign).toBeDisabled();
  await expectNoSidewaysScroll(page);

  // By keyboard: the next stops are the group's name, then the first POI's checkbox.
  if (testInfo.project.name === "desktop") {
    await page.keyboard.press("Tab");
    await page.keyboard.press("Tab");
    await expect(checkbox("Strand")).toBeFocused();
    await page.keyboard.press("Space");
  } else await checkbox("Strand").locator("..").tap();
  await expect(checkbox("Strand")).toBeChecked();
  // A thumb's target, as large as a button.
  const target = (await checkbox("Strand").locator("..").boundingBox())!;
  expect([target.width, target.height]).toEqual([36, 36]);

  // Halfway the list the bar is in view, and covers nothing at its end.
  const row = (name: string) => unassigned(page).filter({ has: page.getByRole("checkbox", { name, exact: true }) });
  await row("Plek 20").scrollIntoViewIfNeeded();
  await expect(bar).toBeInViewport({ ratio: 1 });
  // A tap on the row, beside its link, selects it.
  await row("Plek 20").getByText(poiCategories.museum.en).click();
  await expect(checkbox("Plek 20")).toBeChecked();
  await expect(groupOf(t.unassigned)).toBeChecked({ indeterminate: true });
  await expect(bar).toContainText(t.selected.replace("{count}", "2"));
  await page.evaluate(() => document.querySelector("[data-assign-bar]")!.closest("section")!.scrollIntoView({ block: "end" }));
  const [last, atEnd] = [(await row("Plek 40").boundingBox())!, (await bar.boundingBox())!];
  expect(last.y + last.height).toBeLessThanOrEqual(atEnd.y);
  // What gets the focus is not under the bar.
  await page.evaluate(() => document.querySelector("[data-assign-bar]")!.closest("section")!.scrollIntoView());
  if (testInfo.project.name === "desktop") {
    for (let step = 0; step < 30; step++) {
      await page.keyboard.press("Tab");
      const [focused, top] = await page.evaluate(() => [document.activeElement!.getBoundingClientRect().bottom, document.querySelector("[data-assign-bar]")!.getBoundingClientRect().top]);
      if (await bar.evaluate((element) => element.contains(document.activeElement))) break;
      expect(focused).toBeLessThanOrEqual(top!);
    }
  }

  // Nor while the bar is higher, with a message; on a phone too, where the bar's parts are under each other.
  await page.getByLabel(t.assignTo).selectOption({ label: t.unassigned });
  await page.route(/\/pois\/stay$/, (route) => route.fulfill({ status: 400, json: { code: "validation_failed", field: "poiIds", reason: "invalid" } }), { times: 1 });
  const height = (await bar.boundingBox())!.height;
  await assign.click();
  await expect(main(page).getByRole("alert")).toBeVisible();
  // Once the page has its new data.
  await expect(assign).toBeEnabled({ timeout: 15_000 });
  expect((await bar.boundingBox())!.height).toBeGreaterThan(height);
  for (const name of ["Plek 10", "Plek 20", "Plek 30"]) {
    // Under the bar, where nobody sees it, whether the page or the tab's panel is what scrolls.
    const target = checkbox(name).locator("..");
    await target.evaluate((element) => {
      const below = element.getBoundingClientRect().top - document.querySelector("[data-assign-bar]")!.getBoundingClientRect().top;
      const panel = element.closest('[role="tabpanel"]')!;
      (panel.scrollHeight > panel.clientHeight ? panel : document.scrollingElement!).scrollTop += below - 10;
    });
    const top = (await bar.boundingBox())!.y;
    expect((await target.boundingBox())!.y).toBeGreaterThan(top);
    await checkbox(name).focus();
    await expect.poll(async () => {
      const box = (await target.boundingBox())!;
      return box.y + box.height;
    }).toBeLessThanOrEqual(top);
  }

  // The whole group, and the one that is at De Berk already is left out.
  await groupOf(t.unassigned).locator("..").click();
  await checkbox("Strand").locator("..").click();
  await expect(checkbox("Strand")).not.toBeChecked();
  await expect(bar).toContainText(t.selected.replace("{count}", "40"));
  await page.getByLabel(t.assignTo).selectOption({ label: `${berk.place.name} (${berkDates})` });
  await expectNoSidewaysScroll(page);
  // One request to the app, and nothing that works out travel times.
  const asked: string[] = [];
  page.on("request", (request) => new URL(request.url()).pathname.startsWith("/api/") && asked.push(`${request.method()} ${new URL(request.url()).pathname}`));
  await assign.click();
  const message = main(page).getByRole("status").filter({ hasText: t.assignedPois.replace("{count}", "40").replace("{stay}", `${berk.place.name} (${berkDates})`) });
  await expect(message).toBeInViewport();
  await expect(main(page).getByRole("checkbox")).toHaveCount(0);
  await expect(button(page, t.select)).toBeFocused();
  await expect(atBerk(page)).toHaveCount(41);
  await expect(atMaas(page)).toHaveCount(1);
  await expect(unassigned(page)).toHaveCount(0);
  await expectNoSidewaysScroll(page);
  expect(asked).toEqual([`PUT /api${tripUrl}/pois/stay`]);
  // The one that was there keeps its day.
  await expect(atBerk(page).first()).toHaveText(`Strand${poiCategories.museum.en}Jul 6, 2026`);

  // The stay's page has them all, with the travel times that are worked out there.
  await page.goto(`${tripUrl}/stays/${berkId}`);
  await expect(listed(page, t.title)).toHaveCount(41);
  await expect(listed(page, t.title).filter({ hasText: toMuseum })).toHaveCount(41);
  // Without them it still has them all, with a message.
  await page.route(/\/travel-times$/, (route) => route.abort());
  await page.reload();
  await expect(main(page).getByRole("alert")).toHaveText(en.travelTimes.someUnavailable);
  await expect(listed(page, t.title)).toHaveCount(41);
});

test("POIs that have a stay are moved together to another or to none; when one is gone nothing changes, a message says so and the selection is kept", async ({ page }) => {
  const tripUrl = await newTrip(page);
  const berkId = (await add(page, tripUrl, "stays", berk)).id;
  const maasId = (await add(page, tripUrl, "stays", maas)).id;
  const poi = (name: string) => add(page, tripUrl, "pois", { ...museum, place: { ...museum.place, name }, stayId: berkId });
  const added = [await poi("Strand"), await poi("Molen"), await poi("Kasteel")];
  await page.goto(`${tripUrl}?tab=pois`);
  const checkbox = (name: string) => main(page).getByRole("checkbox", { name, exact: true });
  const tick = (name: string) => checkbox(name).locator("..").click();
  const stays = async () => (await pois(page, tripUrl)).map((each) => each.stayId);

  // Cancel changes nothing.
  await button(page, t.select).click();
  await tick("Strand");
  await button(page, t.cancel).click();
  await expect(main(page).getByRole("checkbox")).toHaveCount(0);
  expect(await stays()).toEqual([berkId, berkId, berkId]);

  await button(page, t.select).click();
  for (const name of ["Strand", "Molen"]) await tick(name);
  await page.getByLabel(t.assignTo).selectOption(maasId);
  // Someone else deletes one of them.
  expect((await page.request.delete(`/api${tripUrl}/pois/${added[1]!.id}`, { data: {} })).status()).toBe(204);
  await button(page, t.assign).click();
  await expect(main(page).getByRole("alert")).toHaveText(`${t.assignFailed} ${t.invalid.poiIds}`);
  expect(await stays()).toEqual([berkId, berkId]);
  await expect(checkbox("Molen")).toHaveCount(0);
  await expect(checkbox("Strand")).toBeChecked();
  await expectNoSidewaysScroll(page);

  await button(page, t.assign).click();
  await expect(main(page).getByRole("status").filter({ hasText: t.assignedPoi.replace("{stay}", `${maas.place.name} (${maasDates})`) })).toBeVisible();
  await expect(atMaas(page)).toHaveText([`Strand${poiCategories.museum.en}`]);
  await expect(atBerk(page)).toHaveText([`Kasteel${poiCategories.museum.en}`]);

  await button(page, t.select).click();
  for (const name of ["Strand", "Kasteel"]) await tick(name);
  await page.getByLabel(t.assignTo).selectOption({ label: t.unassigned });
  await button(page, t.assign).click();
  await expect(main(page).getByRole("status").filter({ hasText: t.unassignedPois.replace("{count}", "2") })).toBeVisible();
  await expect(unassigned(page)).toHaveCount(2);
  expect(await stays()).toEqual([null, null]);
});

test("removing a stay that has POIs says how many are kept, and they become unassigned", async ({ page }) => {
  const tripUrl = await newTrip(page);
  const berkId = (await add(page, tripUrl, "stays", berk)).id;
  const maasId = (await add(page, tripUrl, "stays", maas)).id;
  await add(page, tripUrl, "pois", { ...museum, stayId: berkId });
  await add(page, tripUrl, "pois", { ...museum, place: { ...museum.place, name: "Bakker" }, category: "shop", stayId: berkId });
  await add(page, tripUrl, "pois", { ...museum, place: { ...museum.place, name: "Parkeerplaats Maas" }, category: "parking", stayId: maasId });
  await page.goto(tripUrl);
  await openTab(page, t.title);
  await expect(atBerk(page)).toHaveCount(2);
  await expect(atMaas(page)).toHaveCount(1);
  await expect(unassigned(page)).toHaveCount(0);

  await page.goto(`${tripUrl}/stays/${berkId}`);
  // Both are as far from the stay: in order of their names.
  await expect(listed(page, t.title)).toHaveText([`Bakker${poiCategories.shop.en}${toMuseum}`, `${museum.place.name}${poiCategories.museum.en}${toMuseum}`]);
  await expectGoogleMapsLinkInEachRow(listed(page, t.title));
  await button(page, en.stays.remove).click();
  // The confirmation names the stay and the number of POIs that lose their stay.
  const question = en.stays.removeConfirmPois.replace("{count}", "2").replace("{name}", () => berk.place.name);
  expect(question).toContain("2 POIs are kept and become unassigned");
  await expect(main(page).getByText(question, { exact: true })).toBeVisible();
  await expectNoSidewaysScroll(page);
  await button(page, en.stays.removeConfirmed).click();
  await expect(page).toHaveURL(`${tripUrl}?tab=stays`);
  await openTab(page, t.title);

  // Kept, unassigned, each with its distance to the stay that is left; the POI of the other stay stays there.
  await expect(atBerk(page)).toHaveCount(0);
  await expect(atMaas(page)).toHaveText([`Parkeerplaats Maas${poiCategories.parking.en}`]);
  await expect(unassigned(page).locator("> div")).toHaveText([`${museum.place.name}${poiCategories.museum.en}`, `Bakker${poiCategories.shop.en}`]);
  await expectGoogleMapsLinkInEachRow(unassigned(page));
  await expect(unassigned(page).first().getByRole("listitem")).toHaveText([new RegExp(`^${maas.place.name}: \\d+\\.\\d km$`)]);
  expect((await pois(page, tripUrl)).map((poi) => poi.stayId)).toEqual([null, null, maasId]);
  await expectNoSidewaysScroll(page);

  // A stay with one POI says "1 POI".
  await page.goto(`${tripUrl}/stays/${maasId}`);
  await button(page, en.stays.remove).click();
  await expect(main(page).getByText(en.stays.removeConfirmPoi.replace("{name}", () => maas.place.name), { exact: true })).toBeVisible();
});

test("someone else's POIs show nothing: not the POI's page, not the page for a new one", async ({ page, browser, request }, testInfo) => {
  const tripUrl = await newTrip(page);
  const { id } = await add(page, tripUrl, "pois", museum);
  const stranger = await createUser(request, testInfo, "stranger");
  const other = await browser.newContext({ locale: "en-GB" });
  try {
    const otherPage = await other.newPage();
    await logInAs(otherPage, stranger.username, stranger.password);
    await expect(otherPage).toHaveURL("/");
    for (const address of [`${tripUrl}/pois/${id}`, `${tripUrl}/pois/new`, tripUrl]) {
      await otherPage.goto(address);
      await expect(main(otherPage).getByRole("alert")).toHaveText(en.errors.not_found);
      await expect(main(otherPage)).not.toContainText(museum.place.name);
      await expect(main(otherPage).getByRole("button")).toHaveCount(0);
    }
  } finally {
    await other.close();
  }
  // For the owner a POI that the trip does not have looks the same.
  await page.goto(`${tripUrl}/pois/999999999999`);
  await expect(main(page).getByRole("alert")).toHaveText(en.errors.not_found);
});
