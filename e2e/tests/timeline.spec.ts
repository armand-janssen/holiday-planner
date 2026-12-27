import { expect, type Page } from "@playwright/test";
import en from "../../locales/en.json" with { type: "json" };
import { createTrip, createUser, expectNoSidewaysScroll, logIn, openTab, test } from "../helpers.ts";

test.use({ locale: "en-GB" });

const t = en.timeline;
const main = (page: Page) => page.getByRole("main");
const timeline = (page: Page) => main(page).getByRole("list", { name: t.label });
/** The steps and connectors of the timeline, not the POIs listed inside a stay. */
const steps = (page: Page) => timeline(page).locator(":scope > li");
const maps = (page: Page) => main(page).getByRole("region", { name: en.map.label });
const field = (page: Page, label: string) => page.getByLabel(label, { exact: true });

const home = { name: "Thuis", lat: 52.08, lon: 4.3 };
const stay = (type: string, name: string, lat: number, arrivalDate: string, departureDate: string) => ({ type, place: { name, lat, lon: 4.8852 }, arrivalDate, departureDate });
// In a trip from 4 to 18 July: a night before the first, two between them, four after the last.
const duinen = stay("camping", "Camping De Duinen", 52.36, "2026-07-05", "2026-07-08");
const veer = stay("hotel", "Hotel Het Veer", 52.2, "2026-07-10", "2026-07-14");

/** A trip of the user logged in on `page`, from 4 to 18 July, with home, the two stays and POIs. Answers its address. */
async function tripWithStays(page: Page) {
  const tripUrl = await createTrip(page, "Zomer");
  expect((await page.request.put(`/api${tripUrl}/home`, { data: home })).status()).toBe(200);
  const ids: string[] = [];
  for (const each of [duinen, veer]) {
    const added = await page.request.post(`/api${tripUrl}/stays`, { data: each });
    expect(added.status()).toBe(201);
    ids.push((await added.json()).id);
  }
  const poi = (name: string, stayId: string | null) => ({ place: { name, lat: 52.3, lon: 4.9 }, category: "museum", url: null, notes: null, source: "coordinates", stayId });
  for (const [name, stayId, day] of [["Rijksmuseum", ids[0], "2026-07-06"], ["Bakkerij", ids[0], null], ["Nergens", null, null]] as const) {
    const added = await page.request.post(`/api${tripUrl}/pois`, { data: poi(name, stayId) });
    expect(added.status()).toBe(201);
    if (day) expect((await page.request.put(`/api${tripUrl}/pois/${(await added.json()).id}/day`, { data: { day } })).status()).toBe(200);
  }
  return tripUrl;
}

async function owner(page: Page, request: Parameters<typeof createUser>[0], testInfo: Parameters<typeof createUser>[1]) {
  const user = await createUser(request, testInfo, "timeline");
  await logIn(page, user.username, user.password);
  await expect(page).toHaveURL("/");
  return tripWithStays(page);
}

