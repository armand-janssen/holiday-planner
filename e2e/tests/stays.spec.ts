import { expect, type Locator, type Page } from "@playwright/test";
import en from "../../locales/en.json" with { type: "json" };
import { createTrip, createUser, expectFormRow, expectNoSidewaysScroll, logIn as logInAs, openTab, test, expectGoogleMapsLinkInEachRow } from "../helpers.ts";

test.use({ locale: "en-GB" });

const t = en.stays;

// Every test has a user of its own.
let user: Awaited<ReturnType<typeof createUser>>;
test.beforeEach(async ({ request }, testInfo) => {
  user = await createUser(request, testInfo, "stays");
});

const main = (page: Page) => page.getByRole("main");
const heading = (page: Page) => page.getByRole("heading", { level: 1 });
const maps = (page: Page) => main(page).getByRole("region", { name: en.map.label });
/** The marker of the place with this name. Leaflet makes a marker a button that is named by its title. */
const marker = (page: Page, name: string) => maps(page).getByRole("button", { name, exact: true });
const popup = (page: Page) => maps(page).locator(".leaflet-popup");
const button = (page: Page, name: string) => main(page).getByRole("button", { name, exact: true });
const field = (page: Page, label: string) => page.getByLabel(label, { exact: true });
/** The stays in the trip's list, each as one line of text. */
const listed = (page: Page) => main(page).getByRole("list", { name: t.title }).getByRole("listitem");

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

type NewStay = { type: keyof typeof t.types; name: string; lat: number; lon: number; arrivalDate: string; departureDate: string };
const berk: NewStay = { type: "camping", name: "Camping De Berk", lat: 52.36, lon: 4.8852, arrivalDate: "2026-07-05", departureDate: "2026-07-08" };
const maas: NewStay = { type: "hotel", name: "Hotel Maas", lat: 50.8514, lon: 5.691, arrivalDate: "2026-07-10", departureDate: "2026-07-14" };

/** Logs in and makes a trip from 4 to 18 July with these stays, through the API. Answers the trip's address. */
async function tripWith(page: Page, ...stays: NewStay[]) {
  await logInAs(page, user.username, user.password);
  await expect(page).toHaveURL("/");
  const tripUrl = await createTrip(page, "Zomer");
  for (const { name, lat, lon, ...stay } of stays) {
    const added = await page.request.post(`/api${tripUrl}/stays`, { data: { ...stay, place: { name, lat, lon } } });
    expect(added.status()).toBe(201);
  }
  return tripUrl;
}

/** Fills in the stay form that is open. Only what is given is touched. */
async function fillStay(page: Page, stay: Partial<NewStay>) {
  if (stay.lat !== undefined) await field(page, en.places.coordinates).fill(`${stay.lat}, ${stay.lon}`);
  if (stay.name !== undefined) await field(page, en.places.name).fill(stay.name);
  if (stay.type) await field(page, t.type).selectOption({ label: t.types[stay.type] });
  if (stay.arrivalDate) await field(page, t.arrivalDate).fill(stay.arrivalDate);
  if (stay.departureDate) await field(page, t.departureDate).fill(stay.departureDate);
}
const save = (page: Page) => button(page, en.places.save).click();

