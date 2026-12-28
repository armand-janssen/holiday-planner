import { expect, type Locator, type Page } from "@playwright/test";
import en from "../../locales/en.json" with { type: "json" };
import { createTrip, createUser, expectNoSidewaysScroll, logIn, openTab, test } from "../helpers.ts";

test.use({ locale: "en-GB" });

// The link to Google Maps is only a link: nothing is fetched from Google, and the test never
// follows it. The `test` of helpers.ts fails a test whose pages ask anything from another machine.

const main = (page: Page) => page.getByRole("main");
const map = (page: Page) => main(page).getByRole("region", { name: en.map.label });
const popup = (page: Page) => map(page).locator(".leaflet-popup");
const listed = (page: Page, list: string) => main(page).getByRole("list", { name: list, exact: true }).locator("> li");
type Place = { name: string; lat: number; lon: number };
/** The link to Google Maps of this place: named after it, so the links of a page are told apart. */
const toGoogleMaps = (within: Locator, place: Place) =>
  within.getByRole("link", { name: en.map.openPlaceInGoogleMaps.replace("{name}", () => place.name), exact: true });

/** The one link to Google Maps of this place in `within` shows the same icon as every other, without text in the default theme (FR-74), and shows this location in Google Maps in a new tab. */
async function expectLocation(within: Locator, place: Place, location: string) {
  const link = toGoogleMaps(within, place);
  await expect(link).toBeVisible();
  await expect(link).toHaveText("");
  await expect(link.locator("svg.lucide-navigation")).toBeVisible();
  await expect(link).toHaveAttribute("href", `https://www.google.com/maps/search/?api=1&query=${location}`);
  await expect(link).toHaveAttribute("target", "_blank");
  await expect(link).toHaveAttribute("rel", "noopener noreferrer");
}

/** Opens the page afresh and then the popup of the marker with this name. */
async function openPopup(page: Page, address: string, name: string) {
  await page.goto(address);
  await expect(map(page).locator("img.leaflet-tile-loaded").first()).toBeVisible();
  await map(page).scrollIntoViewIfNeeded();
  await map(page).getByRole("button", { name, exact: true }).click();
  await expect(popup(page)).toContainText(name);
}

// Far enough apart that no marker covers another on the map of the whole trip. Brest is west of Greenwich.
const home: Place = { name: "Thuis", lat: 50.8514, lon: 5.691 };
const stay = { name: "Camping Groningen", lat: 53.2194, lon: 6.5665 };
const unassigned = { name: "Phare de Brest", lat: 48.39, lon: -4.4861 };
const assigned = { name: "Museum Zwolle", lat: 52.5168, lon: 6.083 };
const to = { home: "50.85140,5.69100", stay: "53.21940,6.56650", unassigned: "48.39000,-4.48610", assigned: "52.51680,6.08300" };

