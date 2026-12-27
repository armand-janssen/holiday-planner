import { expect, type Locator, type Page } from "@playwright/test";
import en from "../../locales/en.json" with { type: "json" };
import { createTrip, createUser, expectFormRow, expectNoSidewaysScroll, logIn, openEditMode, openTab, test } from "../helpers.ts";

test.use({ locale: "en-GB" });

const t = en.crossings;

// Every test has a user of its own, logged in, and a trip from 4 to 18 July.
let tripUrl: string;
test.beforeEach(async ({ page, request }, testInfo) => {
  const user = await createUser(request, testInfo, "crossings");
  await logIn(page, user.username, user.password);
  await expect(page).toHaveURL("/");
  tripUrl = await createTrip(page, "Noorden");
});

const main = (page: Page) => page.getByRole("main");
const button = (page: Page, name: string) => main(page).getByRole("button", { name, exact: true });
const field = (page: Page, label: string) => page.getByLabel(label, { exact: true });
const step = (page: Page) => main(page).getByRole("heading", { level: 2 });
const link = (page: Page, name: string) => main(page).getByRole("link", { name, exact: true });
const map = (page: Page) => main(page).getByRole("region", { name: en.map.label });
/** The crossings in the Stays tab's list, each as one line of text. */
const listed = (page: Page) => main(page).getByRole("list", { name: t.title }).getByRole("listitem");
const kiel = { name: "Kiel", lat: 54.3233, lon: 10.1394 };
const goteborg = { name: "Göteborg", lat: 57.7089, lon: 11.9746 };
async function fillHarbour(page: Page, { name, lat, lon }: typeof kiel) {
  await field(page, en.places.coordinates).fill(`${lat}, ${lon}`);
  await field(page, en.places.name).fill(name);
}
const addThroughApi = async (page: Page, what: "stays" | "crossings", data: object) => expect((await page.request.post(`/api${tripUrl}/${what}`, { data })).status()).toBe(201);

test("an editor adds a night boat in two steps, going back and forth, and a ferry within one day; both are listed on the Stays tab", async ({ page }) => {
  await page.goto(`${tripUrl}?tab=stays`);
  await expect(main(page).getByText(t.empty, { exact: true })).toBeVisible();
  await expectNoSidewaysScroll(page);
  await main(page).getByRole("link", { name: t.add }).click();
  await expect(page).toHaveURL(`${tripUrl}/crossings/new`);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(t.newCrossing);

  // The departure harbour, found by searching and given a name of the user's own.
  await expect(step(page)).toHaveText(t.from);
  await expect(field(page, t.departureDate)).toHaveCount(0);
  await field(page, en.places.search).fill("museum");
  await main(page).getByRole("list", { name: en.places.results }).getByRole("button").first().click();
  await expect(field(page, en.places.name)).toHaveValue("Museumstraat");
  const address = await field(page, en.places.address).inputValue();
  await field(page, en.places.name).fill("Kiel terminal");
  await expectNoSidewaysScroll(page);
  await button(page, t.next).click();

  // The arrival harbour with the dates: from the trip's first day to the day after.
  await expect(step(page)).toHaveText(t.to);
  await expect(step(page)).toBeFocused();
  await expect(field(page, en.places.name)).toHaveValue("");
  await expect(field(page, t.departureDate)).toHaveValue("2026-07-04");
  await expect(field(page, t.arrivalDate)).toHaveValue("2026-07-05");
  await expectFormRow(page, [field(page, t.departureDate), field(page, t.departureTime)]);
  await expectFormRow(page, [field(page, t.arrivalDate), field(page, t.arrivalTime)]);
  await fillHarbour(page, goteborg);
  await field(page, t.departureTime).fill("18:45");
  await field(page, t.arrivalTime).fill("09:15");
  await expectNoSidewaysScroll(page);

  // Back and forth: everything is still there.
  await button(page, en.places.back).click();
  await expect(step(page)).toHaveText(t.from);
  await expect(field(page, en.places.name)).toHaveValue("Kiel terminal");
  await expect(field(page, en.places.address)).toHaveValue(address);
  await expect(field(page, en.places.search)).toHaveValue("");
  await button(page, t.next).click();
  await expect(field(page, en.places.name)).toHaveValue(goteborg.name);
  await expect(field(page, t.departureTime)).toHaveValue("18:45");
  await expect(field(page, t.arrivalTime)).toHaveValue("09:15");
  await button(page, en.places.save).click();
  await expect(page).toHaveURL(`${tripUrl}?tab=stays`);
  const boat = "Kiel terminal → GöteborgJul 4, 2026 18:45 – Jul 5, 2026 09:151 night on board";
  await expect(listed(page)).toHaveText([boat]);

  // The next one starts when the boat arrives. A departure after the arrival moves the arrival along.
  await main(page).getByRole("link", { name: t.add }).click();
  await fillHarbour(page, goteborg);
  await button(page, t.next).click();
  await fillHarbour(page, kiel);
  await expect(field(page, t.departureDate)).toHaveValue("2026-07-05");
  await field(page, t.departureDate).fill("2026-07-10");
  await expect(field(page, t.arrivalDate)).toHaveValue("2026-07-11");
  await expect(field(page, t.arrivalDate)).toHaveAttribute("min", "2026-07-10");
  await expect(field(page, t.arrivalDate)).toHaveAttribute("max", "2026-07-18");
  await field(page, t.arrivalDate).fill("2026-07-10");
  await button(page, en.places.save).click();
  await expect(page).toHaveURL(`${tripUrl}?tab=stays`);
  await expect(listed(page)).toHaveText([boat, "Göteborg → KielJul 10, 2026 – Jul 10, 2026"]);
  await expectNoSidewaysScroll(page);
  // Saved, not only shown.
  await page.reload();
  await expect(listed(page)).toHaveCount(2);
});