test("a trip starts without stays; stays added out of order are listed by arrival date", async ({ page }) => {
  const tripUrl = await tripWith(page);
  await page.goto(tripUrl);
  await openTab(page, t.title);

  // The empty state: one line, and the action to add the first stay.
  await expect(main(page).getByText(t.empty, { exact: true })).toBeVisible();
  await expect(listed(page)).toHaveCount(0);
  await expectNoSidewaysScroll(page);
  await main(page).getByRole("link", { name: t.addFirst }).click();
  await expect(page).toHaveURL(`${tripUrl}/stays/new`);
  await expect(heading(page)).toHaveText(t.newStay);
  await expectMapReady(page);
  await expect(field(page, t.type).locator("option")).toHaveText(Object.values(t.types));
  await expectFormRow(page, [field(page, t.type), field(page, t.arrivalDate), field(page, t.departureDate)]);
  await expectNoSidewaysScroll(page);

  // The later stay first.
  const later = { ...maas, name: `<b>Hotel & "zo"</b> 🏨` };
  await fillStay(page, later);
  await expectMarker(page, later.name);
  await save(page);
  await expect(page).toHaveURL(`${tripUrl}?tab=stays`);
  await expect(listed(page)).toHaveText([/Jul 10, 2026 – Jul 14, 2026/]);
  await expect(main(page).getByText(t.empty)).toHaveCount(0);

  // The earlier one second, found by searching, and departing on the day the other arrives.
  await main(page).getByRole("link", { name: t.add, exact: true }).click();
  await expectMapReady(page);
  await field(page, en.places.search).fill("museum");
  await main(page).getByRole("list", { name: en.places.results }).getByRole("button").first().click();
  await expect(field(page, en.places.name)).toHaveValue("Museumstraat");
  await fillStay(page, { type: "bnb", arrivalDate: "2026-07-04", departureDate: "2026-07-10" });
  await save(page);
  await expect(page).toHaveURL(`${tripUrl}?tab=stays`);

  // By arrival date, each with its name exactly as entered, its translated type and its dates.
  const sorted = [`Museumstraat${t.types.bnb}Jul 4, 2026 – Jul 10, 2026`, `${later.name}${t.types.hotel}Jul 10, 2026 – Jul 14, 2026`];
  await expect(listed(page)).toHaveText(sorted);
  await expectGoogleMapsLinkInEachRow(listed(page));
  await expectMarker(page, "Museumstraat");
  await expectMarker(page, later.name);
  await expectNoSidewaysScroll(page);
  // Saved, not only shown.
  await page.reload();
  await expect(listed(page)).toHaveText(sorted);
  await expectGoogleMapsLinkInEachRow(listed(page));
});

test("a stay that overlaps another or falls outside the trip is refused with a message; the day another departs is allowed", async ({ page }) => {
  const tripUrl = await tripWith(page, { ...berk, arrivalDate: "2026-07-08", departureDate: "2026-07-12" });
  await page.goto(`${tripUrl}/stays/new`);
  await expectMapReady(page);
  const alert = main(page).getByRole("alert");

  // One shared night is an overlap.
  await fillStay(page, { ...maas, arrivalDate: "2026-07-11", departureDate: "2026-07-13" });
  await save(page);
  await expect(alert).toHaveText(en.errors.stay_overlaps);
  await expect(page).toHaveURL(`${tripUrl}/stays/new`);
  await expectNoSidewaysScroll(page);

  // The trip ends on 18 July.
  await fillStay(page, { arrivalDate: "2026-07-17", departureDate: "2026-07-19" });
  await save(page);
  await expect(alert).toHaveText(en.errors.stay_outside_trip);

  // A stay is at least one night: said at the field.
  await fillStay(page, { arrivalDate: "2026-07-13", departureDate: "2026-07-13" });
  await save(page);
  await expect(field(page, t.departureDate)).toHaveAccessibleDescription(t.invalid.departureNotAfterArrival);
  await expect(alert).toHaveCount(0);
  await expectNoSidewaysScroll(page);
  // What was filled in is still there, and nothing was saved.
  await expect(field(page, en.places.name)).toHaveValue(maas.name);
  expect(await (await page.request.get(`/api${tripUrl}/stays`)).json()).toHaveLength(1);

  // Arriving on the day the other stay departs.
  await fillStay(page, { arrivalDate: "2026-07-12", departureDate: "2026-07-14" });
  await save(page);
  await expect(page).toHaveURL(`${tripUrl}?tab=stays`);
  await expect(listed(page)).toHaveText([new RegExp(`^Camping De Berk.*Jul 8, 2026 – Jul 12, 2026$`), new RegExp(`^Hotel Maas.*Jul 12, 2026 – Jul 14, 2026$`)]);
  await expectGoogleMapsLinkInEachRow(listed(page));
});

