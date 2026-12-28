import { expect, type Locator, type Page } from "@playwright/test";
import en from "../../locales/en.json" with { type: "json" };
import nl from "../../locales/nl.json" with { type: "json" };
import { addedCategory, admin, createTrip, createUser, expectNoSidewaysScroll, logIn, openTab, poiCategories, test } from "../helpers.ts";

test.use({ locale: "en-GB" });

// Every test shares the categories: these tests change only the ones they added, and remove them.
const t = en.categories;
const added: string[] = [];
const trips: string[] = [];
const main = (page: Page) => page.getByRole("main");
const button = (page: Page, name: string) => main(page).getByRole("button", { name, exact: true });
/** The button of the category `name` with this text, such as "Edit “{name}”". */
const action = (page: Page, text: string, name: string) => button(page, text.replace("{name}", name));
const rows = (page: Page) => main(page).getByRole("list", { name: t.list }).locator("> li");
const row = (page: Page, name: string) => rows(page).filter({ has: page.getByText(name, { exact: true }) });
const icon = (scope: Locator, name: string) => scope.locator(`svg.lucide-${name}`);

test.afterEach(async ({ request }) => {
  if (added.length === 0) return;
  // Also when the test stopped halfway: an admin deletes any trip, and with it the POI that has the category.
  expect((await request.post("/api/auth/login", { data: admin })).status()).toBe(200);
  for (const tripUrl of trips) await request.delete(`/api${tripUrl}`, { data: {} });
  const all = (await (await request.get("/api/poi-categories/details")).json()) as { code: string; names: { nl: string } }[];
  for (const { code } of all.filter(({ names }) => added.includes(names.nl))) await request.delete(`/api/poi-categories/${code}`, { data: {} });
  added.length = trips.length = 0;
});

async function openCategories(page: Page, messages = en) {
  await logIn(page, admin.username, admin.password, messages);
  await page.getByRole("navigation").getByRole("link", { name: messages.categories.title }).click();
  await expect(page.getByRole("heading", { name: messages.categories.title, level: 1 })).toBeVisible();
}
/** Whether the category `name` is before the seeded one `before` in the list. */
async function isBefore(page: Page, name: string, before: string) {
  const texts = await rows(page).allTextContents();
  return texts.findIndex((text) => text.includes(name)) < texts.findIndex((text) => text.startsWith(before));
}
/** Presses the button that moves the category until it is, or is not, before parking: another test's category may be between them. */
async function moveAcrossParking(page: Page, name: string, text: string, before: boolean) {
  for (let step = 0; step < 6 && (await isBefore(page, name, poiCategories.parking.en)) !== before; step++) {
    await Promise.all([page.waitForResponse(/\/move$/), action(page, text, name).click()]);
    // The buttons are off until the list shows the new order.
    await expect(action(page, t.editLabel, name)).toBeEnabled();
  }
  expect(await isBefore(page, name, poiCategories.parking.en)).toBe(before);
}