test("a crossing in a night of a stay is refused with a message, and so are a stay in a night on board and trip dates that leave a crossing outside", async ({ page }) => {
  await addThroughApi(page, "stays", { type: "camping", place: { name: "De Berk", lat: 58, lon: 12 }, arrivalDate: "2026-07-05", departureDate: "2026-07-09" });
  await page.goto(`${tripUrl}/crossings/new`);
  await fillHarbour(page, kiel);
  await button(page, t.next).click();
  await fillHarbour(page, goteborg);
  const alert = main(page).getByRole("alert");
  await field(page, t.departureDate).fill("2026-07-08");
  await button(page, en.places.save).click();
  await expect(alert).toHaveText(en.errors.crossing_overlaps);
  await expectNoSidewaysScroll(page);
  // Arriving before the departure: said at the field.
  await field(page, t.arrivalDate).fill("2026-07-07");
  await button(page, en.places.save).click();
  await expect(field(page, t.arrivalDate)).toHaveAccessibleDescription(t.invalid.arrivalBeforeDeparture);
  await field(page, t.departureDate).fill("2026-07-04");
  await field(page, t.arrivalDate).fill("2026-07-05");
  await button(page, en.places.save).click();
  await expect(page).toHaveURL(`${tripUrl}?tab=stays`);
  await expect(listed(page)).toHaveCount(1);

  // The other way round: a stay in the night on board.
  await page.goto(`${tripUrl}/stays/new`);
  await fillHarbour(page, goteborg);
  await field(page, en.stays.arrivalDate).fill("2026-07-04");
  await field(page, en.stays.departureDate).fill("2026-07-05");
  await button(page, en.places.save).click();
  await expect(alert).toHaveText(en.errors.stay_overlaps_crossing);

  // And the trip's dates.
  await page.goto(tripUrl);
  await openEditMode(page);
  await field(page, en.trips.startDate).fill("2026-07-05");
  await button(page, en.trips.save).click();
  await expect(alert).toHaveText(en.errors.crossings_outside_trip);
});