test("a stay has its own page, reached from the list and from its marker, and is edited there", async ({ page }) => {
  const tripUrl = await tripWith(page, berk, maas);
  await page.goto(tripUrl);
  await openTab(page, t.title);

  // From the list.
  await listed(page).getByRole("link", { name: berk.name, exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`${tripUrl}/stays/\\d+$`));
  await expect(heading(page)).toHaveText(berk.name);
  await expect(main(page).getByText(t.types.camping, { exact: true })).toBeVisible();
  await expect(main(page)).toContainText("Jul 5, 2026 – Jul 8, 2026");
  await expectMapReady(page);
  await expectMarker(page, berk.name);
  await expectNoSidewaysScroll(page);
  const berkUrl = page.url();

  // From the marker on the trip's map.
  await main(page).getByRole("link", { name: "Zomer" }).click();
  await expect(page).toHaveURL(`${tripUrl}?tab=stays`);
  await expectMapReady(page);
  await expectMarker(page, maas.name);
  await marker(page, maas.name).click();
  await popup(page).getByRole("link", { name: maas.name, exact: true }).click();
  await expect(heading(page)).toHaveText(maas.name);
  await expect(page).toHaveURL(new RegExp(`${tripUrl}/stays/\\d+$`));
  expect(page.url()).not.toBe(berkUrl);
  const maasUrl = page.url();

  // Edit: the form holds the stay as it is, with the picker's map as the only map.
  await button(page, t.edit).click();
  await expectMapReady(page);
  await expect(field(page, t.type)).toHaveValue("hotel");
  await expect(field(page, en.places.name)).toHaveValue(maas.name);
  await expect(field(page, en.places.coordinates)).toHaveValue("50.85140, 5.69100");
  await expect(field(page, t.arrivalDate)).toHaveValue(maas.arrivalDate);
  await expect(field(page, t.departureDate)).toHaveValue(maas.departureDate);
  await expectNoSidewaysScroll(page);

  // Saved as it is, a stay does not overlap itself.
  await save(page);
  await expect(button(page, t.edit)).toBeVisible();
  await expect(main(page)).toContainText("Jul 10, 2026 – Jul 14, 2026");

  // A change that overlaps the other stay is refused, and stays in the form.
  await button(page, t.edit).click();
  await fillStay(page, { arrivalDate: "2026-07-07" });
  await save(page);
  await expect(main(page).getByRole("alert")).toHaveText(en.errors.stay_overlaps);
  await expect(field(page, t.arrivalDate)).toHaveValue("2026-07-07");

  // Another type, name and place, and arriving on the day the other stay departs.
  await fillStay(page, { type: "bnb", name: "B&B Maas", lat: 50.85, lon: 5.7, arrivalDate: "2026-07-08" });
  await save(page);
  await expect(heading(page)).toHaveText("B&B Maas");
  await expect(page).toHaveURL(maasUrl);
  await expect(main(page).getByText(t.types.bnb, { exact: true })).toBeVisible();
  await expect(main(page)).toContainText("Jul 8, 2026 – Jul 14, 2026");
  await expectMarker(page, "B&B Maas");
  // Saved, not only shown: the stay's page and the trip's list both have it.
  await page.reload();
  await expect(heading(page)).toHaveText("B&B Maas");
  await button(page, t.edit).click();
  await expect(field(page, en.places.coordinates)).toHaveValue("50.85000, 5.70000");
  await button(page, en.places.cancel).click();
  await expect(button(page, t.edit)).toBeVisible();
  await page.goto(tripUrl);
  await openTab(page, t.title);
  await expect(listed(page)).toHaveText([
    `${berk.name}${t.types.camping}Jul 5, 2026 – Jul 8, 2026`,
    `B&B Maas${t.types.bnb}Jul 8, 2026 – Jul 14, 2026`,
  ]);
  await expectGoogleMapsLinkInEachRow(listed(page));
});

