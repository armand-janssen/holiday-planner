import { expect, type Page } from "@playwright/test";
import en from "../../locales/en.json" with { type: "json" };
import nl from "../../locales/nl.json" with { type: "json" };
import { createTrip, createUser, expectFormRow, expectNoSidewaysScroll, logIn as logInAs, openEditMode, test } from "../helpers.ts";

test.use({ locale: "en-GB" });

// Every test has a user of its own, so each starts with an empty trip list, in every run.
let user: Awaited<ReturnType<typeof createUser>>;
test.beforeEach(async ({ request }, testInfo) => {
  user = await createUser(request, testInfo, "trips");
});

async function logIn(page: Page, messages = en) {
  await logInAs(page, user.username, user.password, messages);
  await expect(page).toHaveURL("/");
}

const main = (page: Page) => page.getByRole("main");
const heading = (page: Page) => page.getByRole("heading", { level: 1 });
const confirmation = (messages: typeof en, name: string) => messages.trips.deleteConfirm.replace("{name}", () => name);

test("a new user has no trips, creates the first one and sees it exactly as entered, in English and in Dutch", async ({ page, browser }) => {
  const name = `<b>Zomer & "zo"</b> 🚐`;
  const t = en.trips;
  await logIn(page);

  // The empty state: one line, and the action to create the first trip.
  await expect(heading(page)).toHaveText(t.title);
  await expect(main(page).getByText(t.empty, { exact: true })).toBeVisible();
  await expect(main(page).getByRole("listitem")).toHaveCount(0);
  await expectNoSidewaysScroll(page);
  await main(page).getByRole("link", { name: t.createFirst }).click();
  await expect(page).toHaveURL("/trips/new");
  await expect(heading(page)).toHaveText(t.newTrip);

  // What the API refuses shows next to the field it is about.
  const create = page.getByRole("button", { name: t.create });
  await create.click();
  await expect(page.getByLabel(t.name)).toHaveAccessibleDescription(t.invalid.name);
  await page.getByLabel(t.name).fill(name);
  await create.click();
  await expect(page.getByLabel(t.startDate)).toHaveAccessibleDescription(t.invalid.startDate);
  await page.getByLabel(t.startDate).fill("2026-07-04");
  await page.getByLabel(t.endDate).fill("2026-07-03");
  await create.click();
  await expect(page.getByLabel(t.endDate)).toHaveAccessibleDescription(t.invalid.endDateBeforeStart);
  await expectNoSidewaysScroll(page);
  await expect(page).toHaveURL("/trips/new");

  await page.getByLabel(t.endDate).fill("2026-07-18");
  await page.getByLabel(t.travelMode).selectOption({ label: t.travelModes.caravan });
  await create.click();

  // The trip's page: name, dates and the translated travel mode.
  await expect(page).toHaveURL(/\/trips\/\d+$/);
  const tripUrl = page.url();
  await expect(heading(page)).toHaveText(name);
  await expect(main(page)).toContainText("Jul 4, 2026 – Jul 18, 2026");
  await expect(main(page)).toContainText(`${t.travelMode}: ${t.travelModes.caravan}`);
  await expectNoSidewaysScroll(page);

  // The list now holds the trip, and no longer says it is empty.
  await page.getByRole("banner").getByRole("link", { name: en.app.name }).click();
  await expect(main(page).getByRole("listitem")).toHaveCount(1);
  await expect(main(page).getByRole("listitem").getByRole("link")).toHaveText(name);
  await expect(main(page).getByRole("listitem")).toContainText("Jul 4, 2026 – Jul 18, 2026");
  await expect(main(page).getByText(t.empty)).toHaveCount(0);
  await expect(main(page).getByRole("link", { name: t.newTrip })).toBeVisible();
  await expectNoSidewaysScroll(page);

  // On a Dutch device the same user sees the same name, with Dutch around it.
  const dutch = await browser.newContext({ locale: "nl-NL" });
  try {
    const dutchPage = await dutch.newPage();
    await logIn(dutchPage, nl);
    await expect(heading(dutchPage)).toHaveText(nl.trips.title);
    await expect(main(dutchPage).getByRole("listitem").getByRole("link")).toHaveText(name);
    await expect(main(dutchPage).getByRole("listitem")).toContainText("4 jul 2026 – 18 jul 2026");
    await main(dutchPage).getByRole("listitem").getByRole("link").click();
    await expect(dutchPage).toHaveURL(tripUrl);
    await expect(heading(dutchPage)).toHaveText(name);
    await expect(main(dutchPage)).toContainText("4 jul 2026 – 18 jul 2026");
    await expect(main(dutchPage)).toContainText(`${nl.trips.travelMode}: ${nl.trips.travelModes.caravan}`);
    await dutchPage.getByRole("button", { name: nl.trips.edit }).click();
    await expect(dutchPage.getByLabel(nl.trips.name)).toHaveValue(name);
    await dutchPage.getByRole("button", { name: nl.trips.delete }).click();
    await expect(main(dutchPage).getByText(confirmation(nl, name), { exact: true })).toBeVisible();
    await expectNoSidewaysScroll(dutchPage);
  } finally {
    await dutch.close();
  }
});