test("cancelling a new crossing in either step saves nothing and opens the Stays tab", async ({ page }) => {
  await page.goto(`${tripUrl}/crossings/new`);
  await button(page, en.places.cancel).click();
  await expect(page).toHaveURL(`${tripUrl}?tab=stays`);
  await main(page).getByRole("link", { name: t.add }).click();
  await fillHarbour(page, kiel);
  await button(page, t.next).click();
  await button(page, en.places.cancel).click();
  await expect(page).toHaveURL(`${tripUrl}?tab=stays`);
  await expect(main(page).getByText(t.empty, { exact: true })).toBeVisible();
});

const nightBoat = {
  from: { ...kiel, address: "Hafenstrasse 1, 24103 Kiel" }, to: { ...goteborg, address: "Hamngatan 2, 411 14 Göteborg" },
  departureDate: "2026-07-04", arrivalDate: "2026-07-05", departureTime: "18:45", arrivalTime: "09:15",
};
const boatName = "Kiel → Göteborg";

test("a crossing has its own page, opened from the Stays tab: both harbours with their address and Google Maps link, dates, times, the night on board and the map", async ({ page, context, browserName }) => {
  await addThroughApi(page, "crossings", nightBoat);
  await page.goto(`${tripUrl}?tab=stays`);
  await link(page, boatName).click();
  await expect(page).toHaveURL(new RegExp(`${tripUrl}/crossings/\\d+$`));
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(boatName);
  await expect(main(page).getByText("Jul 4, 2026 18:45 – Jul 5, 2026 09:15", { exact: true })).toBeVisible();
  await expect(main(page).getByText("1 night on board", { exact: true })).toBeVisible();
  if (browserName === "chromium") await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  for (const [title, harbour, location] of [[t.from, nightBoat.from, "54.32330,10.13940"], [t.to, nightBoat.to, "57.70890,11.97460"]] as const) {
    const card = main(page).getByRole("region", { name: title, exact: true });
    await expect(card.getByText(harbour.name, { exact: true })).toBeVisible();
    await expect(card.getByText(harbour.address, { exact: true })).toBeVisible();
    await expect(card.getByRole("link", { name: `${en.map.openInGoogleMaps}: ${harbour.name}`, exact: true })).toHaveAttribute("href", `https://www.google.com/maps/search/?api=1&query=${location}`);
    await card.getByRole("button", { name: en.places.copyAddress }).focus();
    await page.keyboard.press("Enter");
    await expect(card.getByRole("status")).toHaveText(en.places.addressCopied);
    // The clipboard can be read back only where a test can give that permission.
    if (browserName === "chromium") expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(harbour.address);
  }
  // Both harbours are in view on the map.
  await map(page).scrollIntoViewIfNeeded();
  for (const { name } of [kiel, goteborg]) await expect(map(page).getByRole("button", { name, exact: true })).toBeInViewport();
  await expectNoSidewaysScroll(page);
  await link(page, "Noorden").click();
  await expect(page).toHaveURL(`${tripUrl}?tab=stays`);
});