test("the trip opens on its timeline: home, each leg and stay in date order with the gaps, home again with the total; nothing moves when the legs arrive", async ({ page, request }, testInfo) => {
  const tripUrl = await owner(page, request, testInfo);
  // The legs are held back until the timeline has been measured without them.
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route("**/api/trips/*/legs", async (route) => {
    await held;
    await route.continue();
  });
  await page.goto(tripUrl);
  await expect(main(page).getByRole("tab", { name: t.title, exact: true })).toHaveAttribute("aria-selected", "true");
  await expect(main(page).getByRole("status")).toHaveText(en.legs.loading);
  const texts = [
    /^Thuis$/,
    /^1 day not planned/,
    /^Thuis → Camping De Duinen……$/,
    /^Camping De Duinen.*3 nightsJul 6, 2026Rijksmuseum.*No dayBakkerij/,
    /^2 days not planned/,
    /^Camping De Duinen → Hotel Het Veer……$/,
    /^Hotel Het Veer.*4 nights$/,
    /^4 days not planned/,
    /^Hotel Het Veer → Thuis……$/,
    /^Thuis/,
  ];
  await expect(steps(page)).toHaveText(texts);
  await expect(timeline(page)).not.toContainText("Nergens");
  const boxes = () => steps(page).evaluateAll((items) => items.map((item) => JSON.stringify(item.getBoundingClientRect())));
  const before = await boxes();

  release();
  await expect(steps(page).last()).toHaveText(new RegExp(`^Thuis${t.total.replace("{distance}", "[\\d.,]+ km")}$`));
  await expect(steps(page).nth(2)).toHaveText(/^Thuis → Camping De Duinen[\d.]+ km\d+ min$/);
  expect(await boxes()).toEqual(before);

  await expectNoSidewaysScroll(page);
  if (testInfo.project.name === "desktop") {
    const { scrollHeight, clientHeight } = await page.evaluate(() => ({ scrollHeight: document.documentElement.scrollHeight, clientHeight: document.documentElement.clientHeight }));
    expect(scrollHeight).toBeLessThanOrEqual(clientHeight);
  }
});

test("\"add a stay here\" opens the new stay with the gap's dates and goes back to the timeline; dates outside the trip are ignored", async ({ page, request }, testInfo) => {
  const tripUrl = await owner(page, request, testInfo);
  await page.goto(tripUrl);
  const gap = steps(page).nth(4);
  await expect(gap).toHaveText(/^2 days not plannedJul 8, 2026 – Jul 10, 2026/);
  await gap.getByRole("link", { name: t.addHere }).click();
  await expect(page).toHaveURL(`${tripUrl}/stays/new?arrival=2026-07-08&departure=2026-07-10`);
  await expect(field(page, en.stays.arrivalDate)).toHaveValue("2026-07-08");
  await expect(field(page, en.stays.departureDate)).toHaveValue("2026-07-10");
  await expectNoSidewaysScroll(page);

  // Cancel: back on the timeline.
  const cancel = main(page).getByRole("button", { name: en.stays.cancel, exact: true });
  await expect(cancel).toBeEnabled();
  await cancel.click();
  await expect(page).toHaveURL(tripUrl);
  await expect(main(page).getByRole("tab", { name: t.title, exact: true })).toHaveAttribute("aria-selected", "true");

  // Saved: back on the timeline, where the gap is now the new stay.
  await steps(page).nth(4).getByRole("link", { name: t.addHere }).click();
  await expect(page).toHaveURL(`${tripUrl}/stays/new?arrival=2026-07-08&departure=2026-07-10`);
  await field(page, en.places.coordinates).fill("52.3, 4.9");
  await field(page, en.places.name).fill("B&B De Linde");
  const save = main(page).getByRole("button", { name: en.places.save, exact: true });
  await expect(save).toBeEnabled();
  await save.click();
  await expect(page).toHaveURL(tripUrl);
  await expect(timeline(page).getByRole("heading", { name: "B&B De Linde" })).toBeVisible();
  await expect(timeline(page)).not.toContainText(t.gapDays.replace("{count}", "2"));

  // Dates that are not inside the trip: the usual first free night instead.
  await page.goto(`${tripUrl}/stays/new?arrival=2026-07-01&departure=2026-07-03`);
  await expect(field(page, en.stays.arrivalDate)).toHaveValue("2026-07-14");
});

