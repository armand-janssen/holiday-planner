import { expect, type Page } from "@playwright/test";
import en from "../../locales/en.json" with { type: "json" };
import { createTrip, createUser, expectNoSidewaysScroll, logIn, openTab, test } from "../helpers.ts";

test.use({ locale: "en-GB" });

const t = en.stays;
const main = (page: Page) => page.getByRole("main");
const field = (page: Page, label: string) => page.getByLabel(label, { exact: true });
const list = (page: Page, name: string) => main(page).getByRole("list", { name, exact: true });
const map = (page: Page) => main(page).getByRole("region", { name: en.map.label });
const popup = (page: Page) => map(page).locator(".leaflet-popup");
const show = (page: Page, name: string) => main(page).getByRole("button", { name: `${en.timeline.showOnMap}: ${name}`, exact: true });
const none = { arrivalDate: null, departureDate: null };

/** A trip of the user, logged in on `page`, with these stays, added through the API: each a name with its dates. Answers its address and theirs. */
async function tripWith(page: Page, user: { username: string; password: string }, stays: [string, object][]) {
  await logIn(page, user.username, user.password);
  await expect(page).toHaveURL("/");
  const trip = await createTrip(page, "Zomer");
  const pages: string[] = [];
  for (const [index, [name, dates]] of stays.entries()) {
    const added = await page.request.post(`/api${trip}/stays`, { data: { type: "camping", place: { name, lat: 52 + index / 10, lon: 4.9 }, ...dates } });
    expect(added.status()).toBe(201);
    pages.push(`${trip}/stays/${(await added.json()).id}`);
  }
  return { trip, pages };
}