test("an editor changes everything of a crossing: the form holds it as it is, a refusal and Cancel change nothing, and after saving its own page opens again", async ({ page }) => {
  await addThroughApi(page, "stays", { type: "camping", place: { name: "De Berk", lat: 58, lon: 12 }, arrivalDate: "2026-07-05", departureDate: "2026-07-09" });
  // Found by searching: its OpenStreetMap object and its text for Google Maps are saved with it.
  const found = { ...nightBoat.from, osm: { type: "W", id: 1000000001 }, mapsQuery: "Kiel, Hafenstrasse 1" };
  await addThroughApi(page, "crossings", { ...nightBoat, from: found });
  const saved = async () => (await (await page.request.get(`/api${tripUrl}/crossings`)).json())[0];
  const before = await saved();
  await page.goto(`${tripUrl}/crossings/${before.id}`);
  await button(page, t.edit).click();
  const form = main(page).locator("form");
  await expect(field(page, en.places.coordinates)).toHaveValue("54.32330, 10.13940");
  await expect(field(page, en.places.name)).toHaveValue("Kiel");
  await expect(field(page, en.places.address)).toHaveValue(nightBoat.from.address);
  // The picker's map is the only map.
  await expect(map(page)).toHaveCount(1);
  await expectNoSidewaysScroll(page);
  await form.getByRole("button", { name: t.next, exact: true }).click();
  await expect(field(page, en.places.name)).toHaveValue("Göteborg");
  for (const [label, value] of [[t.departureDate, "2026-07-04"], [t.departureTime, "18:45"], [t.arrivalDate, "2026-07-05"], [t.arrivalTime, "09:15"]] as const) await expect(field(page, label)).toHaveValue(value);
  await expectNoSidewaysScroll(page);

  // Into a night of the stay: refused in the form, and after Cancel the page is as it was.
  await field(page, t.arrivalDate).fill("2026-07-06");
  await button(page, en.places.save).click();
  await expect(main(page).getByRole("alert")).toHaveText(en.errors.crossing_overlaps);
  await button(page, en.places.cancel).click();
  await expect(form).toHaveCount(0);
  await expect(main(page).getByText("Jul 4, 2026 18:45 – Jul 5, 2026 09:15", { exact: true })).toBeVisible();
  expect(await saved()).toEqual(before);

  // Another arrival harbour without an address, other dates and no arrival time; the departure harbour is left alone.
  await button(page, t.edit).click();
  await button(page, t.next).click();
  await fillHarbour(page, { name: "Oslo", lat: 59.9, lon: 10.7 });
  await field(page, t.departureDate).fill("2026-07-09");
  await expect(field(page, t.arrivalDate)).toHaveValue("2026-07-10");
  await field(page, t.departureTime).fill("20:30");
  await field(page, t.arrivalTime).fill("");
  await button(page, en.places.save).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Kiel → Oslo");
  await expect(page).toHaveURL(`${tripUrl}/crossings/${before.id}`);
  await expect(main(page).getByText("Jul 9, 2026 20:30 – Jul 10, 2026", { exact: true })).toBeVisible();
  await expect(button(page, t.edit)).toBeVisible();
  await expect(main(page).getByRole("region", { name: t.to, exact: true }).getByRole("button", { name: en.places.copyAddress })).toHaveCount(0);
  expect(await saved()).toEqual({
    ...before, to: { name: "Oslo", lat: 59.9, lon: 10.7, osm: null, address: null, mapsQuery: null },
    departureDate: "2026-07-09", arrivalDate: "2026-07-10", departureTime: "20:30", arrivalTime: null,
  });

  // The departure harbour: its name emptied becomes its coordinates, its address emptied is none.
  await button(page, t.edit).click();
  await field(page, en.places.name).fill("");
  await field(page, en.places.address).fill("");
  await button(page, t.next).click();
  await button(page, en.places.save).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("54.32330, 10.13940 → Oslo");
  expect((await saved()).from).toEqual({ ...before.from, name: "54.32330, 10.13940", address: null });
  await expectNoSidewaysScroll(page);
});

test("removing a crossing asks first, naming it; then the Stays tab opens without it and its page is gone", async ({ page }) => {
  await addThroughApi(page, "crossings", nightBoat);
  await page.goto(`${tripUrl}?tab=stays`);
  await link(page, boatName).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(boatName);
  const crossingUrl = page.url();
  const question = main(page).getByText(t.removeConfirm.replace("{name}", () => boatName), { exact: true });
  await button(page, t.remove).click();
  await expect(question).toBeVisible();
  await expectNoSidewaysScroll(page);
  await button(page, t.cancel).click();
  await expect(question).toHaveCount(0);
  // Cancelling removed nothing.
  await page.reload();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(boatName);
  await button(page, t.remove).click();
  await button(page, t.removeConfirmed).click();
  await expect(page).toHaveURL(`${tripUrl}?tab=stays`);
  await expect(main(page).getByText(t.empty, { exact: true })).toBeVisible();
  await page.goto(crossingUrl);
  await expect(main(page).getByRole("alert")).toHaveText(en.errors.not_found);
});

