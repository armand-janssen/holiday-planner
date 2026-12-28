import { expect, type Page } from "@playwright/test";
import en from "../../locales/en.json" with { type: "json" };
import { createTrip, createUser, expectNoSidewaysScroll, logIn, test } from "../helpers.ts";

test.use({ locale: "en-GB" });

const t = en.stays;
const main = (page: Page) => page.getByRole("main");
const heading = (page: Page) => page.getByRole("heading", { level: 1 });
const map = (page: Page) => main(page).getByRole("region", { name: en.map.label });
const button = (page: Page, name: string) => main(page).getByRole("button", { name, exact: true });
const field = (page: Page, label: string) => page.getByLabel(label, { exact: true });
const rows = (page: Page) => main(page).getByRole("list", { name: t.options }).getByRole("listitem");
const named = (text: string, name: string) => text.replace("{name}", () => name);
const long = `Camping B ${"Donaudampfschifffahrt".repeat(4)}`;

/** Logs a new user in with a trip and in it Camping A, with a price and note, for four nights. Answers the addresses of the trip and the stay. */
async function stayWithOneOption(page: Page, user: { username: string; password: string }) {
  await logIn(page, user.username, user.password);
  await expect(page).toHaveURL("/");
  const trip = await createTrip(page, "Zomer");
  const added = await page.request.post(`/api${trip}/stays`, {
    data: { type: "camping", place: { name: "Camping A", lat: 52.36, lon: 4.8852, address: "Dorpsstraat 1" }, arrivalDate: "2026-07-12", departureDate: "2026-07-16", priceCents: 10000, notes: "Pitch 12", availability: "asked" },
  });
  expect(added.status()).toBe(201);
  return { trip, stay: `${trip}/stays/${(await added.json()).id}` };
}

test("a stay with one option has no list of options; two are added and changed, the chosen one with the stay's dates, and the drives stay those of the first", async ({ page, request }, testInfo) => {
  const { trip, stay } = await stayWithOneOption(page, await createUser(request, testInfo, "options"));
  await page.goto(stay);
  await expect(heading(page)).toHaveText("Camping A");
  // One option: its price and note are with the stay's facts, and nothing is said about options.
  await expect(main(page).getByText("€100.00 (€25.00 per night)")).toBeVisible();
  await expect(main(page).getByText(t.options, { exact: true })).toHaveCount(0);
  const legs = await (await page.request.get(`/api${trip}/legs`)).json();

  // The second is found by searching, without dates to fill in.
  await button(page, t.addOption).click();
  await expect(main(page).getByRole("heading", { name: t.newOption })).toBeVisible();
  await expect(field(page, t.arrivalDate)).toHaveCount(0);
  await expectNoSidewaysScroll(page);
  await field(page, en.places.search).fill("museum");
  await main(page).getByRole("list", { name: en.places.results }).getByRole("button").first().click();
  await expect(field(page, en.places.name)).toHaveValue("Museumstraat");
  await field(page, en.places.name).fill(long);
  await field(page, t.price).fill("80");
  await field(page, t.availability).selectOption({ label: t.availabilities.booked });
  await field(page, en.pois.notes).fill(`Near the lake\n${"note".repeat(60)}`);
  await field(page, en.pois.url).fill(`https://example.com/${"book".repeat(40)}`);
  await button(page, en.places.save).click();
  await expect(page).toHaveURL(stay);
  await expect(rows(page)).toHaveCount(2);
  await expect(main(page).getByText(t.otherBooked)).toBeVisible();
  // The four of the chosen one are in its row now, and only there.
  await expect(rows(page).first()).toContainText(`Camping A${t.chosen}${t.types.camping}${t.availabilities.asked}€100.00 (€25.00 per night)`);
  await expect(main(page).getByText("€100.00 (€25.00 per night)")).toHaveCount(1);
  await expectNoSidewaysScroll(page);

  // The third by its coordinates.
  await button(page, t.addOption).click();
  await field(page, en.places.coordinates).fill("50.8514, 5.6910");
  await field(page, en.places.name).fill("Hotel C");
  await field(page, t.type).selectOption({ label: t.types.hotel });
  await button(page, en.places.save).click();
  await expect(rows(page)).toHaveText([/^Camping A/, /^Camping B/, /^Hotel C/]);

  // Changing one far down the list: its form comes into sight; cancelling changes nothing.
  await button(page, named(t.editNamed, "Hotel C")).click();
  await expect(main(page).getByRole("heading", { name: t.editOption })).toBeInViewport();
  await expect(field(page, en.places.name)).toHaveValue("Hotel C");
  await button(page, en.places.cancel).click();
  await expect(rows(page)).toHaveCount(3);
  await button(page, named(t.editNamed, "Hotel C")).click();
  await field(page, t.availability).selectOption({ label: t.availabilities.full });
  await button(page, en.places.save).click();
  await expect(rows(page).nth(2)).toContainText(`Hotel C${t.types.hotel}${t.availabilities.full}`);

  // The chosen one opens the stay's form, dates included.
  await button(page, named(t.editNamed, "Camping A")).click();
  await expect(field(page, t.arrivalDate)).toHaveValue("2026-07-12");
  await field(page, t.departureDate).fill("2026-07-14");
  await button(page, en.places.save).click();
  // Fewer nights, for every option.
  await expect(rows(page).first()).toContainText("€100.00 (€50.00 per night)");
  await expect(rows(page).nth(1)).toContainText("€80.00 (€40.00 per night)");
  await expect(heading(page)).toHaveText("Camping A");
  expect(await (await page.request.get(`/api${trip}/legs`)).json()).toEqual(legs);
});

