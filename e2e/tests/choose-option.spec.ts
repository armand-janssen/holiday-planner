import { expect, type Page } from "@playwright/test";
import en from "../../locales/en.json" with { type: "json" };
import { createTrip, createUser, expectNoSidewaysScroll, logIn, openTab, test } from "../helpers.ts";

test.use({ locale: "en-GB" });

const t = en.stays;
const main = (page: Page) => page.getByRole("main");
const heading = (page: Page) => page.getByRole("heading", { level: 1 });
const map = (page: Page) => main(page).getByRole("region", { name: en.map.label });
const popup = (page: Page) => map(page).locator(".leaflet-popup");
const markers = (page: Page) => map(page).locator(".leaflet-marker-icon");
/** Leaflet makes a marker a button that is named by its title. */
const marker = (page: Page, name: string) => map(page).getByRole("button", { name, exact: true });
const button = (page: Page, name: string) => main(page).getByRole("button", { name, exact: true });
const field = (page: Page, label: string) => page.getByLabel(label, { exact: true });
const rows = (page: Page) => main(page).getByRole("list", { name: t.options }).getByRole("listitem");
const photo = (page: Page) => main(page).getByRole("region", { name: en.examplePhoto.title });
const named = (text: string, name: string) => text.replace("{name}", () => name);

/** The names of the markers on the map that are not whole in it. */
const outOfSight = (page: Page) =>
  map(page).locator(".leaflet-container").evaluate((element) => {
    const box = element.getBoundingClientRect();
    return [...element.querySelectorAll(".leaflet-marker-icon")]
      .filter((icon) => {
        const { left, right, top, bottom } = icon.getBoundingClientRect();
        return left < box.left || right > box.right || top < box.top || bottom > box.bottom;
      })
      .map((icon) => icon.getAttribute("title"));
  });

// The fake OpenRouteService of the test stack: 100 km for every degree. Home is 10 km from Camping A, 20 km from
// Camping B and 30 km from Hotel C; the museum is 2 km from A and 8 km from B.
const place = (name: string, lat: number, osm: object | null = null) => ({ name, lat, lon: 4.9, osm });
const campingA = { type: "camping", place: place("Camping A", 52.4), priceCents: 10000, notes: "Pitch 12", url: "https://example.com/a", availability: "asked" };
// What OpenStreetMap knows of this object, the fake's Nominatim knows too.
const campingB = { type: "camping", place: place("Camping B", 52.5, { type: "N", id: 1000000001 }), priceCents: 8000, availability: "available" };
const hotelC = { type: "hotel", place: place("Hotel C", 52.6), availability: "full" };

/** Logs a new user in with a trip from home, in it Camping A for four nights with a museum. Answers the addresses, and a way to ask the API. */
async function tripWithStay(page: Page, user: { username: string; password: string }) {
  await logIn(page, user.username, user.password);
  await expect(page).toHaveURL("/");
  const trip = await createTrip(page, "Zomer");
  const api = async (method: "POST" | "PUT" | "DELETE", address: string, data: object = {}) => {
    const response = await page.request.fetch(`/api${address}`, { method, data });
    expect(response.ok(), `${method} ${address}`).toBe(true);
    return response.status() === 204 ? null : response.json();
  };
  await api("PUT", `${trip}/home`, { name: "Thuis", lat: 52.3, lon: 4.9 });
  const { id, options } = await api("POST", `${trip}/stays`, { ...campingA, arrivalDate: "2026-07-12", departureDate: "2026-07-16" });
  const museum = await api("POST", `${trip}/pois`, { place: { name: "Museum", lat: 52.42, lon: 4.9 }, category: "museum", source: "coordinates", stayId: id });
  return { trip, stay: `${trip}/stays/${id}`, chosenId: options[0].id as string, museum: `${trip}/pois/${museum.id}`, api };
}