test("the price, note, website and availability of a stay are filled in, seen, changed and emptied; a reader only sees them", async ({ page, browser, request }, testInfo) => {
  const tripUrl = await tripWith(page);
  await page.goto(`${tripUrl}/stays/new`);
  await expectMapReady(page);
  await fillStay(page, berk);
  await expectFormRow(page, [field(page, t.price), field(page, t.availability)]);
  const note = `Pitch 12\n<b>Call</b> ${"Donaudampfschifffahrt".repeat(8)}`;
  const website = `https://example.com/${"book".repeat(40)}`;
  await field(page, en.pois.notes).fill(note);
  await field(page, en.pois.url).fill(website);
  await field(page, t.availability).selectOption({ label: t.availabilities.full });

  // A price with a sign for thousands is not guessed at: said at the field, and nothing is saved.
  await field(page, t.price).fill("1.234,50");
  await save(page);
  await expect(main(page).getByText(t.invalid.priceCents)).toBeVisible();
  await expect(field(page, t.price)).toHaveValue("1.234,50");
  await expect(page).toHaveURL(`${tripUrl}/stays/new`);
  expect(await (await page.request.get(`/api${tripUrl}/stays`)).json()).toEqual([]);
  await expectNoSidewaysScroll(page);

  // With a comma, also in English.
  await field(page, t.price).fill("99999,99");
  await save(page);
  await expect(page).toHaveURL(`${tripUrl}?tab=stays`);
  await listed(page).getByRole("link", { name: berk.name, exact: true }).click();
  await expect(heading(page)).toHaveText(berk.name);
  const stayUrl = page.url();
  /** What a visitor sees: three nights, so a third of the price per night. */
  const expectFacts = async (visitor: Page) => {
    await expect(main(visitor).getByText("€99,999.99 (€33,333.33 per night)", { exact: true })).toBeVisible();
    await expect(main(visitor).getByText(t.availabilities.full, { exact: true })).toBeVisible();
    await expect(main(visitor).getByText(t.chosenFull)).toBeVisible();
    expect(await main(visitor).getByText(/^Pitch 12/).innerText()).toBe(note);
    await expect(main(visitor).getByRole("link", { name: website })).toHaveAttribute("href", website);
    await expectNoSidewaysScroll(visitor);
  };
  await expectFacts(page);

  // A reader sees the same, without a way to change it.
  const reader = await createUser(request, testInfo, "reader");
  const { token } = await (await page.request.post(`/api${tripUrl}/invites`, { data: { permission: "reader" } })).json();
  const other = await browser.newContext({ locale: "en-GB" });
  try {
    const guest = await other.newPage();
    await logInAs(guest, reader.username, reader.password);
    await expect(guest).toHaveURL("/");
    expect((await guest.request.post(`/api/invites/${token}/accept`, { data: {} })).status()).toBe(200);
    await guest.goto(stayUrl);
    await expectFacts(guest);
    await expect(button(guest, t.edit)).toHaveCount(0);
  } finally {
    await other.close();
  }

  // Change: the form has them as they were typed; other dates leave the price alone.
  await button(page, t.edit).click();
  await expectMapReady(page);
  await expect(field(page, t.price)).toHaveValue("99999.99");
  await expect(field(page, t.availability)).toHaveValue("full");
  await expect(field(page, en.pois.notes)).toHaveValue(note);
  await expect(field(page, en.pois.url)).toHaveValue(website);
  await fillStay(page, { departureDate: "2026-07-07" });
  await expect(field(page, t.price)).toHaveValue("99999.99");
  await field(page, t.price).fill("100.5");
  await field(page, t.availability).selectOption({ label: t.availabilities.booked });
  await save(page);
  await expect(main(page).getByText("€100.50 (€50.25 per night)", { exact: true })).toBeVisible();
  await expect(main(page).getByText(t.availabilities.booked, { exact: true })).toBeVisible();
  await expect(main(page).getByText(t.chosenFull)).toHaveCount(0);
  await expect(page).toHaveURL(stayUrl);

  // Empty: the page is that of a stay without them.
  await button(page, t.edit).click();
  for (const label of [t.price, en.pois.notes, en.pois.url]) await field(page, label).fill("");
  await field(page, t.availability).selectOption({ label: t.noAvailability });
  await save(page);
  await expect(button(page, t.edit)).toBeVisible();
  for (const text of [/€/, /^Pitch 12/, website, t.availabilities.booked]) await expect(main(page).getByText(text)).toHaveCount(0);
});