test("someone else's crossing and one that does not exist show nothing but that it is not found", async ({ page, request }, testInfo) => {
  await addThroughApi(page, "crossings", nightBoat);
  const [{ id }] = await (await page.request.get(`/api${tripUrl}/crossings`)).json();
  await page.goto(`${tripUrl}/crossings/999999999999`);
  await expect(main(page).getByRole("alert")).toHaveText(en.errors.not_found);
  const stranger = await createUser(request, testInfo, "stranger");
  await page.context().clearCookies();
  await logIn(page, stranger.username, stranger.password);
  await expect(page).toHaveURL("/");
  await page.goto(`${tripUrl}/crossings/${id}`);
  await expect(main(page).getByRole("alert")).toHaveText(en.errors.not_found);
  await expect(main(page)).not.toContainText("Kiel");
  await expect(main(page).getByRole("button")).toHaveCount(0);
});

test("a reader sees the crossings and their page, with nothing to add, change or remove one", async ({ page, request }, testInfo) => {
  await addThroughApi(page, "crossings", { from: kiel, to: goteborg, departureDate: "2026-07-04", arrivalDate: "2026-07-05" });
  const invite = await page.request.post(`/api${tripUrl}/invites`, { data: { permission: "reader" } });
  const reader = await createUser(request, testInfo, "reader");
  await page.context().clearCookies();
  await logIn(page, reader.username, reader.password);
  await expect(page).toHaveURL("/");
  expect((await page.request.post(`/api/invites/${(await invite.json()).token}/accept`, { data: {} })).status()).toBe(200);
  await page.goto(tripUrl);
  await openTab(page, en.stays.title);
  await expect(listed(page)).toHaveText(["Kiel → GöteborgJul 4, 2026 – Jul 5, 20261 night on board"]);
  await expect(main(page).getByRole("link", { name: t.add })).toHaveCount(0);
  await expectNoSidewaysScroll(page);
  await link(page, boatName).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(boatName);
  await expect(map(page).getByRole("button", { name: kiel.name, exact: true })).toBeVisible();
  for (const name of [t.edit, t.remove]) await expect(button(page, name)).toHaveCount(0);
  await expect(main(page).locator(".leaflet-marker-draggable")).toHaveCount(0);
  await page.goto(`${tripUrl}/crossings/new`);
  await expect(main(page).getByRole("alert")).toHaveText(en.errors.forbidden);
  await expect(button(page, t.next)).toHaveCount(0);
});

const timeline = (page: Page) => main(page).getByRole("list", { name: en.timeline.label });
const setHome = async (page: Page) => expect((await page.request.put(`/api${tripUrl}/home`, { data: { name: "Thuis", lat: 52, lon: 5 } })).status()).toBe(200);
const vik = { name: "Camping Vik", lat: 58.5, lon: 12.3 };
/** The new stay starts on `arrival`; it is given the departure `departure`. */
const chooseStayDates = async (page: Page, arrival: string, departure: string) => {
  await expect(field(page, en.stays.arrivalDate)).toHaveValue(arrival);
  await field(page, en.stays.departureDate).fill(departure);
};
/** The whole journey: home, the drive to Kiel, the night boat, the drive to the first stay on day 2, its nights, and home. */
async function expectJourney(page: Page) {
  await expect(timeline(page).locator(":scope > li")).toHaveText([
    "Thuis",
    /^Thuis → Kiel[\d,.]+ km/,
    `${boatName}${t.crossing}Jul 4, 2026 – Jul 5, 20261 night on board`,
    /^Göteborg → Camping Vik[\d,.]+ km/,
    /^Camping Vik.*Jul 5, 2026 – Jul 18, 202613 nights$/,
    /^Camping Vik → Thuis[\d,.]+ km/,
    /^Thuis/,
  ]);
  await expectNoSidewaysScroll(page);
}