test("a stay without dates is added from a gap of the timeline: it is in its group and has a page, and the timeline and the total stay the same", async ({ page, request }, testInfo) => {
  const { trip } = await tripWith(page, await createUser(request, testInfo, "loose"), [
    ["Camping A", { arrivalDate: "2026-07-04", departureDate: "2026-07-08" }],
    ["Camping B", { arrivalDate: "2026-07-10", departureDate: "2026-07-18" }],
  ]);
  await page.goto(trip);
  const timeline = list(page, en.timeline.label);
  await expect(main(page).getByText(/^The whole journey: [\d.]+ km$/)).toBeVisible();
  const before = await timeline.textContent();
  const total = await main(page).getByText(/^The whole journey:/).textContent();

  await main(page).getByRole("link", { name: en.timeline.addHere }).click();
  await expect(field(page, t.arrivalDate)).toHaveValue("2026-07-08");
  // By its label, as a finger does.
  await main(page).getByText(t.noDatesYet, { exact: true }).click();
  await expect(field(page, t.arrivalDate)).toHaveCount(0);
  await field(page, en.places.coordinates).fill("50.8514, 5.6910");
  await field(page, en.places.name).fill("Camping Los");
  await field(page, t.price).fill("120");
  await expectNoSidewaysScroll(page);
  await main(page).getByRole("button", { name: en.places.save, exact: true }).click();

  await expect(page).toHaveURL(`${trip}?tab=stays`);
  await expect(list(page, t.title).getByRole("listitem")).toHaveCount(2);
  const row = list(page, t.withoutDates).getByRole("listitem");
  await expect(row).toHaveText(`Camping Los${t.types.camping}${t.withoutDates}`);
  await expectNoSidewaysScroll(page);
  await openTab(page, en.timeline.title);
  await expect(main(page).getByText(total!, { exact: true })).toBeVisible();
  expect(await timeline.textContent()).toBe(before);

  await openTab(page, t.title);
  await row.getByRole("link", { name: "Camping Los", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Camping Los");
  await expect(main(page).getByText("€120.00", { exact: true })).toBeVisible();
  await expect(main(page).getByText(t.withoutDates, { exact: true })).toBeVisible();
  await expect(main(page).getByRole("heading", { name: en.days.title })).toHaveCount(0);
  await expectNoSidewaysScroll(page);
});

test("a trip with only stays without dates says on its timeline that none has dates yet", async ({ page, request }, testInfo) => {
  const { trip } = await tripWith(page, await createUser(request, testInfo, "loose-only"), [["Camping Los", none]]);
  await page.goto(trip);
  await expect(main(page).getByText(en.timeline.emptyWithoutDates)).toBeVisible();
  await expect(main(page).getByRole("link", { name: t.add, exact: true })).toBeVisible();
  await openTab(page, t.title);
  await expect(list(page, t.withoutDates).getByRole("listitem")).toHaveCount(1);
  await expect(main(page).getByText(t.empty)).toHaveCount(0);
});

test("a reader sees a stay without dates in its group and on its page, without a way to change it", async ({ page, request }, testInfo) => {
  const reader = await createUser(request, testInfo, "loose-reader");
  const { trip, pages } = await tripWith(page, await createUser(request, testInfo, "loose-owner"), [["Camping Los", none]]);
  const invite = await page.request.post(`/api${trip}/invites`, { data: { permission: "reader" } });
  const { token } = await invite.json();
  await page.context().clearCookies();
  await logIn(page, reader.username, reader.password);
  await expect(page).toHaveURL("/");
  expect((await page.request.post(`/api/invites/${token}/accept`, { data: {} })).status()).toBe(200);
  await page.goto(`${trip}?tab=stays`);
  await expect(list(page, t.withoutDates).getByRole("listitem")).toHaveCount(1);
  await expect(main(page).getByRole("link", { name: t.add, exact: true })).toHaveCount(0);
  await page.goto(pages[0]!);
  await expect(main(page).getByText(t.withoutDates, { exact: true })).toBeVisible();
  for (const name of [t.edit, t.remove, t.addOption]) await expect(main(page).getByRole("button", { name, exact: true })).toHaveCount(0);
});

/** A trip with a stay with dates, one without far away, and a POI near that one, assigned to it or to none; and the travel times asked for since. */
async function tripWithPoi(page: Page, user: { username: string; password: string }, assigned: boolean) {
  const made = await tripWith(page, user, [["Camping A", { arrivalDate: "2026-07-04", departureDate: "2026-07-08" }], ["Camping Los", { ...none, place: { name: "Camping Los", lat: 45.9, lon: 6.1 } }]]);
  const stayId = assigned ? made.pages[1]!.split("/").at(-1) : null;
  const poi = await page.request.post(`/api${made.trip}/pois`, { data: { category: "museum", source: "coordinates", place: { name: "Museum", lat: 45.91, lon: 6.12 }, stayId } });
  expect(poi.status()).toBe(201);
  const asked: string[] = [];
  page.on("request", (request) => request.url().includes("/travel-times") && asked.push(request.url()));
  return { ...made, asked };
}

test("a stay without dates is on the trip's map with a marker of its own, and its row shows it there", async ({ page, request }, testInfo) => {
  const { trip } = await tripWithPoi(page, await createUser(request, testInfo, "loose-map"), false);
  await page.goto(`${trip}?tab=stays`);
  const marker = (name: string) => map(page).getByRole("button", { name, exact: true });
  // The first view has them all, also the one far away; the round sign is only of the one without dates.
  for (const name of ["Camping A", "Camping Los", "Museum"]) await expect(marker(name)).toBeInViewport();
  await expect(marker("Camping Los").locator("circle")).toHaveCount(1);
  await expect(marker("Camping A").locator("circle")).toHaveCount(0);
  await show(page, "Camping Los").click();
  await expect(popup(page)).toContainText(t.withoutDates);
  await expect(popup(page).getByRole("link", { name: "Camping Los", exact: true })).toBeVisible();
  await expect(map(page)).toBeInViewport({ ratio: 0.9 });
  await expect(page).toHaveURL(`${trip}?tab=stays`);
  await expectNoSidewaysScroll(page);
});

test("a POI is assigned to a stay without dates on the POIs tab, and is on that stay's page without travel times", async ({ page, request }, testInfo) => {
  const { trip, pages, asked } = await tripWithPoi(page, await createUser(request, testInfo, "loose-poi"), false);
  await page.goto(`${trip}?tab=pois`);
  const group = `Camping Los (${t.withoutDates})`;
  await main(page).getByRole("button", { name: en.pois.select, exact: true }).click();
  await main(page).getByRole("checkbox", { name: "Museum", exact: true }).locator("..").click();
  await page.getByLabel(en.pois.assignTo).selectOption({ label: group });
  await main(page).getByRole("button", { name: en.pois.assign, exact: true }).click();
  await expect(list(page, group).getByRole("listitem")).toHaveCount(1);
  await expect(list(page, en.pois.unassigned)).toHaveCount(0);
  await expectNoSidewaysScroll(page);

  await page.goto(pages[1]!);
  await expect(list(page, en.pois.title).getByRole("listitem")).toHaveCount(1);
  await expect(main(page).getByLabel(en.travelTimes.sortBy)).toHaveCount(0);
  await expect(main(page).getByRole("heading", { name: en.days.title })).toHaveCount(0);
  await map(page).getByRole("button", { name: "Museum", exact: true }).click();
  await expect(popup(page).getByRole("link", { name: "Museum", exact: true })).toBeVisible();
  await expect(popup(page)).not.toContainText(en.travelTimes.modes["driving-car"]);
  await expectNoSidewaysScroll(page);
  expect(asked).toEqual([]);
});

test("a reader sees a stay without dates on the map and its POIs, without a way to change them", async ({ page, request }, testInfo) => {
  const reader = await createUser(request, testInfo, "loose-seer");
  const { trip, pages, asked } = await tripWithPoi(page, await createUser(request, testInfo, "loose-host"), true);
  const { token } = await (await page.request.post(`/api${trip}/invites`, { data: { permission: "reader" } })).json();
  await page.context().clearCookies();
  await logIn(page, reader.username, reader.password);
  await expect(page).toHaveURL("/");
  expect((await page.request.post(`/api/invites/${token}/accept`, { data: {} })).status()).toBe(200);
  await page.goto(`${trip}?tab=pois`);
  await expect(list(page, `Camping Los (${t.withoutDates})`).getByRole("listitem")).toHaveCount(1);
  await expect(main(page).getByRole("button", { name: en.pois.select, exact: true })).toHaveCount(0);
  await openTab(page, t.title);
  await show(page, "Camping Los").click();
  await expect(popup(page)).toContainText(t.withoutDates);
  await page.goto(pages[1]!);
  await expect(list(page, en.pois.title).getByRole("listitem")).toHaveCount(1);
  await expect(main(page).getByRole("link", { name: en.pois.add, exact: true })).toHaveCount(0);
  expect(asked).toEqual([]);
});
