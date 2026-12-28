import { expect, type Locator, type Page } from "@playwright/test";
import en from "../../locales/en.json" with { type: "json" };
import { createTrip, createUser, expectNoSidewaysScroll, logIn, openEditMode, test } from "../helpers.ts";

test.use({ locale: "en-GB" });

const t = en.headerPhoto;
const main = (page: Page) => page.getByRole("main");
const header = (page: Page) => main(page).getByTestId("header-image");
const headerImage = (page: Page) => header(page).locator("img");

/** The header image's address and its width once loaded: 0 while it is not. */
const loaded = (page: Page) => headerImage(page).evaluate((image: HTMLImageElement) => [image.getAttribute("src"), image.complete ? image.naturalWidth : 0]);

/**
 * The header leaves room for the map: on a wide screen the page does not scroll; on a phone, with the
 * page at its top, all of the map's 320 px are within the test's screen, below the strip, the name and
 * the Edit button. That screen is an iPhone 13's whole 844 px; Safari shows only about 664 px of it.
 */
async function expectRoomForTheMap(page: Page, phone: boolean) {
  const map = (await main(page).getByRole("region", { name: en.map.label }).boundingBox())!;
  const { scrollHeight, clientHeight, scrollY } = await page.evaluate(() => ({
    scrollHeight: document.documentElement.scrollHeight,
    clientHeight: document.documentElement.clientHeight,
    scrollY: window.scrollY,
  }));
  if (phone) {
    // Measured from the top of the page: a page scrolled down would put the map higher on the screen.
    expect(scrollY).toBe(0);
    expect(map.height).toBeGreaterThanOrEqual(320);
    expect(map.y + map.height).toBeLessThanOrEqual(clientHeight);
  } else expect(scrollHeight).toBeLessThanOrEqual(clientHeight);
  await expectNoSidewaysScroll(page);
}