test("options are removed after a question that names them, all but the chosen one, and the plan stays with that one; a reader sees them", async ({ page, browser, request }, testInfo) => {
  const { trip, stay } = await stayWithOneOption(page, await createUser(request, testInfo, "options"));
  const legs = await (await page.request.get(`/api${trip}/legs`)).json();
  for (const data of [
    { type: "camping", place: { name: long, lat: 52.37, lon: 4.89 }, priceCents: 8000, availability: "booked", notes: `Near the lake\n${"note".repeat(60)}`, url: `https://example.com/${"book".repeat(40)}` },
    { type: "hotel", place: { name: "Hotel C", lat: 50.8514, lon: 5.691 }, availability: "full" },
  ]) {
    expect((await page.request.post(`/api${stay}/options`, { data })).status()).toBe(201);
  }
  await page.goto(stay);
  await expect(rows(page)).toHaveText([/^Camping A/, /^Camping B/, /^Hotel C/]);
  await expect(main(page).getByText(t.otherBooked)).toBeVisible();

  // Removing asks first, by name; the chosen one cannot be.
  await expect(button(page, named(t.removeNamed, "Camping A"))).toHaveCount(0);
  await button(page, named(t.removeNamed, long)).click();
  await expect(main(page).getByText(named(t.removeOptionConfirm, long))).toBeVisible();
  await expectNoSidewaysScroll(page);
  await button(page, t.cancel).click();
  await expect(rows(page)).toHaveCount(3);
  await button(page, named(t.removeNamed, long)).click();
  await button(page, t.removeOptionConfirmed).click();
  await expect(rows(page)).toHaveText([/^Camping A/, /^Hotel C/]);
  await expect(main(page).getByText(t.otherBooked)).toHaveCount(0);

  // The plan is that of the first: the page's title, the stay's marker on its map (the other's is a round sign) and the trip's drives.
  await expect(heading(page)).toHaveText("Camping A");
  await expect(map(page).locator(".leaflet-marker-icon")).toHaveCount(2);
  await expect(map(page).getByRole("button", { name: "Camping A", exact: true }).locator("circle")).toHaveCount(0);
  await expect(map(page).getByRole("button", { name: "Hotel C", exact: true }).locator("circle")).toHaveCount(1);
  expect(await (await page.request.get(`/api${trip}/legs`)).json()).toEqual(legs);

  // Removing the stay says that the other goes with it.
  await button(page, t.remove).click();
  await expect(main(page).getByText(`${named(t.removeConfirm, "Camping A")} ${t.removeWithOption}`)).toBeVisible();
  await button(page, t.cancel).click();

  const reader = await createUser(request, testInfo, "reader");
  const { token } = await (await page.request.post(`/api${trip}/invites`, { data: { permission: "reader" } })).json();
  const other = await browser.newContext({ locale: "en-GB" });
  try {
    const guest = await other.newPage();
    await logIn(guest, reader.username, reader.password);
    await expect(guest).toHaveURL("/");
    expect((await guest.request.post(`/api/invites/${token}/accept`, { data: {} })).status()).toBe(200);
    await guest.goto(stay);
    await expect(rows(guest)).toHaveText([/^Camping A/, /^Hotel C/]);
    await expect(rows(guest).getByRole("link", { name: named(en.map.openPlaceInGoogleMaps, "Hotel C") })).toBeVisible();
    // Copying the address is all a reader can do there.
    await expect(rows(guest).getByRole("button")).toHaveCount(1);
    await expect(button(guest, t.addOption)).toHaveCount(0);
    await expectNoSidewaysScroll(guest);
  } finally {
    await other.close();
  }

  // With the last other option gone the page is that of a stay with one again.
  await button(page, named(t.removeNamed, "Hotel C")).click();
  await button(page, t.removeOptionConfirmed).click();
  await expect(main(page).getByText("€100.00 (€25.00 per night)")).toBeVisible();
  await expect(rows(page)).toHaveCount(0);
  await expect(button(page, t.addOption)).toBeVisible();
});

test("ten long options fit a narrow phone, and there is no way to add an eleventh", async ({ page, request }, testInfo) => {
  const { stay } = await stayWithOneOption(page, await createUser(request, testInfo, "options"));
  for (let index = 2; index <= 10; index++) {
    const added = await page.request.post(`/api${stay}/options`, {
      data: { type: "hotel", place: { name: `${index} ${"Donaudampfschifffahrt".repeat(4)}`, lat: 51, lon: 5, address: "Straat".repeat(30) }, priceCents: 9_999_999, notes: "note".repeat(100), url: `https://example.com/${"book".repeat(100)}`, availability: "available" },
    });
    expect(added.status()).toBe(201);
  }
  await page.setViewportSize({ width: 320, height: 700 });
  await page.goto(stay);
  await expect(rows(page)).toHaveCount(10);
  await expect(main(page).getByText(en.errors.too_many_options)).toBeVisible();
  await expect(button(page, t.addOption)).toHaveCount(0);
  await expectNoSidewaysScroll(page);
});