test("the owner edits a trip, and deletes it after a confirmation that names it", async ({ page }) => {
  const t = en.trips;
  await logIn(page);
  await page.goto(await createTrip(page, "Zomer"));
  const tripUrl = page.url();
  await expect(heading(page)).toHaveText("Zomer");
  await expect(main(page)).toContainText(`${t.travelMode}: ${t.travelModes.car}`);

  // Edit: the form holds the trip as it is; a refused value stays in the form with its message.
  await page.getByRole("button", { name: t.edit }).click();
  await expect(page.getByLabel(t.name)).toHaveValue("Zomer");
  await expect(page.getByLabel(t.startDate)).toHaveValue("2026-07-04");
  await expect(page.getByLabel(t.endDate)).toHaveValue("2026-07-18");
  // The short fields: next to each other on a wide screen, under each other on a phone (#68).
  await expectFormRow(page, [page.getByLabel(t.startDate), page.getByLabel(t.endDate)]);
  // The longest name there is, without a space to break it at.
  const longName = "W".repeat(100);
  await page.getByLabel(t.name).fill(`${longName}W`);
  await page.getByRole("button", { name: t.save }).click();
  await expect(page.getByLabel(t.name)).toHaveAccessibleDescription(t.invalid.name);
  await page.getByLabel(t.name).fill(longName);
  // A one-day trip, on the last day of the year.
  await page.getByLabel(t.startDate).fill("2026-12-31");
  await page.getByLabel(t.endDate).fill("2026-12-31");
  await page.getByLabel(t.travelMode).selectOption({ label: t.travelModes.camper });
  await page.getByRole("button", { name: t.save }).click();
  await expect(heading(page)).toHaveText(longName);
  await expect(main(page)).toContainText("Dec 31, 2026 – Dec 31, 2026");
  await expect(main(page)).toContainText(`${t.travelMode}: ${t.travelModes.camper}`);
  await expect(page).toHaveURL(tripUrl);
  await expectNoSidewaysScroll(page);
  // It was saved, not only shown.
  await page.reload();
  await expect(heading(page)).toHaveText(longName);
  await expect(main(page)).toContainText("Dec 31, 2026 – Dec 31, 2026");

  // Delete, in edit mode only, asks first, naming the trip; cancelling keeps it, and what was typed in the form.
  await expect(page.getByRole("button", { name: t.delete, exact: true })).toHaveCount(0);
  await openEditMode(page);
  await page.getByLabel(t.name).fill("Not saved yet");
  await page.getByRole("button", { name: t.delete, exact: true }).click();
  await expect(main(page).getByText(confirmation(en, longName), { exact: true })).toBeVisible();
  await expectNoSidewaysScroll(page);
  await page.getByRole("button", { name: t.cancel }).click();
  await expect(main(page).getByText(confirmation(en, longName))).toHaveCount(0);
  await expect(page.getByLabel(t.name)).toHaveValue("Not saved yet");
  await page.reload();
  await expect(heading(page)).toHaveText(longName);

  await openEditMode(page);
  await page.getByRole("button", { name: t.delete, exact: true }).click();
  await page.getByRole("button", { name: t.deleteConfirmed }).click();
  await expect(page).toHaveURL("/");
  await expect(main(page).getByText(t.empty, { exact: true })).toBeVisible();
  await expect(main(page).getByRole("listitem")).toHaveCount(0);
  await page.goto(tripUrl);
  await expect(main(page).getByRole("alert")).toHaveText(en.errors.not_found);
});

test("someone else's trip is not in the list and its address shows nothing of it", async ({ page, browser, request }, testInfo) => {
  await logIn(page);
  const tripUrl = await createTrip(page, "Only for the owner");
  const stranger = await createUser(request, testInfo, "stranger");
  const other = await browser.newContext({ locale: "en-GB" });
  try {
    const otherPage = await other.newPage();
    await logInAs(otherPage, stranger.username, stranger.password);
    await expect(otherPage).toHaveURL("/");
    await expect(main(otherPage).getByText(en.trips.empty, { exact: true })).toBeVisible();
    await expect(main(otherPage).getByRole("listitem")).toHaveCount(0);
    await otherPage.goto(tripUrl);
    await expect(main(otherPage).getByRole("alert")).toHaveText(en.errors.not_found);
    await expect(main(otherPage)).not.toContainText("Only for the owner");
    await expect(main(otherPage).getByRole("button")).toHaveCount(0);
    // The same as for a trip that never existed.
    await otherPage.goto("/trips/999999999999");
    await expect(main(otherPage).getByRole("alert")).toHaveText(en.errors.not_found);
  } finally {
    await other.close();
  }
});
