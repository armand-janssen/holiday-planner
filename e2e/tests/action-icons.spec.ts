import { expect, type Locator, type Page } from "@playwright/test";
import en from "../../locales/en.json" with { type: "json" };
import { createTrip, createUser, expectNoSidewaysScroll, logIn, openEditMode, test } from "../helpers.ts";

test.use({ locale: "en-GB" });

const main = (page: Page) => page.getByRole("main");

// A theme's action label style (FR-74): the default theme shows a row action's icon alone, the
// other themes its icon and text. The trip's Edit is such a row action.
for (const { theme, iconOnly } of [
  { theme: "default", iconOnly: true },
  { theme: "beach", iconOnly: false },
]) {
  test(`in the ${theme} theme the trip's Edit shows ${iconOnly ? "its icon alone, named and with a tooltip," : "its icon and its text"} and works by mouse, keyboard and tap`, async ({ page, request }, testInfo) => {
    const user = await createUser(request, testInfo, "icons");
    await logIn(page, user.username, user.password);
    await expect(page).toHaveURL("/");
    expect((await page.request.put("/api/auth/me", { data: { theme } })).status()).toBe(200);
    await page.goto(await createTrip(page, "Zomer"));

    // Found by the same name in both styles.
    const edit = main(page).getByRole("button", { name: en.trips.edit, exact: true });
    await expect(edit).toBeEnabled();
    await expect(edit.locator("svg")).toBeVisible();
    await expect(edit).toHaveText(iconOnly ? "" : en.trips.edit);
    if (iconOnly) {
      // The one button size, square.
      const box = (await edit.boundingBox())!;
      expect([Math.round(box.width), Math.round(box.height)]).toEqual([36, 36]);
    }
    await expectNoSidewaysScroll(page);

    // Named by its text. The tooltip of a button just left may still be fading out.
    const tooltip = page.getByRole("tooltip", { name: en.trips.edit, exact: true });
    if (testInfo.project.name === "phone") {
      // A tap does what it says.
      await edit.tap();
    } else {
      if (iconOnly) {
        await edit.hover();
        await expect(tooltip).toBeVisible();
        await page.mouse.move(0, 0);
        await expect(tooltip).toBeHidden();
        // By keyboard: from Set home, the next button on the page, back to Edit, which shows its tooltip too.
        await main(page).getByRole("button", { name: en.home.set, exact: true }).focus();
        await page.keyboard.press("Shift+Tab");
        await expect(edit).toBeFocused();
        await expect(tooltip).toBeVisible();
      } else {
        await edit.focus();
      }
      await page.keyboard.press("Enter");
    }
    await expect(main(page).getByRole("button", { name: en.trips.save, exact: true })).toBeVisible();
    await expect(main(page).getByLabel(en.trips.name)).toHaveValue("Zomer");
  });
}

// #116: the link to Google Maps next to a row's buttons has their frame (FR-74): with its icon alone the same square,
// and with its text the same height, corners, border and fill. In edit mode home's row has it next to Change and Remove.
for (const { theme, iconOnly } of [
  { theme: "default", iconOnly: true },
  { theme: "river", iconOnly: true },
  { theme: "beach", iconOnly: false },
]) {
  test(`in the ${theme} theme home's link to Google Maps has the frame of the Change home button next to it, and a button's size and text in its map popup, in light and dark mode`, async ({ page, request }, testInfo) => {
    const user = await createUser(request, testInfo, "maps-frame");
    await logIn(page, user.username, user.password);
    await expect(page).toHaveURL("/");
    expect((await page.request.put("/api/auth/me", { data: { theme } })).status()).toBe(200);
    const tripUrl = await createTrip(page, "Zomer");
    expect((await page.request.put(`/api${tripUrl}/home`, { data: { name: "Thuis", lat: 52.08, lon: 4.3 } })).status()).toBe(200);
    const frame = ["height", "border-radius", "border-top-width", "border-top-style", "border-top-color", "background-color"];
    const style = (element: Locator) =>
      element.evaluate((node, names) => names.map((name) => getComputedStyle(node).getPropertyValue(name)), frame);
    for (const colorScheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme });
      await page.goto(tripUrl);
      await openEditMode(page);
      const link = main(page).getByRole("link", { name: `${en.map.openInGoogleMaps}: Thuis`, exact: true });
      const change = main(page).getByRole("button", { name: en.home.change, exact: true });
      await expect(change).toBeEnabled();
      await expect(link).toHaveAttribute("href", /^https:\/\/www\.google\.com\/maps\//);
      await expect(link).toHaveText(iconOnly ? "" : en.map.openInGoogleMaps);
      await page.mouse.move(0, 0);
      expect(await style(link)).toEqual(await style(change));
      // An edge that shows, and with the icon alone the button's square.
      expect((await style(link))[2]).not.toBe("0px");
      const [linkBox, changeBox] = [(await link.boundingBox())!, (await change.boundingBox())!];
      expect(linkBox.height).toBe(changeBox.height);
      if (iconOnly) expect(linkBox.width).toBe(changeBox.width);

      // In home's popup on the map too: the size and text of a button, as Zoom to this place next to it, not of a link in the popup's text.
      await main(page).getByRole("region", { name: en.map.label }).getByRole("button", { name: "Thuis", exact: true }).click();
      const popup = main(page).locator(".leaflet-popup");
      const text = (element: Locator) =>
        element.evaluate((node) => ["height", "font-size", "color", "text-decoration-line"].map((name) => getComputedStyle(node).getPropertyValue(name)));
      await page.mouse.move(0, 0);
      expect(await text(popup.getByRole("link", { name: `${en.map.openInGoogleMaps}: Thuis`, exact: true }))).toEqual(
        await text(popup.getByRole("button", { name: en.map.zoomToPlace, exact: true })),
      );
    }
  });
}