test("removing a stay asks first, naming it; the last stay can be removed", async ({ page }) => {
  const name = `<b>De Berk & "zo"</b> $& ⛺`;
  const tripUrl = await tripWith(page, { ...berk, name });
  await page.goto(tripUrl);
  await openTab(page, t.title);
  await listed(page).getByRole("link", { name, exact: true }).click();
  await expect(heading(page)).toHaveText(name);
  const stayUrl = page.url();
  const question = main(page).getByText(t.removeConfirm.replace("{name}", () => name), { exact: true });

  // Cancelling keeps the stay.
  await button(page, t.remove).click();
  await expect(question).toBeVisible();
  await expectNoSidewaysScroll(page);
  await button(page, t.cancel).click();
  await expect(question).toHaveCount(0);
  await page.reload();
  await expect(heading(page)).toHaveText(name);

  await button(page, t.remove).click();
  await button(page, t.removeConfirmed).click();
  await expect(page).toHaveURL(`${tripUrl}?tab=stays`);
  await expect(main(page).getByText(t.empty, { exact: true })).toBeVisible();
  await expect(main(page).getByRole("link", { name: t.addFirst })).toBeVisible();
  await expectMapReady(page);
  await expect(maps(page).locator(".leaflet-marker-icon")).toHaveCount(0);
  await page.goto(stayUrl);
  await expect(main(page).getByRole("alert")).toHaveText(en.errors.not_found);
});

const shownTiles = (page: Page) =>
  maps(page).locator(".leaflet-tile-container:not([style*='opacity: 0']) img.leaflet-tile-loaded");
/** The zoom level of the tiles the map shows now. */
const shownZoom = (tiles: Locator) =>
  tiles.evaluateAll((images) => [...new Set(images.map((image) => new URL((image as HTMLImageElement).src).pathname.split("/")[2]))].join());

