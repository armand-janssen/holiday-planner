import { expect, type Page } from "@playwright/test";
import en from "../../locales/en.json" with { type: "json" };
import { createTrip, createUser, expectNoSidewaysScroll, logIn, openTab, test } from "../helpers.ts";

test.use({ locale: "en-GB" });

const t = en.stays;
const main = (page: Page) => page.getByRole("main");
const field = (page: Page, label: string) => page.getByLabel(label, { exact: true });
const list = (page: Page, name: string) => main(page).getByRole("list", { name, exact: true });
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
  await expect(row.getByRole("button")).toHaveCount(0);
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
