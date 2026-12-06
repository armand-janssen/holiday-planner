import { expect, type Page } from "@playwright/test";
import en from "../../locales/en.json" with { type: "json" };
import { admin, createTrip, createUser, expectNoSidewaysScroll, logIn, openTab, test } from "../helpers.ts";

test.use({ locale: "en-GB" });

const main = (page: Page) => page.getByRole("main");
const heading = (page: Page) => page.getByRole("heading", { level: 1 });

test("an admin switches to all trips, opens another user's trip and renames it, and the owner sees the change", async ({ page, browser, request }, testInfo) => {
  const t = en.trips;
  const owner = await createUser(request, testInfo, "owned");
  const name = `Van ${owner.username}`;
  const renamed = `Door admin ${owner.username}`;

  // The owner's trip, made in a browser of its own.
  const context = await browser.newContext();
  const ownerPage = await context.newPage();
  try {
    await logIn(ownerPage, owner.username, owner.password);
    await expect(ownerPage).toHaveURL("/");
    const tripUrl = await createTrip(ownerPage, name);

    // The admin's list holds only own and member trips, with a switch to all trips.
    await logIn(page, admin.username, admin.password);
    await expect(page).toHaveURL("/");
    await expect(main(page).getByRole("link", { name })).toHaveCount(0);
    await main(page).getByRole("link", { name: t.showAll }).click();
    await expect(page).toHaveURL("/?all=true");
    const entry = main(page).getByRole("listitem").filter({ has: page.getByRole("link", { name, exact: true }) });
    await expect(entry).toContainText(t.owner.replace("{name}", owner.name));
    await expect(entry).toContainText(en.sharing.role.replace("{role}", en.sharing.permissions.admin));
    await expectNoSidewaysScroll(page);
    // The switch survives a reload.
    await page.reload();
    await expect(entry).toBeVisible();

    // The trip offers the admin everything the owner gets, the sharing section too.
    await entry.getByRole("link", { name, exact: true }).click();
    await expect(page).toHaveURL(tripUrl);
    await expect(heading(page)).toHaveText(name);
    await expect(main(page).getByRole("button", { name: t.delete, exact: true })).toBeVisible();
    await openTab(page, en.stays.title);
    await expect(main(page).getByRole("link", { name: en.stays.addFirst })).toBeVisible();
    await openTab(page, en.sharing.title);
    await expect(main(page).getByRole("button", { name: en.sharing.createLink })).toBeVisible();
    await expectNoSidewaysScroll(page);
    await main(page).getByRole("button", { name: t.edit }).click();
    await page.getByLabel(t.name).fill(renamed);
    await page.getByRole("button", { name: t.save }).click();
    await expect(heading(page)).toHaveText(renamed);

    // Back to the admin's own trips: the switch leads there, and the trip is not among them.
    await page.goto("/?all=true");
    await main(page).getByRole("link", { name: t.showMine }).click();
    await expect(page).toHaveURL("/");
    await expect(main(page).getByRole("link", { name: t.showAll })).toBeVisible();
    await expect(main(page).getByRole("link", { name: renamed })).toHaveCount(0);

    // The owner sees the change.
    await ownerPage.goto("/");
    await expect(main(ownerPage).getByRole("link", { name: renamed, exact: true })).toBeVisible();
    // Someone who is not an admin gets no switch, and asking for all trips shows only their own.
    await expect(main(ownerPage).getByRole("link", { name: t.showAll })).toHaveCount(0);
    await ownerPage.goto("/?all=true");
    await expect(main(ownerPage).getByRole("link", { name: renamed, exact: true })).toBeVisible();
    await expect(main(ownerPage).getByText(t.owner.replace("{name}", owner.name))).toHaveCount(0);
  } finally {
    await context.close();
  }
});