test("\"show on map\" opens the stay's popup on the map, which on a phone is scrolled into view", async ({ page, request }, testInfo) => {
  const tripUrl = await owner(page, request, testInfo);
  await page.goto(tripUrl);
  await expect(maps(page).locator("img.leaflet-tile-loaded").first()).toBeVisible();
  const show = steps(page).nth(6).getByRole("button", { name: `${t.showOnMap}: Hotel Het Veer` });
  await show.scrollIntoViewIfNeeded();
  // On a phone the map is above the timeline, out of sight by now; on a wide screen it is beside it.
  if (testInfo.project.name === "phone") await expect(maps(page)).not.toBeInViewport();
  await expect(maps(page).locator(".leaflet-popup")).toHaveCount(0);
  await expect(show).toBeEnabled();
  await show.click();
  const popup = maps(page).locator(".leaflet-popup");
  await expect(popup.getByRole("link", { name: "Hotel Het Veer", exact: true })).toBeVisible();
  await expect(maps(page)).toBeInViewport();
  await expect(popup).toBeInViewport();
});

test("a reader sees the whole timeline without anything to add", async ({ page, request }, testInfo) => {
  const tripUrl = await owner(page, request, testInfo);
  const invite = await page.request.post(`/api${tripUrl}/invites`, { data: { permission: "reader" } });
  expect(invite.status()).toBe(201);
  const reader = await createUser(request, testInfo, "reader");
  expect((await page.request.post("/api/auth/logout", { data: {} })).status()).toBe(204);
  await logIn(page, reader.username, reader.password);
  await expect(page).toHaveURL("/");
  expect((await page.request.post(`/api/invites/${(await invite.json()).token}/accept`, { data: {} })).status()).toBe(200);

  await page.goto(tripUrl);
  await expect(steps(page)).toHaveCount(10);
  await expect(steps(page).nth(4)).toHaveText(/^2 days not plannedJul 8, 2026 – Jul 10, 2026$/);
  for (const name of [t.addHere, t.addCrossingHere]) await expect(main(page).getByRole("link", { name })).toHaveCount(0);
  // Showing a stay on the map changes nothing: a reader has it too.
  await expect(timeline(page).getByRole("button", { name: new RegExp(`^${t.showOnMap}: `) })).toHaveCount(2);
  await expectNoSidewaysScroll(page);
});