test("home, every stay and every POI have a link that shows that place in Google Maps: in the lists, on their pages and in the marker details", async ({ page, request }, testInfo) => {
  const user = await createUser(request, testInfo, "maps");
  await logIn(page, user.username, user.password);
  await expect(page).toHaveURL("/");
  const tripUrl = await createTrip(page, "Zomer");
  const add = async (kind: "stays" | "pois", data: object) => {
    const added = await page.request.post(`/api${tripUrl}/${kind}`, { data });
    expect(added.status()).toBe(201);
    return (await added.json()).id as string;
  };
  expect((await page.request.put(`/api${tripUrl}/home`, { data: home })).status()).toBe(200);
  const stayId = await add("stays", { type: "camping", place: stay, arrivalDate: "2026-07-05", departureDate: "2026-07-08" });
  const poi = { category: "museum", url: null, notes: null, source: "coordinates" };
  const unassignedId = await add("pois", { ...poi, place: unassigned, stayId: null });
  await add("pois", { ...poi, place: assigned, stayId });

  // The trip's page: home, the list of stays and the POIs, per stay and without one.
  await page.goto(tripUrl);
  await expectLocation(main(page).locator("section").filter({ has: page.getByRole("heading", { name: en.home.title, exact: true }) }), home, to.home);
  await openTab(page, en.stays.title);
  await expect(listed(page, en.stays.title)).toHaveCount(1);
  await expectLocation(listed(page, en.stays.title), stay, to.stay);
  await openTab(page, en.pois.title);
  await expect(listed(page, en.pois.unassigned)).toHaveCount(1);
  await expectLocation(listed(page, en.pois.unassigned), unassigned, to.unassigned);
  await expectLocation(main(page).getByRole("list", { name: new RegExp(`^${stay.name} `) }), assigned, to.assigned);
  await expectNoSidewaysScroll(page);

  // The marker details on the trip's map.
  for (const [place, location] of [[home, to.home], [stay, to.stay], [unassigned, to.unassigned], [assigned, to.assigned]] as const) {
    await openPopup(page, tripUrl, place.name);
    await expectLocation(popup(page), place, location);
    await expectNoSidewaysScroll(page);
  }

  // The stay's page: the stay itself, the list of its POIs, and its marker.
  const stayUrl = `${tripUrl}/stays/${stayId}`;
  await page.goto(stayUrl);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(stay.name);
  await expect(listed(page, en.pois.title)).toHaveCount(1);
  await expectLocation(listed(page, en.pois.title), assigned, to.assigned);
  // The stay's own link, next to the one of its POI.
  await expectLocation(main(page), stay, to.stay);
  await expectNoSidewaysScroll(page);
  await openPopup(page, stayUrl, stay.name);
  await expectLocation(popup(page), stay, to.stay);

  // The POI's page: the POI itself, and its marker.
  const poiUrl = `${tripUrl}/pois/${unassignedId}`;
  await page.goto(poiUrl);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(unassigned.name);
  await expectLocation(main(page), unassigned, to.unassigned);
  await expectNoSidewaysScroll(page);
  await openPopup(page, poiUrl, unassigned.name);
  await expectLocation(popup(page), unassigned, to.unassigned);
  await expectNoSidewaysScroll(page);
});

/** Where an element is on the page, and where the middle of its first line of text is. */
const place = (element: Locator) =>
  element.evaluate((node) => {
    const range = document.createRange();
    range.selectNodeContents(node);
    const line = range.getClientRects()[0]!;
    const { left, right, top, bottom, width, height } = node.getBoundingClientRect();
    return { left, right, top, bottom, width, height, middle: (top + bottom) / 2, firstLine: (line.top + line.bottom) / 2 };
  });