test("every stay type has its own marker; the map zooms to one stay and back to the whole trip", async ({ page }) => {
  const stays: NewStay[] = [
    berk,
    { ...maas, arrivalDate: "2026-07-08", departureDate: "2026-07-10" },
    { type: "bnb", name: "B&B Groningen", lat: 53.2194, lon: 6.5665, arrivalDate: "2026-07-10", departureDate: "2026-07-12" },
    { type: "other", name: "Bij oma", lat: 51.9225, lon: 4.47917, arrivalDate: "2026-07-12", departureDate: "2026-07-14" },
  ];
  const tripUrl = await tripWith(page, ...stays);
  expect((await page.request.put(`/api${tripUrl}/home`, { data: { name: "Thuis", lat: 52.0907, lon: 5.1214 } })).status()).toBe(200);
  await page.goto(tripUrl);
  await expectMapReady(page);
  const tiles = shownTiles(page);

  // Home and the four stays are all in sight, and no two kinds share an icon.
  const names = ["Thuis", ...stays.map((stay) => stay.name)];
  for (const name of names) await expectMarker(page, name);
  const icons = await Promise.all(names.map((name) => marker(page, name).locator("path").getAttribute("d")));
  expect(new Set(icons).size).toBe(5);
  const zoomOfTheTrip = await shownZoom(tiles);
  expect(Number(zoomOfTheTrip)).toBeLessThan(13);
  await expectNoSidewaysScroll(page);

  // Zoom to one stay: it is shown with its surroundings, and a stay at the other end of the country is out of sight.
  await marker(page, maas.name).click();
  await expect(popup(page)).toContainText(maas.name);
  await popup(page).getByRole("button", { name: en.map.zoomToPlace }).click();
  await expect.poll(() => shownZoom(tiles)).toBe("13");
  await expectMarker(page, maas.name);
  await expect(marker(page, "B&B Groningen")).not.toBeInViewport();
  await expectNoSidewaysScroll(page);

  // And back to the whole trip.
  await button(page, en.map.wholeTrip).click();
  await expect.poll(() => shownZoom(tiles)).toBe(zoomOfTheTrip);
  for (const name of names) await expectMarker(page, name);

  // The stay's own page shows that stay alone, zoomed in on it.
  await openTab(page, t.title);
  await listed(page).getByRole("link", { name: maas.name, exact: true }).click();
  await expect(heading(page)).toHaveText(maas.name);
  await expectMapReady(page);
  await expectMarker(page, maas.name);
  await expect(maps(page).locator(".leaflet-marker-icon")).toHaveCount(1);
  await expect.poll(() => shownZoom(shownTiles(page))).toBe("13");
  expect(await marker(page, maas.name).locator("path").getAttribute("d")).toBe(icons[2]);
});

test("the trip dates cannot be changed so that a stay falls outside them", async ({ page }) => {
  const tripUrl = await tripWith(page, berk);
  await page.goto(tripUrl);
  await page.getByRole("button", { name: en.trips.edit }).click();
  await page.getByLabel(en.trips.endDate).fill("2026-07-07");
  await page.getByRole("button", { name: en.trips.save }).click();
  await expect(main(page).getByRole("alert")).toHaveText(en.errors.stays_outside_trip);
  await expect(page.getByLabel(en.trips.endDate)).toHaveValue("2026-07-07");
  await expectNoSidewaysScroll(page);

  // Until the day the stay departs is fine.
  await page.getByLabel(en.trips.endDate).fill("2026-07-08");
  await page.getByRole("button", { name: en.trips.save }).click();
  await expect(main(page)).toContainText("Jul 4, 2026 – Jul 8, 2026");
  await openTab(page, t.title);
  await expect(listed(page)).toHaveCount(1);
});

test("someone else's stays show nothing: not the stay's page, not the page for a new one", async ({ page, browser, request }, testInfo) => {
  const tripUrl = await tripWith(page, berk);
  const [{ id }] = await (await page.request.get(`/api${tripUrl}/stays`)).json();
  const stranger = await createUser(request, testInfo, "stranger");
  const other = await browser.newContext({ locale: "en-GB" });
  try {
    const otherPage = await other.newPage();
    await logInAs(otherPage, stranger.username, stranger.password);
    await expect(otherPage).toHaveURL("/");
    for (const address of [`${tripUrl}/stays/${id}`, `${tripUrl}/stays/new`, tripUrl]) {
      await otherPage.goto(address);
      await expect(main(otherPage).getByRole("alert")).toHaveText(en.errors.not_found);
      await expect(main(otherPage)).not.toContainText(berk.name);
      await expect(main(otherPage).getByRole("button")).toHaveCount(0);
    }
  } finally {
    await other.close();
  }
  // For the owner a stay that the trip does not have looks the same.
  await page.goto(`${tripUrl}/stays/999999999999`);
  await expect(main(page).getByRole("alert")).toHaveText(en.errors.not_found);
});