test("a boat within one day between two stays: its two drives, its card and the split gap; removed, the gap is whole again with one drive", async ({ page, request }, testInfo) => {
  const user = await createUser(request, testInfo, "ferry");
  await logIn(page, user.username, user.password);
  await expect(page).toHaveURL("/");
  const tripUrl = await createTrip(page, "Eilanden");
  // Each 100 km from the next, the crossing 200 km: the fake's routes are 100 km for a degree, at 90 km/h.
  const at = (name: string, lat: number) => ({ name, lat, lon: 5 });
  const addTo = async (what: string, data: object) => {
    const added = await page.request.post(`/api${tripUrl}/${what}`, { data });
    expect(added.status()).toBe(201);
    return (await added.json()).id;
  };
  expect((await page.request.put(`/api${tripUrl}/home`, { data: at("Thuis", 52) })).status()).toBe(200);
  await addTo("stays", { type: "camping", place: at("Camping Zuid", 53), arrivalDate: "2026-07-04", departureDate: "2026-07-08" });
  await addTo("stays", { type: "hotel", place: at("Hotel Noord", 57), arrivalDate: "2026-07-10", departureDate: "2026-07-18" });
  const id = await addTo("crossings", { from: at("Puttgarden", 54), to: at("Rødby", 56), departureDate: "2026-07-09", arrivalDate: "2026-07-09", departureTime: "10:15" });

  await page.goto(tripUrl);
  const drive = "100.0 km1 hr 7 min";
  const boat = `Puttgarden → Rødby${en.crossings.crossing}Jul 9, 2026 10:15 – Jul 9, 2026`;
  await expect(steps(page)).toHaveText([
    "Thuis",
    `Thuis → Camping Zuid${drive}`,
    /^Camping Zuid.*4 nights$/,
    `1 day not plannedJul 8, 2026 – Jul 9, 2026${t.addHere}${t.addCrossingHere}`,
    `Camping Zuid → Puttgarden${drive}`,
    boat,
    `1 day not plannedJul 9, 2026 – Jul 10, 2026${t.addHere}${t.addCrossingHere}`,
    `Rødby → Hotel Noord${drive}`,
    /^Hotel Noord.*8 nights$/,
    /^Hotel Noord → Thuis500\.0 km/,
    // The 200 km of the crossing are not in it.
    `Thuis${t.total.replace("{distance}", "800.0 km")}`,
  ]);
  // Each part of the gap offers its own dates.
  const addHere = timeline(page).getByRole("link", { name: t.addHere });
  await expect(addHere.first()).toHaveAttribute("href", `${tripUrl}/stays/new?arrival=2026-07-08&departure=2026-07-09`);
  await expect(addHere.last()).toHaveAttribute("href", `${tripUrl}/stays/new?arrival=2026-07-09&departure=2026-07-10`);
  const addCrossingHere = timeline(page).getByRole("link", { name: t.addCrossingHere });
  await expect(addCrossingHere.first()).toHaveAttribute("href", `${tripUrl}/crossings/new?arrival=2026-07-08&departure=2026-07-09`);
  await expect(addCrossingHere.last()).toHaveAttribute("href", `${tripUrl}/crossings/new?arrival=2026-07-09&departure=2026-07-10`);
  await expectNoSidewaysScroll(page);
  // The legs list has the drives only.
  await openTab(page, en.route.title);
  await expect(main(page).getByRole("list", { name: en.legs.title }).getByRole("listitem")).toHaveCount(4);
  await openTab(page, t.title);

  await timeline(page).getByRole("link", { name: "Puttgarden → Rødby", exact: true }).click();
  await expect(page).toHaveURL(`${tripUrl}/crossings/${id}`);
  await main(page).getByRole("button", { name: en.crossings.remove, exact: true }).click();
  await main(page).getByRole("button", { name: en.crossings.removeConfirmed, exact: true }).click();
  await expect(page).toHaveURL(`${tripUrl}?tab=stays`);
  await openTab(page, t.title);
  await expect(steps(page)).toHaveCount(8);
  await expect(steps(page).nth(3)).toHaveText(/^2 days not plannedJul 8, 2026 – Jul 10, 2026/);
  await expect(steps(page).nth(4)).toHaveText(/^Camping Zuid → Hotel Noord400\.0 km/);
});

test("a night boat in a trip without stays has a timeline: the drive to the harbour, the boat with its night on board, and the drive home", async ({ page, request }, testInfo) => {
  const user = await createUser(request, testInfo, "nightboat");
  await logIn(page, user.username, user.password);
  await expect(page).toHaveURL("/");
  const tripUrl = await createTrip(page, "Noorden");
  expect((await page.request.put(`/api${tripUrl}/home`, { data: { name: "Thuis", lat: 52, lon: 5 } })).status()).toBe(200);
  const boat = { from: { name: "Kiel", lat: 54, lon: 5 }, to: { name: "Göteborg", lat: 57, lon: 5 }, departureDate: "2026-07-04", arrivalDate: "2026-07-05", departureTime: "18:45", arrivalTime: "09:15" };
  expect((await page.request.post(`/api${tripUrl}/crossings`, { data: boat })).status()).toBe(201);
  await page.goto(tripUrl);
  await expect(steps(page)).toHaveText([
    "Thuis",
    /^Thuis → Kiel200\.0 km/,
    `Kiel → Göteborg${en.crossings.crossing}Jul 4, 2026 18:45 – Jul 5, 2026 09:151 night on board`,
    /^13 days not plannedJul 5, 2026 – Jul 18, 2026/,
    /^Göteborg → Thuis500\.0 km/,
    `Thuis${t.total.replace("{distance}", "700.0 km")}`,
  ]);
  await expectNoSidewaysScroll(page);
});

