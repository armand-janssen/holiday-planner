import { expect, type Page } from "@playwright/test";
import en from "../../locales/en.json" with { type: "json" };
import { createTrip, createUser, expectNoSidewaysScroll, logIn, test } from "../helpers.ts";

test.use({ locale: "en-GB" });

const t = en.examplePhoto;
const main = (page: Page) => page.getByRole("main");
const section = (page: Page) => main(page).getByRole("region", { name: t.title });

test("an example photo from the fake's Pixabay is chosen for a POI without a picture and shown with its label", async ({ page, request }, testInfo) => {
  const user = await createUser(request, testInfo, "photos");
  await logIn(page, user.username, user.password);
  await expect(page).toHaveURL("/");
  const tripUrl = await createTrip(page, "Amsterdam");
  // Made by a click: no details, so no picture of its own. Its name has no town: that comes from its spot.
  const added = await page.request.post(`/api${tripUrl}/pois`, {
    data: { place: { name: "Rijksmuseum", lat: 52.36, lon: 4.8852 }, category: "museum", source: "map-click" },
  });
  await page.goto(`${tripUrl}/pois/${(await added.json()).id}`);

  // The chooser opens with the photos for the category and the town (the fake's Photon knows Amsterdam there), every thumbnail from the app.
  const find = section(page).getByRole("button", { name: t.find });
  await find.click();
  const dialog = page.getByRole("dialog", { name: t.chooserTitle });
  await expect(dialog.getByLabel(t.words)).toHaveValue("museum Amsterdam");
  const photoBy = new RegExp(`^${t.photoBy.replace("{photographer}", ".+")}$`);
  await expect(dialog.getByRole("button", { name: photoBy })).toHaveCount(9);
  await expect(dialog.getByRole("link", { name: t.fromPixabay })).toHaveAttribute("href", "https://pixabay.com/");
  await expectNoSidewaysScroll(page);

  await dialog.getByRole("button", { name: t.photoBy.replace("{photographer}", "Anna de Vries") }).click();
  await expect(dialog).toHaveCount(0);
  const photo = section(page).getByRole("img", { name: t.alt.replace("{name}", "Rijksmuseum") });
  await expect(photo).toHaveAttribute("src", /^\/api\/trips\/\d+\/pois\/\d+\/example-photo\/file\?v=1$/);
  // The fake's picture (fake/picture.jpg) is 320 pixels wide: loaded whole, from the app.
  await expect.poll(() => photo.evaluate((image: HTMLImageElement) => image.complete && image.naturalWidth)).toBe(320);
  await expect(section(page).locator("figcaption")).toHaveText(`${t.label}: Anna de Vries / ${t.source}`);
  await expect(section(page).getByRole("link", { name: t.source })).toHaveAttribute("href", "https://pixabay.com/photos/example-1001/");
  // Focus is back on the button that opened the chooser, which now offers another photo.
  await expect(section(page).getByRole("button", { name: t.another })).toBeFocused();
  await expectNoSidewaysScroll(page);

  // Still there for the next visit.
  await page.reload();
  await expect(section(page).locator("figcaption")).toHaveText(`${t.label}: Anna de Vries / ${t.source}`);
});

test("a choice whose answer gets lost on the way still shows the photo the app stored", async ({ page, request }, testInfo) => {
  const user = await createUser(request, testInfo, "lost");
  await logIn(page, user.username, user.password);
  await expect(page).toHaveURL("/");
  const tripUrl = await createTrip(page, "Amsterdam");
  const added = await page.request.post(`/api${tripUrl}/pois`, {
    data: { place: { name: "Rijksmuseum", lat: 52.36, lon: 4.8852 }, category: "museum", source: "map-click" },
  });
  await page.goto(`${tripUrl}/pois/${(await added.json()).id}`);
  // The app stores the choice, but its answer never reaches the page.
  await page.route("**/api/trips/*/pois/*/example-photo", async (route) => {
    if (route.request().method() !== "PUT") return route.continue();
    await route.fetch();
    await route.abort("connectionreset");
  });

  const find = section(page).getByRole("button", { name: t.find });
  await expect(find).toBeEnabled();
  await find.click();
  const dialog = page.getByRole("dialog", { name: t.chooserTitle });
  const anna = dialog.getByRole("button", { name: t.photoBy.replace("{photographer}", "Anna de Vries") });
  await expect(anna).toBeEnabled();
  await anna.click();
  await expect(dialog.getByRole("alert")).toHaveText(`${t.chooseFailed} ${en.errors.unknown}`);
  const close = dialog.getByRole("button", { name: t.close });
  await expect(close).toBeEnabled();
  await close.click();
  await expect(dialog).toHaveCount(0);
  await expect(section(page).locator("figcaption")).toHaveText(`${t.label}: Anna de Vries / ${t.source}`);
  await expect(section(page).getByRole("button", { name: t.another })).toBeVisible();
});

test("an editor reads that the stored photo's file is missing, and can remove the photo", async ({ page, request }, testInfo) => {
  const user = await createUser(request, testInfo, "missing");
  await logIn(page, user.username, user.password);
  await expect(page).toHaveURL("/");
  const tripUrl = await createTrip(page, "Amsterdam");
  const added = await page.request.post(`/api${tripUrl}/pois`, {
    data: { place: { name: "Rijksmuseum", lat: 52.36, lon: 4.8852 }, category: "museum", source: "map-click" },
  });
  const poiUrl = `${tripUrl}/pois/${(await added.json()).id}`;
  const { photos } = await (await page.request.post(`/api${poiUrl}/example-photo/search`, { data: {} })).json();
  expect((await page.request.put(`/api${poiUrl}/example-photo`, { data: { id: photos[0].id } })).ok()).toBe(true);
  // The API's answer when the file is not in the picture folder.
  await page.route("**/example-photo/file*", (route) => route.fulfill({ status: 404, json: { code: "not_found" } }));
  await page.goto(poiUrl);

  await expect(section(page).getByRole("status")).toHaveText(t.broken);
  await expect(section(page).getByRole("img")).toHaveCount(0);
  await expect(section(page).getByRole("button", { name: t.another })).toBeVisible();
  await expectNoSidewaysScroll(page);
  await section(page).getByRole("button", { name: t.remove }).click();
  await expect(section(page).getByRole("button", { name: t.find })).toBeVisible();
  await expect(section(page).getByRole("status")).toHaveCount(0);
});