test("the same place twice in a trip, on the way out and on the way back, is two stays with a marker each", async ({ page }) => {
  const tripUrl = await tripWith(page, berk, { ...berk, arrivalDate: "2026-07-14", departureDate: "2026-07-16" });
  await page.goto(tripUrl);
  await expectMapReady(page);
  await openTab(page, t.title);
  await expect(listed(page)).toHaveText([new RegExp(`Jul 5, 2026 – Jul 8, 2026$`), new RegExp(`Jul 14, 2026 – Jul 16, 2026$`)]);
  await expectGoogleMapsLinkInEachRow(listed(page));
  await expect(marker(page, berk.name)).toHaveCount(2);
  // Each marker leads to its own stay.
  const [first, second] = await (await page.request.get(`/api${tripUrl}/stays`)).json();
  await marker(page, berk.name).last().click();
  const opened = await popup(page).getByRole("link", { name: berk.name, exact: true }).getAttribute("href");
  expect([`${tripUrl}/stays/${first.id}`, `${tripUrl}/stays/${second.id}`]).toContain(opened);
  await expectNoSidewaysScroll(page);
});

test("a trip months ahead and its stays get their dates without paging to that month: the end follows the start, within the trip", async ({ page }) => {
  await logInAs(page, user.username, user.password);
  await expect(page).toHaveURL("/");
  await page.goto("/trips/new");
  const trips = en.trips;
  await page.getByLabel(trips.name).fill("Next summer");
  await page.getByLabel(trips.startDate).fill("2027-07-04");
  // The end field moves to the start, so only its day is changed.
  await expect(page.getByLabel(trips.endDate)).toHaveValue("2027-07-04");
  await expect(page.getByLabel(trips.endDate)).toHaveAttribute("min", "2027-07-04");
  await page.getByLabel(trips.endDate).fill("2027-07-18");
  await page.getByRole("button", { name: trips.create }).click();
  await expect(page).toHaveURL(/\/trips\/\d+$/);
  const tripUrl = new URL(page.url()).pathname;

  // The first stay arrives when the trip starts and departs the day after; both fields offer the trip's dates only.
  await openTab(page, t.title);
  await main(page).getByRole("link", { name: t.addFirst }).click();
  await expect(field(page, t.arrivalDate)).toHaveValue("2027-07-04");
  await expect(field(page, t.departureDate)).toHaveValue("2027-07-05");
  await expect(field(page, t.arrivalDate)).toHaveAttribute("min", "2027-07-04");
  // A stay needs a night: it arrives at the latest the day before the trip ends.
  await expect(field(page, t.arrivalDate)).toHaveAttribute("max", "2027-07-17");
  await expect(field(page, t.departureDate)).toHaveAttribute("min", "2027-07-05");
  await expect(field(page, t.departureDate)).toHaveAttribute("max", "2027-07-18");
  await fillStay(page, { name: berk.name, lat: berk.lat, lon: berk.lon, departureDate: "2027-07-09" });
  await save(page);
  await expect(page).toHaveURL(`${tripUrl}?tab=stays`);

  // The next one arrives when that one departs; a later arrival moves its departure along.
  await main(page).getByRole("link", { name: t.add, exact: true }).click();
  await expect(field(page, t.arrivalDate)).toHaveValue("2027-07-09");
  await expect(field(page, t.departureDate)).toHaveValue("2027-07-10");
  await field(page, t.arrivalDate).fill("2027-07-11");
  await expect(field(page, t.departureDate)).toHaveValue("2027-07-12");
  await expect(field(page, t.departureDate)).toHaveAttribute("min", "2027-07-12");
  await fillStay(page, { name: maas.name, lat: maas.lat, lon: maas.lon, departureDate: "2027-07-14" });
  await save(page);
  await expect(page).toHaveURL(`${tripUrl}?tab=stays`);
  await expect(listed(page)).toHaveText([/Jul 4, 2027 – Jul 9, 2027/, /Jul 11, 2027 – Jul 14, 2027/]);
});