test("stay first: the first stay on day 2, then the boat from the gap of day 1; Cancel and saving open the timeline, and the harbours can be chosen in the route tool", async ({ page }) => {
  await setHome(page);
  await page.goto(`${tripUrl}/stays/new`);
  await fillHarbour(page, vik);
  await field(page, en.stays.arrivalDate).fill("2026-07-05");
  await chooseStayDates(page, "2026-07-05", "2026-07-18");
  await button(page, en.places.save).click();
  await expect(page).toHaveURL(`${tripUrl}?tab=stays`);

  await openTab(page, en.timeline.title);
  const addHere = timeline(page).getByRole("link", { name: en.timeline.addCrossingHere, exact: true });
  await expect(addHere).toHaveCount(1);
  await expectNoSidewaysScroll(page);
  await addHere.click();
  await expect(page).toHaveURL(`${tripUrl}/crossings/new?arrival=2026-07-04&departure=2026-07-05`);
  await button(page, en.places.cancel).click();
  await expect(page).toHaveURL(tripUrl);

  await addHere.click();
  await fillHarbour(page, kiel);
  await button(page, t.next).click();
  // The gap's first day, not the day the stay ends.
  await expect(field(page, t.departureDate)).toHaveValue("2026-07-04");
  await expect(field(page, t.arrivalDate)).toHaveValue("2026-07-05");
  await fillHarbour(page, goteborg);
  await button(page, en.places.save).click();
  await expect(page).toHaveURL(tripUrl);
  await expectJourney(page);

  await openTab(page, en.route.title);
  const [from, to] = [field(page, en.route.from), field(page, en.route.to)];
  await expect(from.locator("option")).toHaveText(["Thuis", "Kiel", "Göteborg", "Camping Vik"]);
  await from.selectOption({ label: "Göteborg" });
  await to.selectOption({ label: "Camping Vik" });
  await button(page, en.route.calculate).click();
  await expect(main(page).getByRole("status")).toHaveText(/^[\d,.]+ km/);

  // Dates in the address that are not inside the trip: the day the journey ends, and the Stays tab.
  await page.goto(`${tripUrl}/crossings/new?arrival=2026-07-01&departure=2026-07-03`);
  await fillHarbour(page, kiel);
  await button(page, t.next).click();
  await expect(field(page, t.departureDate)).toHaveValue("2026-07-18");
  await button(page, en.places.cancel).click();
  await expect(page).toHaveURL(`${tripUrl}?tab=stays`);
});

test("crossing first: the boat from the Stays tab, then a new stay that starts on day 2, when the boat arrives", async ({ page }) => {
  await setHome(page);
  await page.goto(`${tripUrl}?tab=stays`);
  await main(page).getByRole("link", { name: t.add }).click();
  await fillHarbour(page, kiel);
  await button(page, t.next).click();
  await fillHarbour(page, goteborg);
  await button(page, en.places.save).click();
  await expect(page).toHaveURL(`${tripUrl}?tab=stays`);
  await expect(listed(page)).toHaveCount(1);

  await main(page).locator(`a[href="${tripUrl}/stays/new"]`).click();
  await fillHarbour(page, vik);
  await expect(field(page, en.stays.departureDate)).toHaveValue("2026-07-06");
  await chooseStayDates(page, "2026-07-05", "2026-07-18");
  await button(page, en.places.save).click();
  await expect(page).toHaveURL(`${tripUrl}?tab=stays`);
  await openTab(page, en.timeline.title);
  await expectJourney(page);
});