// The day of the stay that the museum is planned on, and the POIs on it.
const day = new Intl.DateTimeFormat("en", { dateStyle: "medium", timeZone: "UTC" }).format(new Date("2026-07-14"));
const planned = (page: Page) => main(page).getByRole("list", { name: day }).getByRole("listitem");
/** The POIs of the stay with their travel times. */
const travelTimes = (page: Page) => main(page).getByRole("list", { name: en.pois.title, exact: true });

test("three places for the same nights: the first turns out to be full, another is chosen on the map and the stay's page follows, but for the POI's day", async ({ page, request }, testInfo) => {
  const { stay } = await tripWithStay(page, await createUser(request, testInfo, "choose"));
  await page.goto(stay);
  await main(page).getByRole("combobox", { name: named(en.days.dayOf, "Museum") }).selectOption({ label: day });
  await expect(planned(page)).toHaveText([/^Museum/]);

  // Camping A gets an example photo.
  await photo(page).getByRole("button", { name: en.examplePhoto.find }).click();
  const chooser = page.getByRole("dialog", { name: en.examplePhoto.chooserTitle });
  await chooser.getByRole("button", { name: named(en.examplePhoto.photoBy.replace("{photographer}", "{name}"), "Anna de Vries") }).click();
  await expect(chooser).toHaveCount(0);
  await expect(photo(page).locator("figcaption")).toContainText("Anna de Vries");

  // Two more options are written down.
  for (const { type, place, availability } of [campingB, hotelC]) {
    await button(page, t.addOption).click();
    await field(page, en.places.coordinates).fill(`${place.lat}, ${place.lon}`);
    await field(page, en.places.name).fill(place.name);
    await field(page, t.type).selectOption(type);
    await field(page, t.availability).selectOption(availability);
    await button(page, en.places.save).click();
    await expect(rows(page).last()).toContainText(place.name);
  }
  await expect(rows(page)).toHaveText([/^Camping A.*Asked/, /^Camping B.*Available/, /^Hotel C.*Full/]);
  // All of them are on the map, in sight; those not chosen in a sign that the chosen one does not have.
  await expect(markers(page)).toHaveCount(4);
  await expect.poll(() => outOfSight(page)).toEqual([]);
  for (const [name, signs] of [["Camping A", 0], ["Camping B", 1], ["Hotel C", 1]] as const) await expect(marker(page, name).locator("circle")).toHaveCount(signs);
  await expect(travelTimes(page)).toContainText("2.0 km");

  // They call: A is full.
  await button(page, t.edit).click();
  await field(page, t.availability).selectOption("full");
  await button(page, en.places.save).click();
  await expect(main(page).getByText(t.chosenFull)).toBeVisible();

  // One click in B's popup on the map.
  await marker(page, "Camping B").click();
  await expect(popup(page)).toContainText("Camping B");
  await expectNoSidewaysScroll(page);
  await popup(page).getByRole("button", { name: named(t.chooseNamed, "Camping B") }).click();
  await expect(heading(page)).toHaveText("Camping B");
  await expect(page).toHaveURL(stay);
  await expect(rows(page)).toHaveText([/^Camping A.*Full/, /^Camping BChosen.*Available/, /^Hotel C.*Full/]);
  await expect(main(page).getByText(t.chosenFull)).toHaveCount(0);
  // The POI is on its day, now 8 km away; and there is no photo of A.
  await expect(planned(page)).toHaveText([/^Museum/]);
  await expect(travelTimes(page)).toContainText("8.0 km");
  await expect(photo(page).getByRole("button", { name: en.examplePhoto.find })).toBeVisible();
  await expect(photo(page).getByRole("img")).toHaveCount(0);
  await expect(marker(page, "Camping A").locator("circle")).toHaveCount(1);
  await expect(marker(page, "Camping B").locator("circle")).toHaveCount(0);
  // The reachability area is that of B.
  const asked = page.waitForRequest("**/api/routes/isochrone");
  await button(page, en.reachability.show).click();
  expect((await asked).postDataJSON().location).toEqual({ lat: 52.5, lon: 4.9 });

});