test("an admin adds a category, moves it, disables it while a POI has it, and deletes it when none has; everyone sees each change", async ({ page, browser, request }, testInfo) => {
  test.slow();
  const user = await createUser(request, testInfo, "categories");
  const id = `${testInfo.project.name} ${Date.now().toString(36)}`;
  const names = { nl: `${addedCategory} bad ${id}`, en: `${addedCategory} pool ${id}` };
  const renamed = `${addedCategory} lido ${id}`;
  added.push(names.nl);
  await openCategories(page);

  // A refusal is at its field, which gets the focus.
  await button(page, t.new).click();
  const [dutch, english] = [page.getByLabel(t.nameNl), page.getByLabel(t.nameEn)];
  await expect(dutch).toBeFocused();
  await dutch.fill(names.nl);
  await english.fill(` ${poiCategories.beach.en.toUpperCase()} `);
  const radio = (name: string) => page.getByRole("radiogroup", { name: t.icon }).getByRole("radio", { name, exact: true });
  if (testInfo.project.name === "phone") await page.getByRole("radiogroup").locator("label").filter({ hasText: t.icons.playground }).tap();
  else {
    // By keyboard: chosen with the space bar, and on with the arrows.
    await radio(t.icons.activity).press("Space");
    await expect(radio(t.icons.activity)).toBeChecked();
    await radio(t.icons.activity).press("ArrowRight");
  }
  await expect(radio(t.icons.playground)).toBeChecked();
  await expectNoSidewaysScroll(page);
  await button(page, t.save).click();
  await expect(english).toHaveAccessibleDescription(t.invalid.names.taken);
  await expect(english).toBeFocused();
  await english.fill(names.en);
  await button(page, t.save).click();
  await expect(action(page, t.editLabel, names.en)).toBeFocused();
  await expect(row(page, names.en)).toContainText(names.nl);
  await expect(row(page, names.en)).toContainText("0 POIs");
  await expect(icon(row(page, names.en), "toy-brick")).toBeVisible();

  // Before parking and back; "other" stays last and has nothing but its edit button.
  await moveAcrossParking(page, names.en, t.upLabel, true);
  await moveAcrossParking(page, names.en, t.downLabel, false);
  await expect(rows(page).last().getByRole("button")).toHaveCount(1);
  await expect(rows(page).last().getByRole("button")).toHaveAccessibleName(t.editLabel.replace("{name}", poiCategories.other.en));
  await expect(rows(page).last()).toContainText(poiCategories.other.en);

  const other = await browser.newContext({ locale: "en-GB" });
  try {
    const userPage = await other.newPage();
    await logIn(userPage, user.username, user.password);
    await expect(userPage).toHaveURL("/");
    const tripUrl = await createTrip(userPage, "Zomer");
    trips.push(tripUrl);
    const category = userPage.getByLabel(en.pois.category, { exact: true });
    const save = userPage.getByRole("button", { name: en.places.save, exact: true });
    await userPage.goto(`${tripUrl}/pois/new`);
    await userPage.getByLabel(en.places.coordinates, { exact: true }).fill("52.35, 4.9");
    await userPage.getByLabel(en.places.name, { exact: true }).fill("Plek");
    await category.selectOption({ label: names.en });
    await save.click();
    await expect(userPage).toHaveURL(`${tripUrl}?tab=pois`);

    // One POI has it: delete is not offered any more. Renamed, with another icon, and disabled.
    await page.reload();
    await expect(row(page, names.en)).toContainText("1 POI");
    await expect(action(page, t.deleteLabel, names.en)).toHaveCount(0);
    await action(page, t.editLabel, names.en).click();
    await expect(dutch).toBeFocused();
    await english.fill(renamed);
    await page.getByRole("radiogroup").locator("label").filter({ hasText: t.icons.swimming }).click();
    await button(page, t.save).click();
    await expect(action(page, t.editLabel, renamed)).toBeFocused();
    await action(page, t.disableLabel, renamed).click();
    await expect(action(page, t.enableLabel, renamed)).toBeFocused();
    await expect(row(page, renamed)).toContainText(t.disabled);
    await expectNoSidewaysScroll(page);

    // The POI keeps it, with its new name and icon, also when something else is changed.
    await userPage.goto(tripUrl);
    await openTab(userPage, en.pois.title);
    const poi = userPage.getByRole("tabpanel").getByRole("list", { name: en.pois.unassigned }).locator("> li");
    await expect(poi).toContainText(renamed);
    await expect(icon(poi, "waves-ladder")).toBeVisible();
    await poi.getByRole("link", { name: "Plek", exact: true }).click();
    // The trip's page has an edit button too.
    await expect(userPage.getByRole("heading", { level: 1 })).toHaveText("Plek");
    await userPage.getByRole("button", { name: en.pois.edit, exact: true }).click();
    await expect(category.locator("option:checked")).toHaveText(renamed);
    await userPage.getByLabel(en.pois.notes, { exact: true }).fill("Dicht op maandag");
    await save.click();
    // The form has made way for the POI's page.
    await expect(category).toHaveCount(0);
    await expect(userPage.getByRole("main").getByText("Dicht op maandag")).toBeVisible();
    await expect(userPage.getByRole("main").getByText(renamed, { exact: true })).toBeVisible();
    // A new POI does not get it.
    await userPage.goto(`${tripUrl}/pois/new`);
    await expect(category.locator("option", { hasText: poiCategories.other.en })).toHaveCount(1);
    await expect(category.locator("option", { hasText: renamed })).toHaveCount(0);

    // Without a POI it is deleted, after a confirmation.
    expect((await userPage.request.delete(`/api${tripUrl}`, { data: {} })).status()).toBe(204);
  } finally {
    await other.close();
  }
  await page.reload();
  await action(page, t.deleteLabel, renamed).click();
  await expect(main(page).getByText(t.deleteConfirm.replace("{name}", renamed))).toBeVisible();
  await expect(button(page, t.cancel)).toBeFocused();
  await expectNoSidewaysScroll(page);
  await button(page, t.deleteConfirmed).click();
  await expect(row(page, renamed)).toHaveCount(0);
  // On to what took its place: "other", or the category of a test next to this one.
  await expect(rows(page).locator('[data-focus$="-edit"]:focus')).toHaveCount(1);
});

test("someone who is not an admin does not see the page in the menu, and is refused there", async ({ page, request }, testInfo) => {
  const user = await createUser(request, testInfo, "nocategories");
  await logIn(page, user.username, user.password);
  await expect(page.getByRole("navigation").getByRole("link", { name: en.profile.title })).toBeVisible();
  await expect(page.getByRole("navigation").getByRole("link", { name: t.title })).toHaveCount(0);
  await page.goto("/categories");
  await expect(main(page).getByRole("alert")).toHaveText(en.errors.forbidden);
  await expect(rows(page)).toHaveCount(0);
});

test.describe("in Dutch, in dark mode", () => {
  test.use({ locale: "nl-NL", colorScheme: "dark" });

  test("the list, the form of 'other' and the admin's menu fit the screen", async ({ page }) => {
    await openCategories(page, nl);
    await expect(main(page).getByRole("list", { name: nl.categories.list }).locator("> li").first()).toContainText(poiCategories.museum.nl);
    await expectNoSidewaysScroll(page);
    await button(page, nl.categories.editLabel.replace("{name}", poiCategories.other.nl)).click();
    await expect(page.getByLabel(nl.categories.nameNl)).toHaveValue(poiCategories.other.nl);
    await expect(page.getByLabel(nl.categories.photoWords)).toHaveCount(0);
    // As large as a finger needs.
    for (const label of await page.getByRole("radiogroup").locator("label").all()) expect((await label.boundingBox())!.width).toBeGreaterThanOrEqual(44);
    await expectNoSidewaysScroll(page);
  });
});