test("a trip shows its theme's header photo, or one of its own chosen from the fake's Pixabay with its credit, also in the trip list", async ({ page, request }, testInfo) => {
  const phone = testInfo.project.name === "phone";
  const user = await createUser(request, testInfo, "header");
  await logIn(page, user.username, user.password);
  await expect(page).toHaveURL("/");
  const tripUrl = await createTrip(page, "Texel");
  const own = new RegExp(`^/api${tripUrl}/header-photo/file`);

  // The default theme has no photo: no header image, on the trip page or in the list.
  await page.goto(tripUrl);
  await expect(main(page).getByRole("heading", { name: "Texel" })).toBeVisible();
  await expect(header(page)).toHaveCount(0);
  await page.goto("/");
  await expect(main(page).getByRole("listitem").locator("img")).toHaveCount(0);

  // With a theme, its photo, from the app itself.
  expect((await page.request.put("/api/auth/me", { data: { theme: "forest" } })).status()).toBe(200);
  await page.goto(tripUrl);
  await expect.poll(() => loaded(page)).toEqual(["/themes/forest.jpg", 1280]);
  await expect(header(page)).not.toContainText(t.label);
  await expectRoomForTheMap(page, phone);

  // An editor chooses one of the trip's own, in edit mode: the search starts with the trip's name.
  await expect(main(page).getByRole("button", { name: t.find })).toHaveCount(0);
  await openEditMode(page);
  await main(page).getByLabel(en.trips.name, { exact: true }).fill("Not saved yet");
  await main(page).getByRole("button", { name: t.find }).click();
  const dialog = page.getByRole("dialog", { name: t.chooserTitle });
  await expect(dialog.getByLabel(en.examplePhoto.words)).toHaveValue("Texel");
  await dialog.getByRole("button", { name: en.examplePhoto.photoBy.replace("{photographer}", "Anna de Vries") }).click();
  await expect(dialog).toHaveCount(0);
  // Pixabay's large size: the fake's large picture (fake/picture-large.jpg) is 640 pixels wide, its web size 320.
  await expect.poll(() => loaded(page)).toEqual([`/api${tripUrl}/header-photo/file?v=1`, 640]);
  await expect(header(page)).toHaveText(`${t.label}: Anna de Vries / ${en.examplePhoto.source}`);
  // Both of the photo's buttons are shown now, and what was typed in the trip's form is still there.
  await expect(main(page).getByRole("button", { name: t.another })).toBeVisible();
  await expect(main(page).getByRole("button", { name: t.remove })).toBeVisible();
  await expect(main(page).getByLabel(en.trips.name, { exact: true })).toHaveValue("Not saved yet");
  await expectNoSidewaysScroll(page);
  await expect(header(page).getByRole("link", { name: en.examplePhoto.source })).toHaveAttribute("href", "https://pixabay.com/photos/example-1001/");
  // Out of edit mode the photo stays and its buttons go.
  await main(page).getByRole("button", { name: en.trips.cancel, exact: true }).click();
  await expect(main(page).getByRole("button", { name: t.another })).toHaveCount(0);
  await expect(main(page).getByRole("button", { name: t.remove })).toHaveCount(0);
  await expect(header(page)).toBeVisible();
  await page.evaluate(() => window.scrollTo(0, 0));
  await expectRoomForTheMap(page, phone);

  // The list shows it as a small strip.
  await page.goto("/");
  await expect(main(page).getByRole("listitem").locator("img")).toHaveAttribute("src", own);

  // Removed: the theme's photo is back.
  await page.goto(tripUrl);
  await expect(headerImage(page)).toHaveAttribute("src", own);
  await openEditMode(page);
  await main(page).getByRole("button", { name: t.remove }).click();
  await expect.poll(() => loaded(page)).toEqual(["/themes/forest.jpg", 1280]);
  await expect(main(page).getByRole("button", { name: t.find })).toBeVisible();

  // The theme photos' credits, linked from the profile.
  await page.goto("/profile");
  await main(page).getByRole("link", { name: en.credits.link }).click();
  await expect(main(page).getByRole("heading", { name: en.credits.title })).toBeVisible();
  await expect(main(page).getByRole("listitem")).toHaveCount(7);
  await expect(main(page).getByRole("link", { name: "Photo: cocoparisienne / Pixabay" })).toHaveAttribute("href", /^https:\/\/pixabay\.com\/photos\//);
  await expectNoSidewaysScroll(page);
});

/**
 * Opens `url` with its pictures failing before the page is ready: the theme photo's request is refused
 * and the page's scripts are held back until the browser has given that picture up.
 */
async function openWithPictureFailedEarly(page: Page, url: string, picture: Locator) {
  let release = () => {};
  const failed = new Promise<void>((resolve) => (release = resolve));
  await page.route("**/themes/*.jpg", (route) => route.abort());
  await page.route("**/_next/static/**/*.js", async (route) => {
    await failed;
    await route.continue();
  });
  await page.goto(url, { waitUntil: "commit" });
  await expect.poll(() => picture.evaluate((image: HTMLImageElement) => image.complete && image.naturalWidth === 0)).toBe(true);
  release();
  await page.unrouteAll({ behavior: "wait" });
}

/** A user of the test's own with the forest theme, logged in on `page`, and their trip "Texel". Answers the trip's address. */
async function forestTrip(page: Page, request: Parameters<typeof createUser>[0], testInfo: Parameters<typeof createUser>[1]) {
  const user = await createUser(request, testInfo, "header");
  await logIn(page, user.username, user.password);
  await expect(page).toHaveURL("/");
  const tripUrl = await createTrip(page, "Texel");
  expect((await page.request.put("/api/auth/me", { data: { theme: "forest" } })).status()).toBe(200);
  return tripUrl;
}

test("a theme photo that fails before the page is ready leaves no strip on the trip page, like one that fails later", async ({ page, request }, testInfo) => {
  const tripUrl = await forestTrip(page, request, testInfo);
  await openWithPictureFailedEarly(page, tripUrl, headerImage(page));
  await expect(main(page).getByRole("button", { name: en.trips.edit, exact: true })).toBeEnabled();
  await expect(header(page)).toHaveCount(0);
  await expect(main(page).getByRole("heading", { name: "Texel" })).toBeVisible();
});

test("a theme photo that fails before the page is ready leaves no strip in the trip list, like one that fails later", async ({ page, request }, testInfo) => {
  test.skip(
    testInfo.project.name === "phone",
    "WebKit starts a lazy picture (the list's) only after the page's load, which waits for the held scripts: there it cannot fail early",
  );
  await forestTrip(page, request, testInfo);
  await openWithPictureFailedEarly(page, "/", main(page).getByRole("listitem").locator("img"));
  await expect(main(page).getByRole("link", { name: "Texel" })).toBeVisible();
  await expect(main(page).getByRole("listitem").locator("img")).toHaveCount(0);
});

test("an editor reads that the file of the trip's own photo is missing, and can remove the photo", async ({ page, request }, testInfo) => {
  const user = await createUser(request, testInfo, "missing");
  await logIn(page, user.username, user.password);
  await expect(page).toHaveURL("/");
  const tripUrl = await createTrip(page, "Texel");
  const { photos } = await (await page.request.post(`/api${tripUrl}/header-photo/search`, { data: {} })).json();
  expect((await page.request.put(`/api${tripUrl}/header-photo`, { data: { id: photos[0].id } })).ok()).toBe(true);
  // The API's answer when the file is not in the picture folder.
  await page.route("**/header-photo/file*", (route) => route.fulfill({ status: 404, json: { code: "not_found" } }));
  await page.goto(tripUrl);

  const message = main(page).getByText(t.broken);
  await expect(message).toBeVisible();
  await expect(header(page)).toHaveCount(0);
  await expectNoSidewaysScroll(page);
  await openEditMode(page);
  await main(page).getByRole("button", { name: t.remove }).click();
  await expect(main(page).getByRole("button", { name: t.find })).toBeVisible();
  await expect(message).toHaveCount(0);
});