test("the whole trip follows the option that is chosen; the first is back as it was, photo and all, when it is chosen again", async ({ page, request }, testInfo) => {
  const { trip, stay, museum, api } = await tripWithStay(page, await createUser(request, testInfo, "choose"));
  await api("PUT", `${museum}/day`, { day: "2026-07-14" });
  // Camping A has an example photo, and Camping B is chosen.
  const { photos } = (await api("POST", `${stay}/example-photo/search`)) as { photos: { id: number; photographer: string }[] };
  await api("PUT", `${stay}/example-photo`, { id: photos.find(({ photographer }) => photographer === "Anna de Vries")!.id });
  const { id } = await api("POST", `${stay}/options`, campingB);
  await api("POST", `${stay}/options`, hotelC);
  await api("POST", `${stay}/options/${id}/choose`);

  // The trip: the timeline with its drives and total, the map, the route tool, the stays and the POIs.
  await page.goto(trip);
  const timeline = main(page).getByRole("list", { name: en.timeline.label });
  await expect(timeline.getByRole("heading", { name: "Camping B" })).toBeVisible();
  await expect(timeline).not.toContainText("Camping A");
  await expect(timeline.getByRole("img")).toHaveCount(0);
  await expect(timeline.locator('img[src*="/stays/"]')).toHaveCount(0);
  await expect(timeline).toContainText("20.0 km");
  await expect(timeline).toContainText(en.timeline.total.replace("{distance}", "40.0 km"));
  await expect(markers(page)).toHaveCount(3);
  await expect(marker(page, "Camping B")).toBeVisible();
  await openTab(page, en.route.title);
  await expect(field(page, en.route.from).locator("option")).toHaveText(["Thuis", "Camping B", "Museum"]);
  await expect(main(page).getByRole("list", { name: en.legs.title }).getByRole("listitem")).toHaveText([/Thuis → Camping B/, /Camping B → Thuis/]);
  await openTab(page, t.title);
  await expect(main(page).getByRole("link", { name: "Camping B", exact: true })).toBeVisible();
  await openTab(page, en.pois.title);
  await expect(main(page).getByRole("tabpanel")).toContainText("Camping B");
  await expect(main(page).getByRole("tabpanel")).not.toContainText("Camping A");
  await main(page).getByRole("link", { name: "Museum", exact: true }).click();
  await expect(heading(page)).toHaveText("Museum");
  await button(page, en.pois.edit).click();
  await expect(field(page, en.pois.stay).locator("option:checked")).toHaveText(/^Camping B \(/);

  // Room at A after all: chosen in its row, it is as it was, and so is the plan.
  await page.goto(stay);
  await expect(heading(page)).toHaveText("Camping B");
  await button(page, named(t.chooseNamed, "Camping A")).click();
  await expect(heading(page)).toHaveText("Camping A");
  await expect(rows(page).first()).toContainText("Pitch 12");
  await expect(rows(page).first()).toContainText("€100.00 (€25.00 per night)");
  await expect(photo(page).locator("figcaption")).toContainText("Anna de Vries");
  await expect.poll(() => photo(page).getByRole("img").evaluate((image: HTMLImageElement) => image.complete && image.naturalWidth)).toBe(320);
  await expect(travelTimes(page)).toContainText("2.0 km");
  await expect(planned(page)).toHaveText([/^Museum/]);
  await page.goto(trip);
  await expect(timeline.getByRole("heading", { name: "Camping A" })).toBeVisible();
  await expect(timeline.locator('img[src*="/example-photo/"]')).toHaveCount(1);
  await expect(timeline).toContainText(en.timeline.total.replace("{distance}", "20.0 km"));
});

test("the place card shows the details of the option that is chosen, and nothing of the one before", async ({ page, request }, testInfo) => {
  const { stay, api } = await tripWithStay(page, await createUser(request, testInfo, "card"));
  await api("POST", `${stay}/options`, campingB);
  const card = main(page).getByRole("region", { name: en.placeDetails.title });
  await page.goto(stay);
  await expect(photo(page)).toBeVisible();
  await expect(card).toHaveCount(0);
  await button(page, named(t.chooseNamed, "Camping B")).click();
  await expect(heading(page)).toHaveText("Camping B");
  await expect(card).toBeVisible();
  await button(page, named(t.chooseNamed, "Camping A")).click();
  await expect(heading(page)).toHaveText("Camping A");
  await expect(photo(page)).toBeVisible();
  await expect(card).toHaveCount(0);
});

test("while someone else chooses another option, a form and a photo still go to the option they were started for; when that one is gone the page says so", async ({ page, request }, testInfo) => {
  const { stay, chosenId, api } = await tripWithStay(page, await createUser(request, testInfo, "meanwhile"));
  const { id: otherId } = await api("POST", `${stay}/options`, campingB);
  const choose = (id: string) => api("POST", `${stay}/options/${id}/choose`);

  await page.goto(stay);
  await button(page, t.edit).click();
  await field(page, t.price).fill("120");
  await field(page, t.departureDate).fill("2026-07-14");
  await choose(otherId);
  await button(page, en.places.save).click();
  await expect(heading(page)).toHaveText("Camping B");
  // The price is A's, the dates are the stay's.
  await expect(rows(page)).toHaveText([/^Camping A.*€120\.00 \(€60\.00 per night\)/, /^Camping B.*€80\.00 \(€40\.00 per night\)/]);

  // The same with a photo: it is A's, and the page goes on with B, which has none.
  await choose(chosenId);
  await page.reload();
  await expect(heading(page)).toHaveText("Camping A");
  await photo(page).getByRole("button", { name: en.examplePhoto.find }).click();
  const chooser = page.getByRole("dialog", { name: en.examplePhoto.chooserTitle });
  const anna = chooser.getByRole("button", { name: en.examplePhoto.photoBy.replace("{photographer}", "Anna de Vries") });
  await expect(anna).toBeEnabled();
  await choose(otherId);
  await anna.click();
  await expect(heading(page)).toHaveText("Camping B");
  await expect(photo(page).getByRole("button", { name: en.examplePhoto.find })).toBeVisible();
  await expect(photo(page).getByRole("img")).toHaveCount(0);
  await button(page, named(t.chooseNamed, "Camping A")).click();
  await expect(photo(page).locator("figcaption")).toContainText("Anna de Vries");

  // Chosen in a page that still shows it, while it was removed: nothing changes.
  await api("DELETE", `${stay}/options/${otherId}`);
  await button(page, named(t.chooseNamed, "Camping B")).click();
  await expect(rows(page).nth(1).getByRole("alert")).toHaveText(`${t.chooseFailed} ${en.errors.not_found}`);
  await expect(heading(page)).toHaveText("Camping A");
  await expectNoSidewaysScroll(page);
});

test("a reader sees where all options are, but cannot choose", async ({ page, browser, request }, testInfo) => {
  const { trip, stay, api } = await tripWithStay(page, await createUser(request, testInfo, "owner"));
  await api("POST", `${stay}/options`, campingB);
  const reader = await createUser(request, testInfo, "reader");
  const { token } = await api("POST", `${trip}/invites`, { permission: "reader" });
  const other = await browser.newContext({ locale: "en-GB" });
  try {
    const guest = await other.newPage();
    await logIn(guest, reader.username, reader.password);
    await expect(guest).toHaveURL("/");
    expect((await guest.request.post(`/api/invites/${token}/accept`, { data: {} })).status()).toBe(200);
    await guest.goto(stay);
    await expect(rows(guest)).toHaveCount(2);
    await marker(guest, "Camping B").click();
    await expect(popup(guest).getByRole("link", { name: named(en.map.openPlaceInGoogleMaps, "Camping B") })).toBeVisible();
    await expect(popup(guest)).toContainText("Camping B");
    await expect(main(guest).getByRole("button", { name: new RegExp(`^${named(t.chooseNamed, "")}`) })).toHaveCount(0);
  } finally {
    await other.close();
  }
});