// #211: a theme that shows its row actions with their text, and one that shows the icon alone.
for (const theme of ["beach", "default"]) {
  test(`in the ${theme} theme the buttons of a list that show a place on the map and the links to Google Maps are icons, each exactly under each other at the right edge, level with the name, in light and dark mode`, async ({ page, request }, testInfo) => {
    const user = await createUser(request, testInfo, "maps-list");
    await logIn(page, user.username, user.password);
    await expect(page).toHaveURL("/");
    expect((await page.request.put("/api/auth/me", { data: { theme } })).status()).toBe(200);
    const tripUrl = await createTrip(page, "Zomer");
    const add = async (kind: "stays" | "pois", data: object) => {
      const added = await page.request.post(`/api${tripUrl}/${kind}`, { data });
      expect(added.status()).toBe(201);
      return (await added.json()).id as string;
    };
    const long = "Een heel lange naam van een plek aan het water met-een-woord-dat-nergens-afgebroken-kan-worden";
    const stayId = await add("stays", { type: "camping", place: stay, arrivalDate: "2026-07-05", departureDate: "2026-07-08" });
    await add("stays", { type: "hotel", place: { ...home, name: long }, arrivalDate: "2026-07-08", departureDate: "2026-07-12" });
    const poi = { category: "museum", url: null, notes: null, source: "coordinates" };
    for (const at of [null, stayId]) for (const name of ["Brug", long, "Museum Zwolle"]) await add("pois", { ...poi, place: { ...assigned, name }, stayId: at });

    /** The rows of this list have their link where it belongs, and with `shows` the button that shows the place on the map before it. */
    const expectInLine = async (rows: Locator, count: number, shows = true) => {
      await expect(rows).toHaveCount(count);
      const edges: number[] = [];
      const showEdges: number[] = [];
      for (const row of await rows.all()) {
        const [name, link] = [row.getByRole("link").first(), row.getByRole("link", { name: new RegExp(`^${en.map.openInGoogleMaps}: `) })];
        await expect(link).toHaveText("");
        const [rowAt, nameAt, linkAt] = [await place(row), await place(name), await place(link)];
        edges.push(linkAt.left);
        // The one button size, square, inside its row.
        expect([linkAt.width, linkAt.height]).toEqual([36, 36]);
        expect(linkAt.top).toBeGreaterThanOrEqual(rowAt.top);
        expect(linkAt.bottom).toBeLessThanOrEqual(rowAt.bottom);
        expect(rowAt.right - linkAt.right).toBeLessThanOrEqual(8);
        // Beside the name's first line, however many lines it has.
        expect(nameAt.right).toBeLessThanOrEqual(linkAt.left);
        const show = row.getByRole("button", { name: new RegExp(`^${en.timeline.showOnMap}: `) });
        await expect(show).toHaveCount(shows ? 1 : 0);
        if (shows) {
          await expect(show).toHaveText("");
          await expect(show.locator("svg.lucide-locate-fixed")).toBeVisible();
          const showAt = await place(show);
          showEdges.push(showAt.left);
          expect([showAt.width, showAt.height, showAt.top]).toEqual([36, 36, linkAt.top]);
          expect(nameAt.right).toBeLessThanOrEqual(showAt.left);
          expect(showAt.right).toBeLessThan(linkAt.left);
        }
        expect(Math.abs(linkAt.middle - nameAt.firstLine)).toBeLessThanOrEqual(2);
      }
      expect(new Set(edges).size).toBe(1);
      if (shows) expect(new Set(showEdges).size).toBe(1);
      await expectNoSidewaysScroll(page);
    };

    for (const colorScheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme });
      await page.goto(`${tripUrl}?tab=stays`);
      await expectInLine(listed(page, en.stays.title), 2);
      // The link makes a row no higher than its facts, with the row's own padding and line.
      for (const row of await listed(page, en.stays.title).all())
        expect((await place(row)).height - (await place(row.locator("> div"))).height).toBeLessThanOrEqual(17);
      await openTab(page, en.pois.title);
      await expectInLine(listed(page, en.pois.unassigned), 3);
      await expectInLine(main(page).getByRole("list", { name: new RegExp(`^${stay.name} `) }).locator("> li"), 3);
      await expect(main(page).getByText(en.pois.straightLine, { exact: true })).toBeVisible();

      // Quieter than the name's link and the button to add a POI, but with an edge.
      const link = toGoogleMaps(listed(page, en.pois.unassigned), { ...assigned, name: "Brug" });
      const css = (element: Locator, name: string) => element.evaluate((node, name) => getComputedStyle(node).getPropertyValue(name), name);
      expect(await css(link, "border-top-width")).toBe("1px");
      expect(await css(link, "background-color")).toBe("rgba(0, 0, 0, 0)");
      expect(await css(link, "color")).toBe(await css(main(page).getByText(en.pois.straightLine, { exact: true }), "color"));
    }

    if (testInfo.project.name === "desktop") {
      // What it does is its tooltip, for the mouse and the keyboard.
      const link = toGoogleMaps(listed(page, en.pois.unassigned), { ...assigned, name: "Brug" });
      const tooltip = page.getByRole("tooltip", { name: en.map.openInGoogleMaps, exact: true });
      // In view first, and the scroll event past, which comes on the next frame: a tooltip closes when what is around it scrolls.
      await link.scrollIntoViewIfNeeded();
      await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
      await link.hover();
      await expect(tooltip).toBeVisible();
      await page.mouse.move(0, 0);
      await expect(tooltip).toBeHidden();
      await listed(page, en.pois.unassigned).getByRole("link", { name: "Brug", exact: true }).focus();
      // First the button that shows it on the map, with a tooltip of its own.
      await page.keyboard.press("Tab");
      await expect(listed(page, en.pois.unassigned).getByRole("button", { name: `${en.timeline.showOnMap}: Brug`, exact: true })).toBeFocused();
      await expect(page.getByRole("tooltip", { name: en.timeline.showOnMap, exact: true })).toBeVisible();
      await page.keyboard.press("Tab");
      await expect(link).toBeFocused();
      await expect(tooltip).toBeVisible();
    }

    // On the stay's page the list is the same, and the stay's own link has the theme's style.
    await page.goto(`${tripUrl}/stays/${stayId}`);
    await expectInLine(listed(page, en.pois.title), 3, false);
    await expect(toGoogleMaps(main(page), stay)).toHaveText(theme === "beach" ? en.map.openInGoogleMaps : "");
  });
}
