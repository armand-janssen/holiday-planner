import { expect, type Page } from "@playwright/test";
import en from "../../locales/en.json" with { type: "json" };
import nl from "../../locales/nl.json" with { type: "json" };
import { createTrip, createUser, expectNoSidewaysScroll, logIn as logInAs, test } from "../helpers.ts";

// An English device in light mode: what the app shows without a stored choice.
test.use({ locale: "en-GB", colorScheme: "light" });

// Every test changes a user of its own, so it can run next to the other tests.
let user: Awaited<ReturnType<typeof createUser>>;
test.beforeEach(async ({ request }, testInfo) => {
  user = await createUser(request, testInfo, "profile");
});

async function logIn(page: Page, messages = en) {
  await logInAs(page, user.username, user.password, messages);
  await expect(page).toHaveURL("/");
}

/** The page is in the language of `messages` and in the mode `mode`. */
async function expectAppearance(page: Page, lang: string, messages: typeof en, mode: "light" | "dark") {
  await expect(page.locator("html")).toHaveAttribute("lang", lang);
  await expect(page.getByRole("banner").getByRole("link", { name: messages.app.name })).toBeVisible();
  // Brightness of the background: 0 is black, 765 is white.
  const background = () =>
    page.evaluate(() =>
      (getComputedStyle(document.documentElement).backgroundColor.match(/[\d.]+/g) ?? [])
        .slice(0, 3)
        .reduce((total, part) => total + Number(part), 0),
    );
  if (mode === "dark") await expect.poll(background).toBeLessThan(150);
  else await expect.poll(background).toBeGreaterThan(600);
}

async function saveChoices(page: Page, messages: typeof en, language: string, colorMode: string) {
  await page.getByLabel(messages.profile.language).selectOption(language);
  await page.getByLabel(messages.profile.colorMode).selectOption(colorMode);
  await page.getByRole("button", { name: messages.profile.save }).click();
}

test("a chosen language and mode apply at once and on another browser, until the user follows the device again", async ({ page, browser }) => {
  // A page error here means the browser did not accept the server's HTML as it was.
  const pageErrors: Error[] = [];
  page.on("pageerror", (error) => pageErrors.push(error));

  await logIn(page);
  await page.getByRole("navigation").getByRole("link", { name: en.profile.title }).click();
  await expect(page.getByRole("heading", { name: en.profile.title })).toBeVisible();
  await expectAppearance(page, "en", en, "light");
  await expect(page.getByLabel(en.profile.language)).toHaveValue("");
  await expect(page.getByLabel(en.profile.colorMode)).toHaveValue("");

  // Applied at once.
  await saveChoices(page, en, "nl", "dark");
  await expect(page.getByRole("status")).toHaveText(nl.profile.saved);
  await expect(page.getByRole("heading", { name: nl.profile.title })).toBeVisible();
  await expectAppearance(page, "nl", nl, "dark");
  await expect(page.getByLabel(nl.profile.language)).toHaveValue("nl");
  await expect(page.getByLabel(nl.profile.colorMode)).toHaveValue("dark");
  await expectNoSidewaysScroll(page);
  // The server's first HTML is already Dutch and dark, so the wrong mode never flashes.
  const html = await (await page.request.get("/")).text();
  expect(html).toMatch(/<html[^>]*\blang="nl"/);
  expect(html).toMatch(/<html[^>]*\bclass="dark"/);
  await page.goto("/");
  await expect(page.getByRole("heading", { name: nl.trips.title })).toBeVisible();
  await expectAppearance(page, "nl", nl, "dark");
  expect(pageErrors).toEqual([]);

  // Logged out, the app follows the device again.
  await page.getByRole("button", { name: nl.shell.logout }).click();
  await expect(page).toHaveURL("/login");
  await expect(page.getByRole("heading", { name: en.login.title })).toBeVisible();
  await expectAppearance(page, "en", en, "light");

  // Another browser: before the login it follows its own device, after it the stored choices.
  const other = await browser.newContext({ locale: "en-GB", colorScheme: "light" });
  try {
    const otherPage = await other.newPage();
    // The second browser is the same device as the first: phone-sized in the phone project.
    expect(otherPage.viewportSize()).toEqual(page.viewportSize());
    expect(await otherPage.evaluate(() => navigator.userAgent)).toBe(await page.evaluate(() => navigator.userAgent));
    await otherPage.goto("/login");
    await expect(otherPage.getByRole("heading", { name: en.login.title })).toBeVisible();
    await expectAppearance(otherPage, "en", en, "light");
    await logIn(otherPage);
    await expect(otherPage.getByRole("heading", { name: nl.trips.title })).toBeVisible();
    await expectAppearance(otherPage, "nl", nl, "dark");

    // Back to following the device: English and light, and dark as soon as the device is.
    await otherPage.getByRole("navigation").getByRole("link", { name: nl.profile.title }).click();
    await saveChoices(otherPage, nl, "", "");
    await expect(otherPage.getByRole("status")).toHaveText(en.profile.saved);
    await expectAppearance(otherPage, "en", en, "light");
    await otherPage.emulateMedia({ colorScheme: "dark" });
    await expectAppearance(otherPage, "en", en, "dark");
    await otherPage.reload();
    await expectAppearance(otherPage, "en", en, "dark");
    await expectNoSidewaysScroll(otherPage);
  } finally {
    await other.close();
  }

  // Logged in again, the first browser follows its device too.
  await logIn(page);
  await expect(page.getByRole("heading", { name: en.trips.title })).toBeVisible();
  await expectAppearance(page, "en", en, "light");
});