test("a stay's stored picture is shown on its card: its place's own and an example photo, both loaded", async ({ page, request }, testInfo) => {
  const user = await createUser(request, testInfo, "pictures");
  await logIn(page, user.username, user.password);
  await expect(page).toHaveURL("/");
  const tripUrl = await createTrip(page, "Zomer");
  // At the fake's Rijksmuseum, whose picture the API stores when the place's details are looked at.
  const museum = await page.request.post(`/api${tripUrl}/stays`, {
    data: { type: "hotel", place: { name: "Hotel Museum", lat: 52.36, lon: 4.8852, osm: { type: "W", id: 29989787 } }, arrivalDate: "2026-07-04", departureDate: "2026-07-05" },
  });
  expect(museum.status()).toBe(201);
  expect((await page.request.get(`/api${tripUrl}/stays/${(await museum.json()).id}/details?lang=en`)).status()).toBe(200);
  // A stay with an example photo, chosen from the fake's Pixabay.
  const added = await page.request.post(`/api${tripUrl}/stays`, { data: duinen });
  expect(added.status()).toBe(201);
  const photo = `/api${tripUrl}/stays/${(await added.json()).id}/example-photo`;
  expect((await page.request.post(`${photo}/search`, { data: {} })).status()).toBe(200);
  expect((await page.request.put(photo, { data: { id: 1001 } })).status()).toBe(200);
  const stays = await (await page.request.get(`/api${tripUrl}/stays`)).json();
  expect(stays.map((each: { picture: string | null }) => each.picture)).toEqual(["place", "example"]);

  await page.goto(tripUrl);
  for (const index of [0, 2]) {
    const picture = steps(page).nth(index).locator("img");
    // Loaded lazily: brought into sight first.
    await picture.scrollIntoViewIfNeeded();
    await expect.poll(() => picture.evaluate((img: HTMLImageElement) => (img.complete ? img.naturalWidth : 0))).toBeGreaterThan(0);
  }
});

// Desert: wide capitals; camping: the larger headings (#115); both show the row action as icon and text. Forest: the action as an icon alone.
for (const { theme, below } of [{ theme: "desert", below: true }, { theme: "camping", below: true }, { theme: "forest", below: false }]) {
  test(`in the ${theme} theme a long stay name on its card has most of the card's width on a phone, with "show on map" ${below ? "under it" : "beside it"}; beside it on a wide screen (#115)`, async ({ page, request }, testInfo) => {
    const user = await createUser(request, testInfo, "timeline");
    await logIn(page, user.username, user.password);
    await expect(page).toHaveURL("/");
    expect((await page.request.put("/api/auth/me", { data: { theme } })).status()).toBe(200);
    const tripUrl = await createTrip(page, "Zomer");
    const name = "Camping De Grote Berk aan het Meer";
    expect((await page.request.post(`/api${tripUrl}/stays`, { data: stay("camping", name, 52.36, "2026-07-05", "2026-07-08") })).status()).toBe(201);
    await page.goto(tripUrl);

    const heading = timeline(page).getByRole("heading", { name });
    const action = timeline(page).getByRole("button", { name: `${t.showOnMap}: ${name}` });
    if (below) await expect(action).toContainText(t.showOnMap);
    else await expect(action).toHaveText("");
    const card = heading.locator("xpath=ancestor::*[contains(@class, 'chakra-card__root')][1]");
    const inner = await card.evaluate((element) => {
      const style = getComputedStyle(element);
      return element.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
    });
    const [nameBox, actionBox] = [(await heading.boundingBox())!, (await action.boundingBox())!];
    if (testInfo.project.name === "phone") expect(nameBox.width).toBeGreaterThanOrEqual(0.7 * inner);
    if (testInfo.project.name === "phone" && below) expect(actionBox.y).toBeGreaterThanOrEqual(nameBox.y + nameBox.height);
    else {
      expect(actionBox.x).toBeGreaterThanOrEqual(nameBox.x + nameBox.width);
      expect(actionBox.y).toBeLessThan(nameBox.y + nameBox.height);
    }
    await expectNoSidewaysScroll(page);
  });
}