/** The dashed lines on the map: a crossing's, not the dots of a calculated route. */
const dashed = (page: Page) => map(page).locator('path[stroke-dasharray]:not([stroke-dasharray="1 10"])');
const harbourMarker = (page: Page, name: string) => map(page).getByRole("button", { name, exact: true });
/** Every one of `markers` lies within the map's box. */
async function expectOnMap(page: Page, markers: Locator[]) {
  await expect(async () => {
    const box = (await map(page).boundingBox())!;
    for (const marker of markers) {
      const at = (await marker.boundingBox())!;
      expect(at.x).toBeGreaterThanOrEqual(box.x);
      expect(at.y).toBeGreaterThanOrEqual(box.y);
      expect(at.x + at.width).toBeLessThanOrEqual(box.x + box.width);
      expect(at.y + at.height).toBeLessThanOrEqual(box.y + box.height);
    }
  }).toPass();
}

test("the trip's map shows both harbours with a dashed line that cannot be selected; \"show on map\" fits both in view with the departure's popup, and the whole trip includes them", async ({ page }, testInfo) => {
  await setHome(page);
  // There from south to north, back from north to south, between other harbours: the popup is in the way of neither.
  const trelleborg = { name: "Trelleborg", lat: 55.37, lon: 13.15 };
  const rostock = { name: "Rostock", lat: 54.15, lon: 12.1 };
  await addThroughApi(page, "crossings", nightBoat);
  await addThroughApi(page, "stays", { type: "camping", place: vik, arrivalDate: "2026-07-05", departureDate: "2026-07-17" });
  await addThroughApi(page, "crossings", { from: trelleborg, to: rostock, departureDate: "2026-07-17", arrivalDate: "2026-07-18" });
  await page.goto(tripUrl);
  await expect(map(page).locator("img.leaflet-tile-loaded").first()).toBeVisible();
  const harbours = [kiel, goteborg, trelleborg, rostock].map(({ name }) => harbourMarker(page, name));
  await expectOnMap(page, harbours);
  await expect(dashed(page)).toHaveCount(2);
  await expect(map(page).locator("path.leaflet-interactive[stroke-dasharray]")).toHaveCount(0);

  const popup = map(page).locator(".leaflet-popup");
  for (const [name, both, date] of [
    ["Kiel → Göteborg", [harbours[0]!, harbours[1]!], "Jul 4, 2026 18:45"],
    ["Trelleborg → Rostock", [harbours[2]!, harbours[3]!], "Jul 17, 2026"],
  ] as const) {
    const show = timeline(page).getByRole("button", { name: `${en.timeline.showOnMap}: ${name}` });
    // At the top of what scrolls: on a phone the map above the timeline is out of sight then.
    await show.evaluate((element) => element.scrollIntoView({ block: "start" }));
    if (testInfo.project.name === "phone") await expect(map(page)).not.toBeInViewport();
    await show.click();
    const from = name.split(" → ")[0]!;
    await expect(popup).toHaveCount(1);
    await expect(popup.getByRole("link", { name: from, exact: true })).toHaveAttribute("href", new RegExp(`^${tripUrl}/crossings/\\d+$`));
    await expect(popup.getByText(date, { exact: true })).toBeVisible();
    await expect(popup.getByRole("link", { name: `${en.map.openInGoogleMaps}: ${from}`, exact: true })).toBeVisible();
    await expect(map(page)).toBeInViewport({ ratio: 0.9 });
    await expectOnMap(page, [...both, popup]);
  }
  await button(page, en.map.wholeTrip).click();
  await expectOnMap(page, harbours);
  await expectNoSidewaysScroll(page);

  // From the timeline's popup to the crossing's own page, with the same markers and line.
  await timeline(page).getByRole("button", { name: `${en.timeline.showOnMap}: ${boatName}` }).click();
  await popup.getByRole("link", { name: "Kiel", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(boatName);
  await expect(dashed(page)).toHaveCount(1);
  await harbourMarker(page, "Göteborg").click();
  await expect(popup.getByText("Jul 5, 2026 09:15", { exact: true })).toBeVisible();
  // On its own page the name is no link.
  await expect(popup.getByRole("link", { name: "Göteborg", exact: true })).toHaveCount(0);
  await expectNoSidewaysScroll(page);
});