test("a refused name or password shows its message at the field; a new name is saved", async ({ page }) => {
  await logIn(page);
  await page.goto("/profile");
  const name = page.getByLabel(en.profile.name);
  await expect(name).toHaveValue(user.name);

  await name.fill("");
  await page.getByRole("button", { name: en.profile.save }).click();
  await expect(name).toHaveAccessibleDescription(en.profile.invalid.name);
  await name.fill("n".repeat(101));
  await page.getByRole("button", { name: en.profile.save }).click();
  await expect(name).toHaveAccessibleDescription(en.profile.invalid.name);
  await expect(page).toHaveURL("/profile");
  await expectNoSidewaysScroll(page);

  await name.fill("Renamed Tester");
  const current = page.getByLabel(en.profile.currentPassword);
  await current.fill("not-the-password");
  await page.getByLabel(en.profile.newPassword).fill("a-new-password-1");
  await page.getByRole("button", { name: en.profile.save }).click();
  await expect(current).toHaveAccessibleDescription(en.profile.invalid.currentPassword);
  await expect(name).toHaveAccessibleDescription("");

  await current.fill("");
  await page.getByLabel(en.profile.newPassword).fill("");
  await page.getByRole("button", { name: en.profile.save }).click();
  await expect(page.getByRole("status")).toHaveText(en.profile.saved);
  await expect(name).toHaveValue("Renamed Tester");
  // The address no longer says "saved", so a reload does not show the message again.
  await expect(page).toHaveURL("/profile");
  await page.reload();
  await expect(name).toHaveValue("Renamed Tester");
  await expect(page.getByRole("status")).toHaveCount(0);
});

/**
 * The page's background colour, the font family of its first heading, whether the theme's
 * heading font is loaded, and whether the browser fetched only what the page shows: no file of
 * the other themes' fonts, and not every subset (latin, latin-ext, ...) of Cinzel.
 */
async function themeLook(page: Page) {
  return page.evaluate(async () => {
    await document.fonts.ready;
    const heading = document.querySelector("h1, h2") as HTMLElement;
    return {
      background: getComputedStyle(document.documentElement).backgroundColor,
      headingFont: getComputedStyle(heading).fontFamily.split(",")[0].replace(/"/g, "").trim(),
      fontLoaded: [...document.fonts].some((font) => font.family.replace(/"/g, "") === "Cinzel" && font.status === "loaded"),
      otherFontsLoaded: [...document.fonts]
        .filter((font) => font.status === "loaded" && font.family.replace(/"/g, "") !== "Cinzel")
        .map((font) => font.family),
      cinzelSubsetLeftOut: [...document.fonts].some((font) => font.family.replace(/"/g, "") === "Cinzel" && font.status === "unloaded"),
    };
  });
}

// For the subset check the headings on these pages must stay ASCII.
const desertLight = { background: "rgb(252, 248, 241)", headingFont: "Cinzel", fontLoaded: true, otherFontsLoaded: [], cinzelSubsetLeftOut: true };
// The default theme's page is softly tinted (gray.100), no longer Chakra's white (#97).
const defaultLook = { background: "rgb(244, 244, 245)", headingFont: "Inter" };

test("a chosen theme colours the page and its headings, after a reload and after logging in again", async ({ page }) => {
  await logIn(page);
  await page.goto("/profile");
  await expect(page.getByRole("heading", { name: en.profile.title })).toBeVisible();
  await expect(page.getByLabel(en.profile.theme)).toHaveValue("default");
  expect(await themeLook(page)).toMatchObject(defaultLook);

  await page.getByLabel(en.profile.theme).selectOption("desert");
  await page.getByRole("button", { name: en.profile.save }).click();
  await expect(page.getByRole("status")).toHaveText(en.profile.saved);
  await expect(page.getByLabel(en.profile.theme)).toHaveValue("desert");
  await expect.poll(() => themeLook(page)).toEqual(desertLight);
  // Controls take the theme's accent.
  await expect(page.getByRole("button", { name: en.profile.save })).toHaveCSS("background-color", "rgb(162, 74, 36)");
  await expectNoSidewaysScroll(page);
  // The server's first HTML already has the theme, so the default theme never flashes.
  const html = await (await page.request.get("/")).text();
  expect(html).toContain("#fcf8f1");
  expect(html).toContain('"Cinzel"');

  await page.reload();
  await expect(page.getByRole("heading", { name: en.profile.title })).toBeVisible();
  await expect.poll(() => themeLook(page)).toEqual(desertLight);

  // An invitation of this user's, to open without a session.
  const trip = await createTrip(page, "Desert trip");
  const invite = await page.request.post(`/api${trip}/invites`, { data: { permission: "reader" } });
  expect(invite.status()).toBe(201);
  const { token } = (await invite.json()) as { token: string };

  // The public pages have the default theme for a visitor who is not logged in.
  await page.getByRole("button", { name: en.shell.logout }).click();
  await expect(page.getByRole("heading", { name: en.login.title })).toBeVisible();
  expect(await themeLook(page)).toMatchObject(defaultLook);
  await page.goto(`/invite/${token}`);
  await expect(page.getByRole("heading", { name: en.invite.title })).toBeVisible();
  expect(await themeLook(page)).toMatchObject(defaultLook);

  await logIn(page);
  await expect(page.getByRole("heading", { name: en.trips.title })).toBeVisible();
  await expect.poll(() => themeLook(page)).toEqual(desertLight);
  // The theme has a dark mode of its own, which follows the device as before.
  await page.emulateMedia({ colorScheme: "dark" });
  await expect.poll(async () => (await themeLook(page)).background).toBe("rgb(26, 18, 12)");
});
